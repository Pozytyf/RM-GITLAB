import type { Knex } from 'knex';
import { generateId } from '../../db.ts';
import { getDbClientType } from '../../knex.ts';
import { BaseRepository } from '../BaseRepository.ts';

export class TablesQrSpacesRepository extends BaseRepository {
  constructor() {
    super({ tableName: 'dining_tables', tenantColumn: 'restaurant_id' });
  }

  async findTableById(
    tableId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('dining_tables')
      .select(
        'id',
        'space_id as spaceId',
        'label',
        'capacity',
        conn.raw("COALESCE(zone, '') as zone"),
        'status',
        'assigned_waiter_user_id',
        conn.raw("COALESCE(assigned_waiter_name, '') as assigned_waiter_name"),
      )
      .where({ id: tableId, restaurant_id: rid });
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const row = (await qb.first()) as
      | {
          id: string;
          spaceId: string | null;
          label: string;
          capacity: number | string;
          zone: string;
          status: string;
          assigned_waiter_user_id: string | null;
          assigned_waiter_name: string;
        }
      | undefined;
    if (!row) return undefined;
    return {
      ...row,
      capacity: Number(row.capacity || 0),
    };
  }

  async findTablesForUpdate(
    tableIds: string[],
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const uniqueSorted = [...new Set(tableIds.filter(Boolean))].sort();
    const out = new Map<
      string,
      {
        id: string;
        spaceId: string | null;
        label: string;
        capacity: number;
        zone: string;
        status: string;
        assigned_waiter_user_id: string | null;
        assigned_waiter_name: string;
      }
    >();
    for (const id of uniqueSorted) {
      const row = await this.findTableById(id, rid, trx);
      if (row) out.set(id, row);
    }
    return out;
  }

  async releaseTableIfIdle(
    tableId: string | null | undefined,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<boolean> {
    if (!tableId) return false;
    const conn = this.kx(trx);
    const activeRow = (await conn('orders')
      .where({ table_id: tableId, restaurant_id: rid })
      .whereNotIn('status', ['PAID', 'CANCELLED'])
      .count<{ c: number | string }>('* as c')
      .first());
    if (Number(activeRow?.c || 0) === 0) {
      await conn('dining_tables')
        .where({ id: tableId, restaurant_id: rid })
        .update({ status: 'AVAILABLE' });
      return true;
    }
    return false;
  }

  async findTablesWithQrAndActiveOrder(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    return await conn('dining_tables as t')
      .leftJoin('qr_codes as q', function () {
        this.on('q.table_id', '=', 't.id').andOnVal('q.status', '=', 'ACTIVE');
      })
      .select(
        't.id',
        't.restaurant_id as restaurantId',
        't.space_id as spaceId',
        't.zone',
        't.label',
        't.capacity',
        't.status',
        't.pos_x as posX',
        't.pos_y as posY',
        't.shape',
        't.assigned_waiter_user_id as assignedWaiterUserId',
        conn.raw("COALESCE(t.assigned_waiter_name, '') as \"assignedWaiterName\""),
        'q.token as qrToken',
        'q.version as qrVersion',
        'q.status as qrStatus',
        conn.raw(
          `(SELECT id FROM orders o WHERE o.table_id = t.id AND o.restaurant_id = t.restaurant_id AND o.status NOT IN ('PAID', 'CANCELLED') ORDER BY o.created_at DESC LIMIT 1) as "activeOrderId"`,
        ),
        conn.raw(
          `(SELECT total_xof FROM orders o WHERE o.table_id = t.id AND o.restaurant_id = t.restaurant_id AND o.status NOT IN ('PAID', 'CANCELLED') ORDER BY o.created_at DESC LIMIT 1) as "activeOrderTotalXof"`,
        ),
      )
      .where('t.restaurant_id', rid)
      .orderBy('t.zone', 'asc')
      .orderBy('t.label', 'asc');
  }

  async findUnassignedQrCodes(rid: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('qr_codes')
      .select('id', 'token', 'version', 'status', 'created_at as createdAt')
      .where({ restaurant_id: rid, status: 'ACTIVE' })
      .whereNull('table_id')
      .orderBy('created_at', 'desc')) as Array<{
      id: string;
      token: string;
      version: number;
      status: string;
      createdAt: string;
    }>;
  }

