import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  if (!(await knex.schema.hasColumn('restaurant_counters', 'po_seq'))) {
    await knex.schema.alterTable('restaurant_counters', (t) => {
      t.integer('po_seq').notNullable().defaultTo(1000);
    });
  }

  // Repair any duplicate legacy numbers before enforcing the tenant-scoped
  // uniqueness constraint. Existing non-duplicate references stay unchanged.
  const rows = (await knex('purchase_orders')
    .select('id', 'restaurant_id', 'po_number', 'created_at')
    .orderBy('created_at', 'asc')
    .orderBy('id', 'asc')) as Array<{
      id: string;
      restaurant_id: string;
      po_number: string;
      created_at: string;
    }>;
  const maxByTenant = new Map<string, number>();
  for (const row of rows) {
    const match = /^PO-(\d+)$/.exec(String(row.po_number || '').trim());
    if (!match) continue;
    const value = Number(match[1]);
    if (Number.isSafeInteger(value)) {
      maxByTenant.set(row.restaurant_id, Math.max(maxByTenant.get(row.restaurant_id) || 1000, value));
    }
  }

  const seen = new Set<string>();
  for (const row of rows) {
    const key = `${row.restaurant_id}\u0000${row.po_number}`;
    if (!seen.has(key)) {
      seen.add(key);
      continue;
    }
    const next = (maxByTenant.get(row.restaurant_id) || 1000) + 1;
    maxByTenant.set(row.restaurant_id, next);
    const replacement = `PO-${next}`;
    await knex('purchase_orders')
      .where({ id: row.id, restaurant_id: row.restaurant_id })
      .update({ po_number: replacement });
    seen.add(`${row.restaurant_id}\u0000${replacement}`);
  }

  for (const [restaurantId, maxSequence] of maxByTenant) {
    const counter = (await knex('restaurant_counters')
      .select('po_seq')
      .where('restaurant_id', restaurantId)
      .first()) as { po_seq: number | string } | undefined;
    if (counter && Number(counter.po_seq) < maxSequence) {
      await knex('restaurant_counters')
        .where('restaurant_id', restaurantId)
        .update({ po_seq: maxSequence });
    }
  }

  await knex.raw(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_orders_restaurant_number ON purchase_orders(restaurant_id, po_number)',
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS idx_purchase_orders_restaurant_number');
  if (await knex.schema.hasColumn('restaurant_counters', 'po_seq')) {
    await knex.schema.alterTable('restaurant_counters', (t) => {
      t.dropColumn('po_seq');
    });
  }
}
