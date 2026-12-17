import type { Knex } from 'knex';
import { generateId, getKnex, withTransaction } from '../../db.ts';
import { getDbClientType } from '../../knex.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { AppError } from '../errors.ts';
import { convertStockUnit, roundStockQty } from '../../../shared/stockUnits.ts';
import { assertTenantId } from './shared.ts';
import type {
  StockControlOverview,
  StockControlPrepSummary,
  StockControlPrepSummaryItem,
  StockControlSession,
  StockControlSessionLine,
} from '../../../types/index.ts';

export interface StockControlImportInput {
  rawStockId: string;
  targetControlledStockId?: string | null;
  quantity: number;
  unit?: string;
  targetName?: string;
  targetUnit?: string;
  reason?: string;
}

interface SessionRow {
  id: string;
  restaurant_id: string;
  session_number: string;
  status: string;
  opened_by_user_id: string | null;
  opened_by_name: string;
  closed_by_user_id: string | null;
  closed_by_name: string;
  opened_at: string;
  closed_at: string | null;
  notes: string;
  prep_estimate_xof: number;
}

interface SessionLineRow {
  id: string;
  session_id: string;
  restaurant_id: string;
  raw_stock_id: string;
  raw_stock_name: string;
  raw_stock_unit: string;
  controlled_stock_id: string;
  controlled_stock_name: string;
  controlled_stock_unit: string;
  opening_controlled_qty: number;
  imported_qty: number;
  consumed_qty: number;
  remaining_at_close_qty: number | null;
  returned_qty: number;
  unit_cost_xof: number;
  created_at: string;
  updated_at: string;
}

export async function buildPrepSummary(
  rid: string,
  trx?: Knex | Knex.Transaction,
): Promise<StockControlPrepSummary> {
  const conn = trx ?? getKnex();
  const rows = (await conn('stocks')
    .select('id', 'name', 'unit', 'quantity', 'unit_cost_xof', 'supplier_name')
    .where({ restaurant_id: rid })
    .whereNull('deleted_at')
    .whereRaw("COALESCE(stock_kind, 'COMPONENT') = 'COMPONENT'")
    .whereRaw('COALESCE(manual_tracking, 0) = 1')
    .orderBy('name', 'asc')) as Array<{
    id: string;
    name: string;
    unit: string;
    quantity: number;
    unit_cost_xof: number;
    supplier_name: string;
  }>;

  const items: StockControlPrepSummaryItem[] = rows.map((r) => {
    const qty = roundStockQty(Math.max(0, Number(r.quantity || 0)));
    const cost = Math.max(0, Math.round(Number(r.unit_cost_xof || 0)));
    return {
      id: r.id,
      name: r.name,
      unit: r.unit,
      quantity: qty,
      unitCostXof: cost,
      estimatedValueXof: Math.round(qty * cost),
      supplierName: r.supplier_name || '',
    };
  });

  const totalEstimateXof = items.reduce((acc, item) => acc + item.estimatedValueXof, 0);
  return {
    totalCount: items.length,
    totalEstimateXof,
    items,
  };
}

function parseSessionNumericSuffix(sessionNumber: string): number {
  const match = sessionNumber.match(/(\d+)$/);
  return match ? Number(match[1]) : 0;
}

