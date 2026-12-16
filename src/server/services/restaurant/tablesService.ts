import type { Knex } from 'knex';
import { getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { AppError } from '../errors.ts';

async function resolveAssignedWaiter(
  rid: string,
  waiterUserId: unknown,
  trx?: Knex | Knex.Transaction,
): Promise<{ userId: string | null; name: string }> {
  if (waiterUserId === null || waiterUserId === '') {
    return { userId: null, name: '' };
  }
  if (typeof waiterUserId !== 'string') {
    return { userId: null, name: '' };
  }
  const cleanId = waiterUserId.trim();
  if (!cleanId) return { userId: null, name: '' };
  const conn = trx || getKnex();
  const row = (await conn('restaurant_members as rm')
    .join('users as u', 'u.id', 'rm.user_id')
    .select('u.id', 'u.full_name')
    .where({
      'rm.restaurant_id': rid,
      'rm.user_id': cleanId,
      'rm.status': 'ACTIVE',
      'u.status': 'ACTIVE',
    })
    .first()) as { id: string; full_name: string } | undefined;
  if (!row) {
    throw new AppError(400, 'Serveur assigné introuvable dans l’équipe active.');
  }
  return { userId: row.id, name: row.full_name };
}

export async function notifyTableAssignedWaiter(params: {
  restaurantId: string;
  tableId: string | null;
  orderId?: string | null;
  orderNumber?: string;
  eventKind: 'ORDER_CREATED' | 'ORDER_READY' | 'TABLE_CALL';
  totalXof?: number;
  customerName?: string;
  callType?: string;
  note?: string;
}) {
  const tbl = params.tableId
    ? await restaurantRepository.findTableById(params.tableId, params.restaurantId)
    : undefined;
  if (params.tableId && !tbl) return null;

  const targetUserId = tbl?.assigned_waiter_user_id || null;
  const tableLabel = tbl?.label || 'Salle / Sur place';
  const tableZone = tbl?.zone || '';

  const detailsMap = params.orderId
    ? await restaurantRepository.findNotificationOrderDetailsMap(params.restaurantId, [
        params.orderId,
      ])
    : null;
  const orderDetails =
    params.orderId && detailsMap ? (detailsMap.get(params.orderId) ?? null) : null;

  const resolvedOrderNumber = orderDetails?.orderNumber || params.orderNumber || '';
  const resolvedCustomer = orderDetails?.customerName || params.customerName || '';
  const resolvedTotal =
    orderDetails?.totalXof !== undefined ? orderDetails.totalXof : params.totalXof;

  const itemsPreview =
    orderDetails && orderDetails.items.length > 0
      ? orderDetails.items
          .slice(0, 3)
          .map((it) => `${it.quantity}× ${it.name}`)
          .join(', ') +
        (orderDetails.items.length > 3
          ? ` (+${orderDetails.items.length - 3})`
          : '')
      : '';

  let title = tableLabel;
  let message = '';
  if (params.eventKind === 'ORDER_READY') {
    title = `Prêt à servir · ${tableLabel}`;
    message = `Commande ${resolvedOrderNumber || ''} prête pour ${tableLabel}${resolvedCustomer ? ` (${resolvedCustomer})` : ''}${itemsPreview ? ` · ${itemsPreview}` : ''}.`;
  } else if (params.eventKind === 'TABLE_CALL') {
    const callLabel =
      params.callType === 'BILL' ? 'Addition demandée' : 'Appel serveur';
    title = `${callLabel} · ${tableLabel}`;
    message = params.note
      ? `${callLabel} à ${tableLabel} : « ${params.note} »`
      : `${callLabel} à ${tableLabel}.`;
  } else {
    title = `Nouvelle commande · ${tableLabel}`;
    const totalStr =
      resolvedTotal !== undefined
        ? ` · ${Number(resolvedTotal).toLocaleString('fr-FR')} FCFA`
        : '';
    message = `Commande ${resolvedOrderNumber || ''}${resolvedCustomer ? ` (${resolvedCustomer})` : ''}${itemsPreview ? ` · ${itemsPreview}` : ''}${totalStr}.`;
  }

  const notification = await restaurantRepository.createNotification({
    rid: params.restaurantId,
    type: 'WAITER_ORDER',
    title,
    message,
    stockId: null,
    targetUserId,
    orderId: params.orderId ?? null,
    tableId: tbl?.id ?? null,
    emailDispatched: false,
    emailRecipients: '',
    emailStatus: 'SKIPPED',
  });

  const enrichedNotification = {
    ...notification,
    orderDetails,
  };

  broadcastRestaurantEvent(params.restaurantId, 'waiter:order_notification', {
    notification: enrichedNotification,
    orderDetails,
    targetUserId,
    waiterName: tbl?.assigned_waiter_name || '',
    tableId: tbl?.id ?? null,
    tableLabel,
    tableZone,
    orderId: params.orderId ?? null,
    orderNumber: resolvedOrderNumber,
    eventKind: params.eventKind,
  });
  broadcastRestaurantEvent(params.restaurantId, 'notifications:updated', {
    id: notification.id,
  });

  return enrichedNotification;
}

export async function getTables(rid: string) {
  return restaurantRepository.findTablesWithQrAndActiveOrder(rid);
}

export async function getUnassignedQrCodes(rid: string) {
  return restaurantRepository.findUnassignedQrCodes(rid);
}

export async function createUnassignedQrCode(auth: AuthContext) {
  const rid = auth.restaurantId!;
  const created = await withTransaction(async (trx) => {
    const result = await restaurantRepository.createUnassignedQrCode(rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'QR_UNASSIGNED_CREATED',
      targetType: 'QR_CODE',
      targetId: result.id,
      details: result.token,
    });
    return result;
  });
  broadcastRestaurantEvent(rid, 'table:updated', { qrId: created.id });
  return created;
}

