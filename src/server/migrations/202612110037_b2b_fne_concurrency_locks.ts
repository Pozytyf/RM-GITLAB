import type { Knex } from 'knex';

/**
 * Hardens B2B invoice conversion and FNE source certification against concurrent races:
 * - Tracks proforma -> invoice linkage (`converted_invoice_id` / `source_proforma_id`)
 *   with a partial unique index preventing a single proforma from converting twice.
 * - Enforces a partial unique index on `fne_invoices(restaurant_id, source_type, source_id)`
 *   for non-manual SALE certifications so the same order or B2B invoice cannot be certified twice.
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('b2b_invoices')) {
    const hasConvertedId = await knex.schema.hasColumn('b2b_invoices', 'converted_invoice_id');
    const hasSourceProformaId = await knex.schema.hasColumn('b2b_invoices', 'source_proforma_id');

    if (!hasConvertedId || !hasSourceProformaId) {
      await knex.schema.alterTable('b2b_invoices', (table) => {
        if (!hasConvertedId) table.string('converted_invoice_id').nullable();
        if (!hasSourceProformaId) table.string('source_proforma_id').nullable();
      });
    }

    await knex.raw(
      'CREATE UNIQUE INDEX IF NOT EXISTS uq_b2b_invoices_source_proforma ON b2b_invoices (restaurant_id, source_proforma_id) WHERE source_proforma_id IS NOT NULL',
    );
  }

  if (await knex.schema.hasTable('fne_invoices')) {
    await knex.raw(
      "CREATE UNIQUE INDEX IF NOT EXISTS uq_fne_invoices_unique_source_sale ON fne_invoices (restaurant_id, source_type, source_id) WHERE source_type <> 'MANUAL' AND source_id IS NOT NULL AND invoice_type = 'SALE'",
    );
  }
}

export async function down(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('fne_invoices')) {
    await knex.raw('DROP INDEX IF EXISTS uq_fne_invoices_unique_source_sale');
  }

  if (await knex.schema.hasTable('b2b_invoices')) {
    await knex.raw('DROP INDEX IF EXISTS uq_b2b_invoices_source_proforma');
    for (const col of ['converted_invoice_id', 'source_proforma_id']) {
      if (await knex.schema.hasColumn('b2b_invoices', col)) {
        await knex.schema.alterTable('b2b_invoices', (table) => table.dropColumn(col));
      }
    }
  }
}