async function hydrateSessions(
  rid: string,
  sessionRows: SessionRow[],
  trx?: Knex | Knex.Transaction,
): Promise<StockControlSession[]> {
  if (sessionRows.length === 0) return [];
  const conn = trx ?? getKnex();
  const sessionIds = sessionRows.map((s) => s.id);

  const lineRows = (await conn('stock_control_session_lines')
    .select('*')
    .where('restaurant_id', rid)
    .whereIn('session_id', sessionIds)
    .orderBy('created_at', 'asc')
    .orderBy('controlled_stock_name', 'asc')) as SessionLineRow[];

  const controlledIds = Array.from(
    new Set(lineRows.map((l) => l.controlled_stock_id).filter(Boolean)),
  );

  const stockCurrentMap = new Map<string, { quantity: number; name: string; unit: string }>();
  if (controlledIds.length > 0) {
    const stockRows = (await conn('stocks')
      .select('id', 'quantity', 'name', 'unit')
      .where('restaurant_id', rid)
      .whereNull('deleted_at')
      .whereIn('id', controlledIds)) as Array<{
      id: string;
      quantity: number;
      name: string;
      unit: string;
    }>;
    for (const s of stockRows) {
      stockCurrentMap.set(s.id, {
        quantity: roundStockQty(Number(s.quantity || 0)),
        name: s.name,
        unit: s.unit,
      });
    }
  }

  const earliestOpenedAt = sessionRows.reduce(
    (min, s) => (s.opened_at < min ? s.opened_at : min),
    sessionRows[0].opened_at,
  );

  const movementRows =
    controlledIds.length > 0
      ? ((await conn('stock_movements')
          .select('stock_id', 'movement_type', 'quantity_delta', 'created_at')
          .where('restaurant_id', rid)
          .whereIn('stock_id', controlledIds)
          .where('created_at', '>=', earliestOpenedAt)
          .whereIn('movement_type', ['AUTO_ORDER', 'CANCEL_RESTORE', 'OUT', 'LOSS', 'WASTE'])) as Array<{
          stock_id: string;
          movement_type: string;
          quantity_delta: number;
          created_at: string;
        }>)
      : [];

  const linesBySession = new Map<string, SessionLineRow[]>();
  for (const line of lineRows) {
    const arr = linesBySession.get(line.session_id) ?? [];
    arr.push(line);
    linesBySession.set(line.session_id, arr);
  }

  return sessionRows.map((session) => {
    const isOpen = session.status === 'OPEN';
    const rawLines = linesBySession.get(session.id) ?? [];
    const lines: StockControlSessionLine[] = rawLines.map((line) => {
      const relevantMovements = movementRows.filter(
        (m) =>
          m.stock_id === line.controlled_stock_id &&
          m.created_at >= session.opened_at &&
          (isOpen || !session.closed_at || m.created_at <= session.closed_at),
      );

      let soldConsumed = 0;
      let manualOrLoss = 0;
      for (const m of relevantMovements) {
        const delta = Number(m.quantity_delta || 0);
        if (m.movement_type === 'AUTO_ORDER' || m.movement_type === 'CANCEL_RESTORE') {
          soldConsumed += -delta;
        } else if (m.movement_type === 'OUT' || m.movement_type === 'LOSS' || m.movement_type === 'WASTE') {
          manualOrLoss += -delta;
        }
      }

      const soldConsumedQty = roundStockQty(Math.max(0, soldConsumed));
      const manualOrLossQty = roundStockQty(Math.max(0, manualOrLoss));
      const liveStock = stockCurrentMap.get(line.controlled_stock_id);
      const currentRemainingQty = isOpen
        ? roundStockQty(Math.max(0, Number(liveStock?.quantity ?? 0)))
        : roundStockQty(Math.max(0, Number(line.remaining_at_close_qty ?? 0)));

      const consumedQty = isOpen
        ? roundStockQty(soldConsumedQty + manualOrLossQty)
        : roundStockQty(Number(line.consumed_qty || 0));

      return {
        id: line.id,
        sessionId: line.session_id,
        rawStockId: line.raw_stock_id,
        rawStockName: line.raw_stock_name,
        rawStockUnit: line.raw_stock_unit,
        controlledStockId: line.controlled_stock_id,
        controlledStockName: liveStock?.name || line.controlled_stock_name,
        controlledStockUnit: liveStock?.unit || line.controlled_stock_unit,
        openingControlledQty: roundStockQty(Number(line.opening_controlled_qty || 0)),
        importedQty: roundStockQty(Number(line.imported_qty || 0)),
        consumedQty,
        soldConsumedQty,
        manualOrLossQty,
        currentRemainingQty,
        remainingAtCloseQty:
          line.remaining_at_close_qty !== null && line.remaining_at_close_qty !== undefined
            ? roundStockQty(Number(line.remaining_at_close_qty))
            : null,
        returnedQty: roundStockQty(Number(line.returned_qty || 0)),
        unitCostXof: Math.max(0, Math.round(Number(line.unit_cost_xof || 0))),
        createdAt: line.created_at,
        updatedAt: line.updated_at,
      };
    });

    return {
      id: session.id,
      restaurantId: session.restaurant_id,
      sessionNumber: session.session_number,
      status: session.status === 'OPEN' ? 'OPEN' : 'CLOSED',
      openedByUserId: session.opened_by_user_id ?? null,
      openedByName: session.opened_by_name,
      closedByUserId: session.closed_by_user_id ?? null,
      closedByName: session.closed_by_name || '',
      openedAt: session.opened_at,
      closedAt: session.closed_at ?? null,
      notes: session.notes || '',
      prepEstimateXof: Math.max(0, Math.round(Number(session.prep_estimate_xof || 0))),
      lines,
    };
  });
}