export async function assignQrToTable(
  auth: AuthContext,
  tableId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const qrId = typeof body?.qrId === 'string' ? body.qrId.trim() : '';
  if (!qrId) {
    throw new AppError(400, 'Identifiant du QR code requis.');
  }

  const assigned = await withTransaction(async (trx) => {
    const tbl = await restaurantRepository.findTableById(tableId, rid, trx);
    if (!tbl) {
      throw new AppError(404, 'Table introuvable.');
    }
    const result = await restaurantRepository.assignQrCodeToTable(qrId, tableId, rid, trx);
    if (!result) {
      throw new AppError(
        409,
        'Ce QR code n’est plus disponible ou n’appartient pas à cet établissement.',
      );
    }
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'QR_ASSIGNED_TO_TABLE',
      targetType: 'TABLE',
      targetId: tableId,
      details: `${tbl.label} <- ${result.token}`,
    });
    return result;
  });

  broadcastRestaurantEvent(rid, 'table:updated', { tableId, qrId });
  return { ok: true, ...assigned };
}

export async function getSpaces(rid: string) {
  const spaces = await restaurantRepository.findSpaces(rid);
  return { spaces };
}

export async function createSpace(auth: AuthContext, body: Record<string, unknown>) {
  const rid = auth.restaurantId!;
  const { name, description, sortOrder } = body || {};
  if (typeof name !== 'string' || name.trim().length < 2) {
    throw new AppError(400, 'Nom d’espace requis.');
  }
  const cleanName = name.trim().slice(0, 80);
  const existing = await restaurantRepository.findSpaceByName(rid, cleanName);
  if (existing) {
    throw new AppError(409, 'Un espace avec ce nom existe déjà.');
  }
  const cleanOrder = Number.isFinite(Number(sortOrder))
    ? Math.max(0, Math.round(Number(sortOrder)))
    : undefined;
  const created = await withTransaction(async (trx) => {
    const res = await restaurantRepository.createSpace(
      {
        rid,
        name: cleanName,
        description: typeof description === 'string' ? description.trim().slice(0, 400) : '',
        sortOrder: cleanOrder,
      },
      trx,
    );
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'SPACE_CREATED',
      targetType: 'SPACE',
      targetId: res.id,
      details: cleanName,
    });
    return res;
  });
  broadcastRestaurantEvent(rid, 'table:updated', { spaceId: created.id });
  return created;
}