  async createUnassignedQrCode(rid: string, trx?: Knex | Knex.Transaction) {
    const id = generateId('qr');
    const token = `${rid.slice(-6)}-${generateId('q').slice(-8)}-v1`;
    const now = new Date().toISOString();
    await this.kx(trx)('qr_codes').insert({
      id,
      restaurant_id: rid,
      table_id: null,
      token,
      version: 1,
      status: 'ACTIVE',
      created_at: now,
    });
    return {
      id,
      token,
      version: 1,
      status: 'ACTIVE',
      createdAt: now,
    };
  }

  async assignQrCodeToTable(
    qrId: string,
    tableId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('qr_codes')
      .select('id', 'token', 'version')
      .where({ id: qrId, restaurant_id: rid, status: 'ACTIVE' })
      .whereNull('table_id');
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const candidate = (await qb.first()) as
      | { id: string; token: string; version: number }
      | undefined;
    if (!candidate) return null;

    const now = new Date().toISOString();
    await conn('qr_codes')
      .where({ table_id: tableId, restaurant_id: rid, status: 'ACTIVE' })
      .update({ status: 'REVOKED', revoked_at: now });

    await conn('qr_codes')
      .where({ id: qrId, restaurant_id: rid })
      .update({ table_id: tableId });

    await conn('qr_table_sessions')
      .where({ restaurant_id: rid, qr_token: candidate.token })
      .whereNull('table_id')
      .update({ table_id: tableId });

    return {
      id: candidate.id,
      tableId,
      token: candidate.token,
      version: Number(candidate.version || 1),
    };
  }