async function processSessionImportsInTx(
  trx: Knex.Transaction,
  auth: AuthContext,
  sessionId: string,
  sessionNumber: string,
  imports: StockControlImportInput[],
) {
  const rid = auth.restaurantId!;
  const now = new Date().toISOString();

  for (const item of imports) {
    const rawStockId = typeof item.rawStockId === 'string' ? item.rawStockId.trim() : '';
    const rawQty = Number(item.quantity);
    if (!rawStockId) {
      throw new AppError(400, 'Stock brut source requis pour l’import.');
    }
    if (!Number.isFinite(rawQty) || rawQty <= 0) {
      throw new AppError(400, 'La quantité importée doit être strictement positive.');
    }
    const cleanQty = roundStockQty(rawQty);

    const rawPeek = await restaurantRepository.findStockById(rawStockId, rid, trx);
    if (!rawPeek) {
      throw new AppError(404, 'Stock brut introuvable.');
    }
    if (rawPeek.stock_section === 'BEVERAGE') {
      throw new AppError(
        400,
        `« ${rawPeek.name} » appartient au stock boissons et est exclu des sessions de contrôle cuisine.`,
      );
    }
    if (Number(rawPeek.manual_tracking || 0) === 1) {
      throw new AppError(
        400,
        `« ${rawPeek.name} » est un ingrédient de préparation à suivi manuel et est exclu du stock contrôlé.`,
      );
    }
    if (rawPeek.kitchen_stock_type !== 'RAW_BULK') {
      throw new AppError(
        400,
        `« ${rawPeek.name} » doit appartenir au stock brut cuisine pour être importé en session de contrôle.`,
      );
    }

    const requestedTransferUnit =
      typeof item.unit === 'string' && item.unit.trim() ? item.unit.trim().slice(0, 24) : '';
    const requestedTargetId =
      typeof item.targetControlledStockId === 'string' && item.targetControlledStockId.trim()
        ? item.targetControlledStockId.trim()
        : null;
    const requestedTargetName =
      typeof item.targetName === 'string' && item.targetName.trim().length >= 2
        ? item.targetName.trim().slice(0, 120)
        : '';
    const requestedTargetUnit =
      typeof item.targetUnit === 'string' && item.targetUnit.trim()
        ? item.targetUnit.trim().slice(0, 24)
        : '';

    let resolvedTargetId = requestedTargetId;
    if (!resolvedTargetId) {
      const linked = await restaurantRepository.findLinkedControlledStockForBulk(
        rawStockId,
        rid,
        trx,
      );
      if (linked && Number(linked.manual_tracking || 0) === 0) {
        resolvedTargetId = linked.id;
      } else {
        const effectiveUnit = requestedTransferUnit || rawPeek.unit;
        const srcCheck = convertStockUnit(cleanQty, effectiveUnit, rawPeek.unit);
        if ('error' in srcCheck) {
          throw new AppError(400, srcCheck.error);
        }
        const targetUnit = requestedTargetUnit || rawPeek.unit;
        const tgtCheck = convertStockUnit(cleanQty, effectiveUnit, targetUnit);
        if ('error' in tgtCheck) {
          throw new AppError(400, tgtCheck.error);
        }
        const computedUnitCost =
          tgtCheck.quantity > 0
            ? Math.max(
                0,
                Math.round(
                  (srcCheck.quantity * Number(rawPeek.unit_cost_xof || 0)) / tgtCheck.quantity,
                ),
              )
            : Number(rawPeek.unit_cost_xof || 0);

        resolvedTargetId = await restaurantRepository.createStockItem(
          {
            rid,
            name: requestedTargetName || `${rawPeek.name} (Contrôlé)`,
            unit: targetUnit,
            stockSection: 'KITCHEN',
            stockKind: 'COMPONENT',
            kitchenStockType: 'CONTROLLED',
            sourceStockId: rawPeek.id,
            manualTracking: false,
            quantity: 0,
            minThreshold: 0,
            unitCostXof: computedUnitCost,
            supplierName: rawPeek.supplier_name || '',
            userId: auth.userId,
          },
          trx,
        );
      }
    }

    if (resolvedTargetId === rawStockId) {
      throw new AppError(400, 'Les stocks brut et contrôlé doivent être distincts.');
    }

    const lockMap = await restaurantRepository.findStocksForUpdate(
      [rawStockId, resolvedTargetId],
      rid,
      trx,
    );
    const rawStock = lockMap.get(rawStockId);
    const controlledStock = lockMap.get(resolvedTargetId);
    if (!rawStock || !controlledStock) {
      throw new AppError(404, 'Stock brut ou contrôlé introuvable.');
    }
    if (controlledStock.stock_section === 'BEVERAGE') {
      throw new AppError(
        400,
        `« ${controlledStock.name} » appartient au stock boissons et ne peut pas recevoir un import cuisine.`,
      );
    }
    if (controlledStock.manual_tracking === 1) {
      throw new AppError(
        400,
        `« ${controlledStock.name} » est un ingrédient de préparation manuel et ne peut pas être utilisé en stock contrôlé.`,
      );
    }
    if (controlledStock.kitchen_stock_type !== 'CONTROLLED') {
      throw new AppError(
        400,
        `« ${controlledStock.name} » doit être un élément du stock contrôlé cuisine.`,
      );
    }

    const effectiveUnit = requestedTransferUnit || rawStock.unit;
    const srcConverted = convertStockUnit(cleanQty, effectiveUnit, rawStock.unit);
    if ('error' in srcConverted) {
      throw new AppError(
        400,
        `Unité d’import (${effectiveUnit}) incompatible avec « ${rawStock.name} » (${rawStock.unit}).`,
      );
    }
    const tgtConverted = convertStockUnit(cleanQty, effectiveUnit, controlledStock.unit);
    if ('error' in tgtConverted) {
      throw new AppError(
        400,
        `Unités incompatibles entre « ${rawStock.name} » (${effectiveUnit}) et « ${controlledStock.name} » (${controlledStock.unit}).`,
      );
    }

    const rawDeduction = roundStockQty(srcConverted.quantity);
    const controlledAddition = roundStockQty(tgtConverted.quantity);
    const currentRawQty = Number(rawStock.quantity || 0);
    if (currentRawQty < rawDeduction) {
      throw new AppError(
        409,
        `Stock brut insuffisant pour « ${rawStock.name} » (disponible : ${currentRawQty} ${rawStock.unit}, demandé : ${rawDeduction} ${rawStock.unit}).`,
      );
    }

    const openingControlledBefore = roundStockQty(Number(controlledStock.quantity || 0));
    const nextRawQty = roundStockQty(currentRawQty - rawDeduction);
    const nextControlledQty = roundStockQty(openingControlledBefore + controlledAddition);

    const customReason =
      typeof item.reason === 'string' && item.reason.trim()
        ? item.reason.trim().slice(0, 180)
        : '';

    await restaurantRepository.applyStockMovement(
      {
        rid,
        stockId: rawStock.id,
        nextQty: nextRawQty,
        movementType: 'TRANSFER_OUT',
        delta: -rawDeduction,
        reason: customReason
          ? `Session ${sessionNumber} → ${controlledStock.name} (${customReason})`
          : `Session ${sessionNumber} : import vers ${controlledStock.name}`,
        userId: auth.userId,
        controlSessionId: sessionId,
      },
      trx,
    );

    await restaurantRepository.applyStockMovement(
      {
        rid,
        stockId: controlledStock.id,
        nextQty: nextControlledQty,
        movementType: 'TRANSFER_IN',
        delta: controlledAddition,
        reason: customReason
          ? `Session ${sessionNumber} ← ${rawStock.name} (${customReason})`
          : `Session ${sessionNumber} : reçu de ${rawStock.name}`,
        userId: auth.userId,
        controlSessionId: sessionId,
      },
      trx,
    );

    if (!controlledStock.source_stock_id) {
      await trx('stocks')
        .where({ id: controlledStock.id, restaurant_id: rid })
        .update({ source_stock_id: rawStock.id, updated_at: now });
    }

    const existingLine = (await trx('stock_control_session_lines')
      .select('*')
      .where({
        session_id: sessionId,
        controlled_stock_id: controlledStock.id,
        restaurant_id: rid,
      })
      .first()) as SessionLineRow | undefined;

    const effectiveUnitCost = Math.max(
      0,
      Math.round(Number(controlledStock.unit_cost_xof || rawStock.unit_cost_xof || 0)),
    );

    if (existingLine) {
      await trx('stock_control_session_lines')
        .where({ id: existingLine.id, restaurant_id: rid })
        .update({
          raw_stock_id: rawStock.id,
          raw_stock_name: rawStock.name,
          raw_stock_unit: rawStock.unit,
          controlled_stock_name: controlledStock.name,
          controlled_stock_unit: controlledStock.unit,
          imported_qty: roundStockQty(Number(existingLine.imported_qty || 0) + controlledAddition),
          unit_cost_xof: effectiveUnitCost,
          updated_at: now,
        });
    } else {
      await trx('stock_control_session_lines').insert({
        id: generateId('scsl'),
        session_id: sessionId,
        restaurant_id: rid,
        raw_stock_id: rawStock.id,
        raw_stock_name: rawStock.name,
        raw_stock_unit: rawStock.unit,
        controlled_stock_id: controlledStock.id,
        controlled_stock_name: controlledStock.name,
        controlled_stock_unit: controlledStock.unit,
        opening_controlled_qty: openingControlledBefore,
        imported_qty: controlledAddition,
        consumed_qty: 0,
        remaining_at_close_qty: null,
        returned_qty: 0,
        unit_cost_xof: effectiveUnitCost,
        created_at: now,
        updated_at: now,
      });
    }
  }
}