export async function updateSpace(
  auth: AuthContext,
  spaceId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const existing = await restaurantRepository.findSpaceById(spaceId, rid);
  if (!existing) {
    throw new AppError(404, 'Espace introuvable.');
  }
  const { name, description, sortOrder, active } = body || {};
  let cleanName: string | undefined;
  if (name !== undefined) {
    if (typeof name !== 'string' || name.trim().length < 2) {
      throw new AppError(400, 'Nom d’espace invalide.');
    }
    cleanName = name.trim().slice(0, 80);
    const dup = await restaurantRepository.findSpaceByName(rid, cleanName);
    if (dup && dup.id !== spaceId) {
      throw new AppError(409, 'Un autre espace utilise déjà ce nom.');
    }
  }
  await restaurantRepository.updateSpace(spaceId, rid, {
    name: cleanName,
    description:
      typeof description === 'string' ? description.trim().slice(0, 400) : undefined,
    sortOrder:
      sortOrder !== undefined && Number.isFinite(Number(sortOrder))
        ? Math.max(0, Math.round(Number(sortOrder)))
        : undefined,
    active: typeof active === 'boolean' ? active : undefined,
  });
  broadcastRestaurantEvent(rid, 'table:updated', { spaceId });
}

export async function deleteSpace(auth: AuthContext, spaceId: string) {
  const rid = auth.restaurantId!;
  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findSpaceById(spaceId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Espace introuvable.');
    }
    const tableCount = await restaurantRepository.countTablesInSpace(spaceId, rid, trx);
    if (tableCount > 0) {
      throw new AppError(
        409,
        `Impossible de supprimer cet espace : ${tableCount} table(s) y sont encore rattachée(s).`,
      );
    }
    await restaurantRepository.deleteSpace(spaceId, rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'SPACE_DELETED',
      targetType: 'SPACE',
      targetId: spaceId,
      details: existing.name,
    });
  });
  broadcastRestaurantEvent(rid, 'table:updated', { spaceId });
}

export async function createTable(rid: string, body: Record<string, unknown>) {
  const { spaceId, zone, label, capacity, posX, posY, shape, assignedWaiterUserId } =
    body || {};
  if (typeof label !== 'string' || label.trim().length < 1) {
    throw new AppError(400, 'Nom de table requis.');
  }
  let resolvedSpaceId: string | null = null;
  let resolvedZone = typeof zone === 'string' && zone.trim() ? zone.trim() : '';
  if (typeof spaceId === 'string' && spaceId.trim()) {
    const space = await restaurantRepository.findSpaceById(spaceId.trim(), rid);
    if (!space) {
      throw new AppError(404, 'Espace introuvable.');
    }
    resolvedSpaceId = space.id;
    if (!resolvedZone) resolvedZone = space.name;
  }
  if (!resolvedZone) {
    resolvedZone = 'Salle principale';
  }
  const cleanPosX = Number.isFinite(Number(posX))
    ? Math.max(0, Math.min(2000, Math.round(Number(posX))))
    : undefined;
  const cleanPosY = Number.isFinite(Number(posY))
    ? Math.max(0, Math.min(2000, Math.round(Number(posY))))
    : undefined;
  const cleanShape: 'ROUND' | 'RECT' | 'SQUARE' =
    shape === 'RECT' ? 'RECT' : shape === 'SQUARE' ? 'SQUARE' : 'ROUND';
  const waiter =
    assignedWaiterUserId !== undefined
      ? await resolveAssignedWaiter(rid, assignedWaiterUserId)
      : { userId: null, name: '' };
  const { tableId, qrToken } = await restaurantRepository.createTableWithQr(
    rid,
    resolvedZone,
    label.trim(),
    Math.max(1, Math.min(50, Number(capacity) || 4)),
    cleanPosX,
    cleanPosY,
    cleanShape,
    waiter.userId,
    waiter.name,
    undefined,
    resolvedSpaceId,
  );
  broadcastRestaurantEvent(rid, 'table:updated', { tableId });
  return { id: tableId, qrToken };
}