  async findSpaces(rid: string, trx?: Knex | Knex.Transaction) {
    const rows = (await this.kx(trx)('restaurant_spaces as s')
      .select(
        's.id',
        's.restaurant_id as restaurantId',
        's.name',
        's.description',
        's.sort_order as sortOrder',
        's.active',
        's.created_at as createdAt',
        's.updated_at as updatedAt',
      )
      .where('s.restaurant_id', rid)
      .orderBy('s.sort_order', 'asc')
      .orderBy('s.name', 'asc')) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      ...r,
      sortOrder: Number(r.sortOrder || 0),
      active: Boolean(r.active),
    }));
  }

  async findSpaceById(
    spaceId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('restaurant_spaces')
      .select('id', 'name', 'description', 'sort_order as sortOrder', 'active')
      .where({ id: spaceId, restaurant_id: rid })
      .first()) as
      | {
          id: string;
          name: string;
          description: string;
          sortOrder: number;
          active: number;
        }
      | undefined;
  }

  async findSpaceByName(
    rid: string,
    name: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('restaurant_spaces')
      .select('id', 'name')
      .where('restaurant_id', rid)
      .whereRaw('lower(name) = lower(?)', [name])
      .first()) as { id: string; name: string } | undefined;
  }

  async createSpace(
    params: {
      rid: string;
      name: string;
      description?: string;
      sortOrder?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const id = generateId('spc');
    const now = new Date().toISOString();
    let order = params.sortOrder;
    if (order === undefined) {
      const row = await conn('restaurant_spaces')
        .where('restaurant_id', params.rid)
        .count<{ c: number | string }>('* as c')
        .first();
      order = Number(row?.c || 0) + 1;
    }
    await conn('restaurant_spaces').insert({
      id,
      restaurant_id: params.rid,
      name: params.name,
      description: params.description || '',
      sort_order: order,
      active: 1,
      created_at: now,
      updated_at: now,
    });
    return {
      id,
      restaurantId: params.rid,
      name: params.name,
      description: params.description || '',
      sortOrder: order,
      active: true,
      createdAt: now,
      updatedAt: now,
    };
  }

  async updateSpace(
    spaceId: string,
    rid: string,
    updates: {
      name?: string;
      description?: string;
      sortOrder?: number;
      active?: boolean;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const patch: Record<string, unknown> = {};
    if (updates.name !== undefined) patch.name = updates.name;
    if (updates.description !== undefined) patch.description = updates.description;
    if (updates.sortOrder !== undefined) patch.sort_order = updates.sortOrder;
    if (typeof updates.active === 'boolean') patch.active = updates.active ? 1 : 0;
    if (Object.keys(patch).length > 0) {
      patch.updated_at = new Date().toISOString();
      await conn('restaurant_spaces')
        .where({ id: spaceId, restaurant_id: rid })
        .update(patch);
      if (updates.name !== undefined) {
        await conn('dining_tables')
          .where({ space_id: spaceId, restaurant_id: rid })
          .update({ zone: updates.name });
      }
    }
  }

  async countTablesInSpace(
    spaceId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const row = await this.kx(trx)('dining_tables')
      .where({ space_id: spaceId, restaurant_id: rid })
      .count<{ c: number | string }>('* as c')
      .first();
    return Number(row?.c || 0);
  }

  async deleteSpace(
    spaceId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('restaurant_spaces')
      .where({ id: spaceId, restaurant_id: rid })
      .del();
  }

  async createTableWithQr(
    rid: string,
    zone: string,
    label: string,
    capacity: number,
    posX?: number,
    posY?: number,
    shape: 'ROUND' | 'RECT' | 'SQUARE' = 'ROUND',
    assignedWaiterUserId?: string | null,
    assignedWaiterName?: string,
    trx?: Knex | Knex.Transaction,
    spaceId?: string | null,
  ) {
    const conn = this.kx(trx);
    const tableId = generateId('tbl');
    const qrToken = `${rid.slice(-6)}-${generateId('q').slice(-8)}-v1`;
    const now = new Date().toISOString();
    const countRow = (await conn('dining_tables')
      .where('restaurant_id', rid)
      .count<{ c: number | string }>('* as c')
      .first());
    const idx = Number(countRow?.c || 0);
    const defaultX = 60 + (idx % 4) * 180;
    const defaultY = 60 + Math.floor(idx / 4) * 150;

    await conn('dining_tables').insert({
      id: tableId,
      restaurant_id: rid,
      space_id: spaceId ?? null,
      zone,
      label,
      capacity,
      status: 'AVAILABLE',
      pos_x: posX ?? defaultX,
      pos_y: posY ?? defaultY,
      shape,
      assigned_waiter_user_id: assignedWaiterUserId ?? null,
      assigned_waiter_name: assignedWaiterName ?? '',
    });

    await conn('qr_codes').insert({
      id: generateId('qr'),
      restaurant_id: rid,
      table_id: tableId,
      token: qrToken,
      version: 1,
      status: 'ACTIVE',
      created_at: now,
    });

    return { tableId, qrToken };
  }

  async updateTable(
    tableId: string,
    rid: string,
    updates: {
      spaceId?: string | null;
      zone?: string;
      label?: string;
      capacity?: number;
      status?: string;
      posX?: number;
      posY?: number;
      shape?: 'ROUND' | 'RECT' | 'SQUARE';
      assignedWaiterUserId?: string | null;
      assignedWaiterName?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.spaceId !== undefined) patch.space_id = updates.spaceId;
    if (updates.zone !== undefined) patch.zone = updates.zone;
    if (updates.label !== undefined) patch.label = updates.label;
    if (updates.capacity !== undefined) patch.capacity = updates.capacity;
    if (updates.status !== undefined) patch.status = updates.status;
    if (updates.posX !== undefined && updates.posY !== undefined) {
      patch.pos_x = updates.posX;
      patch.pos_y = updates.posY;
    }
    if (updates.shape !== undefined) patch.shape = updates.shape;
    if (updates.assignedWaiterUserId !== undefined) {
      patch.assigned_waiter_user_id = updates.assignedWaiterUserId;
      patch.assigned_waiter_name = updates.assignedWaiterName ?? '';
    }
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('dining_tables')
        .where({ id: tableId, restaurant_id: rid })
        .update(patch);
    }
  }

  async findActiveOrdersForTable(
    tableId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('orders')
      .select(
        'id',
        'order_number',
        'subtotal_xof',
        'discount_xof',
        'tax_xof',
        'total_xof',
        'paid_xof',
        'notes',
        'status',
      )
      .where({ table_id: tableId, restaurant_id: rid })
      .whereNotIn('status', ['PAID', 'CANCELLED'])
      .orderBy('created_at', 'asc');
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    return (await qb) as Array<{
      id: string;
      order_number: string;
      subtotal_xof: number;
      discount_xof: number;
      tax_xof: number;
      total_xof: number;
      paid_xof: number;
      notes: string;
      status: string;
    }>;
  }

  async deleteTable(tableId: string, rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    await conn('orders')
      .where({ table_id: tableId, restaurant_id: rid })
      .update({ table_id: null });
    await conn('reservations')
      .where({ table_id: tableId, restaurant_id: rid })
      .update({ table_id: null });
    await conn('dining_tables')
      .where({ id: tableId, restaurant_id: rid })
      .del();
  }

  async transferTableOrders(
    rid: string,
    sourceTableId: string,
    targetTableId: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    await conn('orders')
      .where({ table_id: sourceTableId, restaurant_id: rid })
      .whereNotIn('status', ['PAID', 'CANCELLED'])
      .update({ table_id: targetTableId, updated_at: new Date().toISOString() });
    await conn('dining_tables')
      .where({ id: sourceTableId, restaurant_id: rid })
      .update({ status: 'AVAILABLE' });
    await conn('dining_tables')
      .where({ id: targetTableId, restaurant_id: rid })
      .update({ status: 'OCCUPIED' });
  }

  async mergeTablesOrders(
    rid: string,
    sourceTableId: string,
    targetTableId: string,
    sourceOrders: Array<{
      id: string;
      order_number: string;
      subtotal_xof: number;
      discount_xof: number;
      tax_xof: number;
      total_xof: number;
      paid_xof: number;
      notes: string;
    }>,
    targetActiveOrderId: string | null,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();

    if (targetActiveOrderId) {
      for (const src of sourceOrders) {
        await conn('order_items')
          .where('order_id', src.id)
          .update({ order_id: targetActiveOrderId });
        await conn('payments')
          .where({ order_id: src.id, restaurant_id: rid })
          .update({ order_id: targetActiveOrderId });

        const cleanNotes = src.notes || '';
        const suffix = cleanNotes
          ? ` | Fusion ${src.order_number}: ${cleanNotes}`
          : ` | Fusion ${src.order_number}`;

        await conn('orders')
          .where({ id: targetActiveOrderId, restaurant_id: rid })
          .update({
            subtotal_xof: conn.raw('subtotal_xof + ?', [src.subtotal_xof]),
            discount_xof: conn.raw('discount_xof + ?', [src.discount_xof]),
            tax_xof: conn.raw('tax_xof + ?', [src.tax_xof]),
            total_xof: conn.raw('total_xof + ?', [src.total_xof]),
            paid_xof: conn.raw('paid_xof + ?', [src.paid_xof]),
            notes: conn.raw("TRIM(COALESCE(notes, '') || ?)", [suffix]),
            updated_at: now,
          });
        await conn('orders').where({ id: src.id, restaurant_id: rid }).del();
      }
    } else {
      await conn('orders')
        .where({ table_id: sourceTableId, restaurant_id: rid })
        .whereNotIn('status', ['PAID', 'CANCELLED'])
        .update({ table_id: targetTableId, updated_at: now });
    }

    await conn('dining_tables')
      .where({ id: sourceTableId, restaurant_id: rid })
      .update({ status: 'AVAILABLE' });
    await conn('dining_tables')
      .where({ id: targetTableId, restaurant_id: rid })
      .update({ status: 'OCCUPIED' });
  }

  async updateTableStatus(
    tableId: string,
    rid: string,
    status: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('dining_tables')
      .where({ id: tableId, restaurant_id: rid })
      .update({ status });
  }

  async regenerateTableQr(
    tableId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    const maxRow = (await conn('qr_codes')
      .where('table_id', tableId)
      .select(conn.raw('COALESCE(MAX(version), 0) as v'))
      .first()) as unknown as { v: number | string };
    const nextVer = Number(maxRow?.v || 0) + 1;
    const newToken = `${rid.slice(-6)}-${generateId('q').slice(-8)}-v${nextVer}`;

    await conn('qr_codes')
      .where({ table_id: tableId, restaurant_id: rid, status: 'ACTIVE' })
      .update({ status: 'REVOKED', revoked_at: now });

    await conn('qr_codes').insert({
      id: generateId('qr'),
      restaurant_id: rid,
      table_id: tableId,
      token: newToken,
      version: nextVer,
      status: 'ACTIVE',
      created_at: now,
    });

    return { token: newToken, version: nextVer };
  }
}
