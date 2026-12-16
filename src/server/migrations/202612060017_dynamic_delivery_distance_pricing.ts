import type { Knex } from 'knex';

async function addColIfMissing(
  knex: Knex,
  tableName: string,
  columnName: string,
  cb: (t: Knex.CreateTableBuilder) => void,
): Promise<void> {
  if (!(await knex.schema.hasTable(tableName))) return;
  if (!(await knex.schema.hasColumn(tableName, columnName))) {
    await knex.schema.alterTable(tableName, cb);
  }
}

async function dropColIfPresent(
  knex: Knex,
  tableName: string,
  columnName: string,
): Promise<void> {
  if (!(await knex.schema.hasTable(tableName))) return;
  if (await knex.schema.hasColumn(tableName, columnName)) {
    await knex.schema.alterTable(tableName, (t) => {
      t.dropColumn(columnName);
    });
  }
}

const SEEDED_COORDS: Array<{ id: string; latitude: number; longitude: number }> = [
  { id: 'rest_sillage_01', latitude: 5.2917, longitude: -3.9969 },
  { id: 'rest_plateau_02', latitude: 5.3235, longitude: -4.0205 },
  { id: 'rest_bassam_03', latitude: 5.2094, longitude: -3.7388 },
];

/**
 * Calcul dynamique des frais de livraison par distance Google Maps :
 * - restaurants : latitude, longitude, delivery_base_fee_xof, delivery_per_km_xof, delivery_max_km
 * - orders : delivery_distance_km, delivery_duration_min
 */
export async function up(knex: Knex): Promise<void> {
  await addColIfMissing(knex, 'restaurants', 'latitude', (t) => {
    t.double('latitude').nullable();
  });
  await addColIfMissing(knex, 'restaurants', 'longitude', (t) => {
    t.double('longitude').nullable();
  });
  await addColIfMissing(knex, 'restaurants', 'delivery_base_fee_xof', (t) => {
    t.integer('delivery_base_fee_xof').notNullable().defaultTo(1000);
  });
  await addColIfMissing(knex, 'restaurants', 'delivery_per_km_xof', (t) => {
    t.integer('delivery_per_km_xof').notNullable().defaultTo(300);
  });
  await addColIfMissing(knex, 'restaurants', 'delivery_max_km', (t) => {
    t.double('delivery_max_km').notNullable().defaultTo(25);
  });

  await addColIfMissing(knex, 'orders', 'delivery_distance_km', (t) => {
    t.double('delivery_distance_km').nullable();
  });
  await addColIfMissing(knex, 'orders', 'delivery_duration_min', (t) => {
    t.integer('delivery_duration_min').nullable();
  });

  if (await knex.schema.hasTable('restaurants')) {
    for (const row of SEEDED_COORDS) {
      await knex('restaurants')
        .where({ id: row.id })
        .whereNull('latitude')
        .update({
          latitude: row.latitude,
          longitude: row.longitude,
        });
    }
  }
}

export async function down(knex: Knex): Promise<void> {
  await dropColIfPresent(knex, 'orders', 'delivery_duration_min');
  await dropColIfPresent(knex, 'orders', 'delivery_distance_km');
  await dropColIfPresent(knex, 'restaurants', 'delivery_max_km');
  await dropColIfPresent(knex, 'restaurants', 'delivery_per_km_xof');
  await dropColIfPresent(knex, 'restaurants', 'delivery_base_fee_xof');
  await dropColIfPresent(knex, 'restaurants', 'longitude');
  await dropColIfPresent(knex, 'restaurants', 'latitude');
}