export async function listStockControlSessions(
  rid: string,
): Promise<StockControlOverview> {
  assertTenantId(rid);
  const kx = getKnex();
  const sessionRows = (await kx('stock_control_sessions')
    .select('*')
    .where('restaurant_id', rid)
    .orderByRaw("CASE WHEN status = 'OPEN' THEN 0 ELSE 1 END asc")
    .orderBy('opened_at', 'desc')
    .limit(40)) as SessionRow[];

  const [sessions, prepSummary] = await Promise.all([
    hydrateSessions(rid, sessionRows, kx),
    buildPrepSummary(rid, kx),
  ]);

  const activeSession = sessions.find((s) => s.status === 'OPEN') ?? null;
  return {
    activeSession,
    sessions,
    prepSummary,
  };
}

export async function openStockControlSession(
  auth: AuthContext,
  body: { notes?: string; imports: StockControlImportInput[] },
): Promise<{ session: StockControlSession; prepSummary: StockControlPrepSummary }> {
  const rid = auth.restaurantId!;
  assertTenantId(rid);

  const imports = Array.isArray(body?.imports) ? body.imports : [];
  if (imports.length === 0) {
    throw new AppError(
      400,
      'Importez au moins un élément du stock brut cuisine pour ouvrir la session.',
    );
  }
  const notes = typeof body?.notes === 'string' ? body.notes.trim().slice(0, 400) : '';

  const { sessionId, prepSummary } = await withTransaction(async (trx) => {
    const existingOpen = (await trx('stock_control_sessions')
      .select('id', 'session_number')
      .where({ restaurant_id: rid, status: 'OPEN' })
      .first()) as { id: string; session_number: string } | undefined;

    if (existingOpen) {
      throw new AppError(
        409,
        `Une session de contrôle (${existingOpen.session_number}) est déjà ouverte. Clôturez-la ou importez dedans.`,
      );
    }

    const existingNums = (await trx('stock_control_sessions')
      .select('session_number')
      .where('restaurant_id', rid)) as Array<{ session_number: string }>;
    const maxNum = existingNums.reduce(
      (max, r) => Math.max(max, parseSessionNumericSuffix(String(r.session_number || ''))),
      0,
    );
    const sessionNumber = `SC-${String(maxNum + 1).padStart(4, '0')}`;
    const newSessionId = generateId('scs');
    const now = new Date().toISOString();
    const prep = await buildPrepSummary(rid, trx);

    try {
      await trx('stock_control_sessions').insert({
        id: newSessionId,
        restaurant_id: rid,
        session_number: sessionNumber,
        status: 'OPEN',
        opened_by_user_id: auth.userId ?? null,
        opened_by_name: auth.fullName || auth.email || 'Responsable',
        closed_by_user_id: null,
        closed_by_name: '',
        opened_at: now,
        closed_at: null,
        notes,
        prep_estimate_xof: prep.totalEstimateXof,
      });
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (
        code === '23505' ||
        code === 'SQLITE_CONSTRAINT' ||
        code === 'SQLITE_CONSTRAINT_UNIQUE'
      ) {
        throw new AppError(
          409,
          'Une session de contrôle est déjà ouverte pour cet établissement.',
        );
      }
      throw err;
    }

    await processSessionImportsInTx(trx, auth, newSessionId, sessionNumber, imports);

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'STOCK_CONTROL_SESSION_OPENED',
      targetType: 'STOCK_CONTROL_SESSION',
      targetId: newSessionId,
      details: `${sessionNumber} ouverte avec ${imports.length} import(s) brut → contrôlé`,
    });

    return { sessionId: newSessionId, prepSummary: prep };
  });

  broadcastRestaurantEvent(rid, 'stock:updated', { controlSessionId: sessionId });
  broadcastRestaurantEvent(rid, 'menu:updated', { controlSessionId: sessionId });

  const kx = getKnex();
  const row = (await kx('stock_control_sessions')
    .select('*')
    .where({ id: sessionId, restaurant_id: rid })
    .first()) as SessionRow | undefined;
  if (!row) {
    throw new AppError(500, 'Session introuvable après ouverture.');
  }
  const [session] = await hydrateSessions(rid, [row], kx);
  return { session, prepSummary };
}