export async function updateTable(
  rid: string,
  tableId: string,
  body: Record<string, unknown>,
) {
  const tbl = await restaurantRepository.findTableById(tableId, rid);
  if (!tbl) {
    throw new AppError(404, 'Table introuvable.');
  }
  const { spaceId, zone, label, capacity, status, posX, posY, shape, assignedWaiterUserId } =
    body || {};
  if (status !== undefined && !['AVAILABLE', 'OCCUPIED', 'RESERVED'].includes(String(status))) {
    throw new AppError(400, 'Statut de table invalide.');
  }
  if (label !== undefined && (typeof label !== 'string' || label.trim().length < 1)) {
    throw new AppError(400, 'Nom de table invalide.');
  }
  let resolvedSpaceId: string | null | undefined = undefined;
  let resolvedZone: string | undefined =
    typeof zone === 'string' && zone.trim() ? zone.trim() : undefined;
  if (spaceId !== undefined) {
    if (spaceId === null || spaceId === '') {
      resolvedSpaceId = null;
    } else if (typeof spaceId === 'string') {
      const space = await restaurantRepository.findSpaceById(spaceId.trim(), rid);
      if (!space) {
        throw new AppError(404, 'Espace introuvable.');
      }
      resolvedSpaceId = space.id;
      if (!resolvedZone) resolvedZone = space.name;
    }
  }
  const waiterUpdate =
    assignedWaiterUserId !== undefined
      ? await resolveAssignedWaiter(rid, assignedWaiterUserId)
      : undefined;

  await restaurantRepository.updateTable(tableId, rid, {
    spaceId: resolvedSpaceId,
    zone: resolvedZone,
    label: typeof label === 'string' ? label.trim() : undefined,
    capacity:
      capacity !== undefined && Number.isFinite(Number(capacity))
        ? Math.max(1, Math.min(50, Math.round(Number(capacity))))
        : undefined,
    status: status !== undefined ? String(status) : undefined,
    posX:
      posX !== undefined && Number.isFinite(Number(posX))
        ? Math.max(0, Math.min(2000, Math.round(Number(posX))))
        : undefined,
    posY:
      posY !== undefined && Number.isFinite(Number(posY))
        ? Math.max(0, Math.min(2000, Math.round(Number(posY))))
        : undefined,
    shape:
      shape === 'RECT'
        ? 'RECT'
        : shape === 'SQUARE'
          ? 'SQUARE'
          : shape === 'ROUND'
            ? 'ROUND'
            : undefined,
    assignedWaiterUserId: waiterUpdate ? waiterUpdate.userId : undefined,
    assignedWaiterName: waiterUpdate ? waiterUpdate.name : undefined,
  });
  broadcastRestaurantEvent(rid, 'table:updated', { tableId });
}

export async function deleteTable(auth: AuthContext, tableId: string) {
  const rid = auth.restaurantId!;
  await withTransaction(async (trx) => {
    const tbl = await restaurantRepository.findTableById(tableId, rid, trx);
    if (!tbl) {
      throw new AppError(404, 'Table introuvable.');
    }
    const activeOrders = await restaurantRepository.findActiveOrdersForTable(tableId, rid, trx);
    if (activeOrders.length > 0) {
      throw new AppError(
        409,
        'Impossible de supprimer cette table : elle a une commande en cours. Transférez ou encaissez la commande d’abord.',
      );
    }
    await restaurantRepository.deleteTable(tableId, rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'TABLE_DELETED',
      targetType: 'TABLE',
      targetId: tableId,
      details: tbl.label,
    });
  });
  broadcastRestaurantEvent(rid, 'table:updated', { tableId });
}

export async function transferTable(
  auth: AuthContext,
  sourceTableId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const targetTableId =
    typeof body?.targetTableId === 'string' ? body.targetTableId.trim() : '';
  if (!targetTableId || targetTableId === sourceTableId) {
    throw new AppError(400, 'Veuillez sélectionner une table de destination distincte.');
  }

  await withTransaction(async (trx) => {
    const lockedMap = await restaurantRepository.findTablesForUpdate(
      [sourceTableId, targetTableId],
      rid,
      trx,
    );
    const source = lockedMap.get(sourceTableId);
    const target = lockedMap.get(targetTableId);
    if (!source || !target) {
      throw new AppError(404, 'Table source ou destination introuvable.');
    }
    const sourceOrders = await restaurantRepository.findActiveOrdersForTable(
      sourceTableId,
      rid,
      trx,
    );
    if (sourceOrders.length === 0) {
      throw new AppError(400, 'Aucune commande active à transférer sur cette table.');
    }
    const targetOrders = await restaurantRepository.findActiveOrdersForTable(
      targetTableId,
      rid,
      trx,
    );
    if (targetOrders.length > 0) {
      throw new AppError(
        409,
        'La table de destination est déjà occupée par une commande active. Utilisez la fusion de tables.',
      );
    }

    await restaurantRepository.transferTableOrders(rid, sourceTableId, targetTableId, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'TABLE_TRANSFERRED',
      targetType: 'TABLE',
      targetId: sourceTableId,
      details: `${source.label} -> ${target.label}`,
    });
  });

  broadcastRestaurantEvent(rid, 'table:updated', { sourceTableId, targetTableId });
  broadcastRestaurantEvent(rid, 'order:updated', { tableId: targetTableId });
}