export async function importToStockControlSession(
  auth: AuthContext,
  sessionId: string,
  body: { imports: StockControlImportInput[] },
): Promise<{ session: StockControlSession; prepSummary: StockControlPrepSummary }> {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const imports = Array.isArray(body?.imports) ? body.imports : [];
  if (imports.length === 0) {
    throw new AppError(400, 'Sélectionnez au moins un élément du stock brut à importer.');
  }

  const prepSummary = await withTransaction(async (trx) => {
    const qb = trx('stock_control_sessions')
      .select('*')
      .where({ id: sessionId, restaurant_id: rid });
    if (getDbClientType(trx) === 'pg') {
      qb.forUpdate();
    }
    const session = (await qb.first()) as SessionRow | undefined;
    if (!session) {
      throw new AppError(404, 'Session de contrôle introuvable.');
    }
    if (session.status !== 'OPEN') {
      throw new AppError(
        409,
        'Impossible d’importer dans une session déjà clôturée.',
      );
    }

    await processSessionImportsInTx(trx, auth, session.id, session.session_number, imports);

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'STOCK_CONTROL_SESSION_IMPORTED',
      targetType: 'STOCK_CONTROL_SESSION',
      targetId: session.id,
      details: `${session.session_number} · +${imports.length} import(s) brut → contrôlé`,
    });

    return buildPrepSummary(rid, trx);
  });

  broadcastRestaurantEvent(rid, 'stock:updated', { controlSessionId: sessionId });
  broadcastRestaurantEvent(rid, 'menu:updated', { controlSessionId: sessionId });

  const kx = getKnex();
  const row = (await kx('stock_control_sessions')
    .select('*')
    .where({ id: sessionId, restaurant_id: rid })
    .first()) as SessionRow | undefined;
  if (!row) {
    throw new AppError(404, 'Session de contrôle introuvable.');
  }
  const [session] = await hydrateSessions(rid, [row], kx);
  return { session, prepSummary };
}

export async function closeStockControlSession(
  auth: AuthContext,
  sessionId: string,
  body?: { notes?: string },
): Promise<{ session: StockControlSession; prepSummary: StockControlPrepSummary }> {
  const rid = auth.restaurantId!;
  assertTenantId(rid);
  const closeNotes =
    typeof body?.notes === 'string' ? body.notes.trim().slice(0, 400) : '';

  const prepSummary = await withTransaction(async (trx) => {
    const qb = trx('stock_control_sessions')
      .select('*')
      .where({ id: sessionId, restaurant_id: rid });
    if (getDbClientType(trx) === 'pg') {
      qb.forUpdate();
    }
    const session = (await qb.first()) as SessionRow | undefined;
    if (!session) {
      throw new AppError(404, 'Session de contrôle introuvable.');
    }
    if (session.status !== 'OPEN') {
      throw new AppError(409, 'Cette session de contrôle est déjà clôturée.');
    }

    const lines = (await trx('stock_control_session_lines')
      .select('*')
      .where({ session_id: session.id, restaurant_id: rid })
      .orderBy('created_at', 'asc')) as SessionLineRow[];

    const now = new Date().toISOString();
    const idsToLock = new Set<string>();
    for (const line of lines) {
      if (line.controlled_stock_id) idsToLock.add(line.controlled_stock_id);
      if (line.raw_stock_id) idsToLock.add(line.raw_stock_id);
    }

    const stockMap = await restaurantRepository.findStocksForUpdate(
      Array.from(idsToLock),
      rid,
      trx,
    );

    const extraSourceIds = new Set<string>();
    for (const line of lines) {
      const controlled = stockMap.get(line.controlled_stock_id);
      if (controlled?.source_stock_id && !stockMap.has(controlled.source_stock_id)) {
        extraSourceIds.add(controlled.source_stock_id);
      }
    }
    if (extraSourceIds.size > 0) {
      const extraMap = await restaurantRepository.findStocksForUpdate(
        Array.from(extraSourceIds),
        rid,
        trx,
      );
      for (const [k, v] of extraMap.entries()) {
        stockMap.set(k, v);
      }
    }

    const controlledIds = lines.map((l) => l.controlled_stock_id).filter(Boolean);
    const movementRows =
      controlledIds.length > 0
        ? ((await trx('stock_movements')
            .select('stock_id', 'movement_type', 'quantity_delta')
            .where('restaurant_id', rid)
            .whereIn('stock_id', controlledIds)
            .where('created_at', '>=', session.opened_at)
            .whereIn('movement_type', ['AUTO_ORDER', 'CANCEL_RESTORE', 'OUT', 'LOSS', 'WASTE'])) as Array<{
            stock_id: string;
            movement_type: string;
            quantity_delta: number;
          }>)
        : [];

    let totalReturnedLines = 0;

    for (const line of lines) {
      const controlled = stockMap.get(line.controlled_stock_id);
      const remainingAtClose = controlled
        ? roundStockQty(Math.max(0, Number(controlled.quantity || 0)))
        : 0;

      let netConsumed = 0;
      for (const m of movementRows) {
        if (m.stock_id === line.controlled_stock_id) {
          netConsumed += -Number(m.quantity_delta || 0);
        }
      }
      const consumedQty = roundStockQty(Math.max(0, netConsumed));

      let returnedQtyInControlledUnit = 0;

      if (controlled && remainingAtClose > 0) {
        const candidateRaw =
          stockMap.get(line.raw_stock_id) ||
          (controlled.source_stock_id ? stockMap.get(controlled.source_stock_id) : undefined);

        if (
          candidateRaw &&
          candidateRaw.stock_section === 'KITCHEN' &&
          candidateRaw.kitchen_stock_type === 'RAW_BULK'
        ) {
          const converted = convertStockUnit(
            remainingAtClose,
            controlled.unit,
            candidateRaw.unit,
          );
          if ('error' in converted) {
            throw new AppError(
              400,
              `Unités incompatibles pour le retour fin de journée de « ${controlled.name} » (${controlled.unit}) vers « ${candidateRaw.name} » (${candidateRaw.unit}).`,
            );
          }
          const addedRawQty = roundStockQty(converted.quantity);
          const nextRawQty = roundStockQty(Number(candidateRaw.quantity || 0) + addedRawQty);

          await restaurantRepository.applyStockMovement(
            {
              rid,
              stockId: controlled.id,
              nextQty: 0,
              movementType: 'TRANSFER_OUT',
              delta: -remainingAtClose,
              reason: `Clôture ${session.session_number} : retour fin de journée → ${candidateRaw.name}`,
              userId: auth.userId,
              controlSessionId: session.id,
            },
            trx,
          );

          await restaurantRepository.applyStockMovement(
            {
              rid,
              stockId: candidateRaw.id,
              nextQty: nextRawQty,
              movementType: 'TRANSFER_IN',
              delta: addedRawQty,
              reason: `Clôture ${session.session_number} : réattribution fin de journée ← ${controlled.name}`,
              userId: auth.userId,
              controlSessionId: session.id,
            },
            trx,
          );

          candidateRaw.quantity = nextRawQty;
          controlled.quantity = 0;
          returnedQtyInControlledUnit = remainingAtClose;
          totalReturnedLines += 1;
        }
      }

      await trx('stock_control_session_lines')
        .where({ id: line.id, restaurant_id: rid })
        .update({
          consumed_qty: consumedQty,
          remaining_at_close_qty: remainingAtClose,
          returned_qty: returnedQtyInControlledUnit,
          updated_at: now,
        });
    }

    const prep = await buildPrepSummary(rid, trx);
    const mergedNotes =
      closeNotes && session.notes
        ? `${session.notes} · Clôture : ${closeNotes}`.slice(0, 400)
        : closeNotes || session.notes || '';

    await trx('stock_control_sessions')
      .where({ id: session.id, restaurant_id: rid })
      .update({
        status: 'CLOSED',
        closed_by_user_id: auth.userId ?? null,
        closed_by_name: auth.fullName || auth.email || 'Responsable',
        closed_at: now,
        notes: mergedNotes,
        prep_estimate_xof: prep.totalEstimateXof,
      });

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'STOCK_CONTROL_SESSION_CLOSED',
      targetType: 'STOCK_CONTROL_SESSION',
      targetId: session.id,
      details: `${session.session_number} clôturée · ${totalReturnedLines} ligne(s) réattribuée(s) au stock global`,
    });

    return prep;
  });

  broadcastRestaurantEvent(rid, 'stock:updated', { controlSessionId: sessionId });
  broadcastRestaurantEvent(rid, 'menu:updated', { controlSessionId: sessionId });

  const kx = getKnex();
  const row = (await kx('stock_control_sessions')
    .select('*')
    .where({ id: sessionId, restaurant_id: rid })
    .first()) as SessionRow | undefined;
  if (!row) {
    throw new AppError(404, 'Session de contrôle introuvable.');
  }
  const [session] = await hydrateSessions(rid, [row], kx);
  return { session, prepSummary };
}