export async function mergeTables(
  auth: AuthContext,
  targetTableId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const sourceTableId =
    typeof body?.sourceTableId === 'string' ? body.sourceTableId.trim() : '';
  if (!sourceTableId || sourceTableId === targetTableId) {
    throw new AppError(400, 'Veuillez sélectionner une table source distincte à fusionner.');
  }

  await withTransaction(async (trx) => {
    const lockedMap = await restaurantRepository.findTablesForUpdate(
      [sourceTableId, targetTableId],
      rid,
      trx,
    );
    const target = lockedMap.get(targetTableId);
    const source = lockedMap.get(sourceTableId);
    if (!target || !source) {
      throw new AppError(404, 'Table source ou destination introuvable.');
    }

    const sourceOrders = await restaurantRepository.findActiveOrdersForTable(
      sourceTableId,
      rid,
      trx,
    );
    if (sourceOrders.length === 0) {
      throw new AppError(400, 'La table source ne possède aucune commande active à fusionner.');
    }
    const targetOrders = await restaurantRepository.findActiveOrdersForTable(
      targetTableId,
      rid,
      trx,
    );
    const targetActiveOrderId = targetOrders.length > 0 ? targetOrders[0].id : null;

    await restaurantRepository.mergeTablesOrders(
      rid,
      sourceTableId,
      targetTableId,
      sourceOrders,
      targetActiveOrderId,
      trx,
    );
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'TABLES_MERGED',
      targetType: 'TABLE',
      targetId: targetTableId,
      details: `${source.label} fusionnée dans ${target.label}`,
    });
  });

  broadcastRestaurantEvent(rid, 'table:updated', { sourceTableId, targetTableId });
  broadcastRestaurantEvent(rid, 'order:updated', { tableId: targetTableId });
}

export async function updateTableStatus(rid: string, tableId: string, status: unknown) {
  const nextStatus = String(status);
  if (!['AVAILABLE', 'OCCUPIED', 'RESERVED'].includes(nextStatus)) {
    throw new AppError(400, 'Statut de table invalide.');
  }
  await withTransaction(async (trx) => {
    const tbl = await restaurantRepository.findTableById(tableId, rid, trx);
    if (!tbl) {
      throw new AppError(404, 'Table introuvable.');
    }
    if (nextStatus !== 'OCCUPIED') {
      const activeOrders = await restaurantRepository.findActiveOrdersForTable(
        tableId,
        rid,
        trx,
      );
      if (activeOrders.length > 0) {
        throw new AppError(
          409,
          'Impossible de libérer ou réserver cette table tant qu’une commande est en cours.',
        );
      }
    }
    await restaurantRepository.updateTableStatus(tableId, rid, nextStatus, trx);
  });
  broadcastRestaurantEvent(rid, 'table:updated', { tableId, status: nextStatus });
}

export async function regenerateTableQr(auth: AuthContext, tableId: string) {
  const rid = auth.restaurantId!;
  return withTransaction(async (trx) => {
    const tbl = await restaurantRepository.findTableById(tableId, rid, trx);
    if (!tbl) {
      throw new AppError(404, 'Table introuvable.');
    }
    const result = await restaurantRepository.regenerateTableQr(tableId, rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'QR_REGENERATED',
      targetType: 'TABLE',
      targetId: tableId,
      details: `${tbl.label} -> version ${result.version}`,
    });
    return result;
  });
}
