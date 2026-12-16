import type { Knex } from 'knex';

const DEFAULT_DELIVERY_ZONES_JSON = JSON.stringify([
  { id: 'zone_cocody', name: 'Cocody / Plateau', feeXof: 1500, minOrderXof: 5000 },
  { id: 'zone_marcory', name: 'Marcory / Zone 4', feeXof: 2000, minOrderXof: 5000 },
  { id: 'zone_yop', name: 'Yopougon / Abobo', feeXof: 2500, minOrderXof: 8000 },
]);

const DEFAULT_PICKUP_SLOTS_JSON = JSON.stringify([
  'Dès que possible (20 min)',
  '12:30 - 13:00',
  '13:00 - 13:30',
  '19:30 - 20:00',
  '20:00 - 20:30',
]);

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

/**
 * Migration complète réversible PostgreSQL & SQLite :
 * aligne toutes les tables, colonnes v2 (boutique, livraison, fidélité,
 * combos, promotions, caisse Z, appels table, avis multi-critères,
 * inventaires, planning/pointage, facturation B2B), contraintes d'unicité
 * et index composites multi-tenant.
 */
export async function up(knex: Knex): Promise<void> {
  // 1. Colonnes complémentaires sur tables existantes
  for (const tbl of ['restaurants', 'tenants'] as const) {
    await addColIfMissing(knex, tbl, 'printer_settings_json', (t) => {
      t.text('printer_settings_json')
        .notNullable()
        .defaultTo(
          '{"paperWidth":"80mm","connectionType":"BROWSER","printerHost":"","printerPort":9100,"autoPrintReceipt":false,"autoPrintKitchenTicket":false}',
        );
    });
  }

  await addColIfMissing(knex, 'restaurants', 'storefront_enabled', (t) => {
    t.integer('storefront_enabled').notNullable().defaultTo(1);
  });
  await addColIfMissing(knex, 'restaurants', 'delivery_enabled', (t) => {
    t.integer('delivery_enabled').notNullable().defaultTo(1);
  });
  await addColIfMissing(knex, 'restaurants', 'delivery_zones_json', (t) => {
    t.text('delivery_zones_json').notNullable().defaultTo(DEFAULT_DELIVERY_ZONES_JSON);
  });
  await addColIfMissing(knex, 'restaurants', 'pickup_slots_json', (t) => {
    t.text('pickup_slots_json').notNullable().defaultTo(DEFAULT_PICKUP_SLOTS_JSON);
  });
  await addColIfMissing(knex, 'restaurants', 'loyalty_enabled', (t) => {
    t.integer('loyalty_enabled').notNullable().defaultTo(1);
  });
  await addColIfMissing(knex, 'restaurants', 'loyalty_points_per_1000_xof', (t) => {
    t.integer('loyalty_points_per_1000_xof').notNullable().defaultTo(10);
  });
  await addColIfMissing(knex, 'restaurants', 'loyalty_xof_per_point', (t) => {
    t.integer('loyalty_xof_per_point').notNullable().defaultTo(25);
  });
  await addColIfMissing(knex, 'restaurants', 'reservation_enabled', (t) => {
    t.integer('reservation_enabled').notNullable().defaultTo(1);
  });
  await addColIfMissing(knex, 'restaurants', 'reservation_deposit_xof', (t) => {
    t.integer('reservation_deposit_xof').notNullable().defaultTo(5000);
  });
  await addColIfMissing(knex, 'restaurants', 'reservation_conditions', (t) => {
    t.text('reservation_conditions')
      .notNullable()
      .defaultTo(
        "Acompte déduit de votre addition finale. Annulation ou modification gratuite jusqu'à 2h avant l'heure prévue. Retard toléré : 20 min.",
      );
  });

  await addColIfMissing(knex, 'menu_items', 'option_groups_json', (t) => {
    t.text('option_groups_json').notNullable().defaultTo('[]');
  });

  await addColIfMissing(knex, 'dining_tables', 'assigned_waiter_user_id', (t) => {
    t.string('assigned_waiter_user_id').nullable();
  });
  await addColIfMissing(knex, 'dining_tables', 'assigned_waiter_name', (t) => {
    t.string('assigned_waiter_name').notNullable().defaultTo('');
  });

  await addColIfMissing(knex, 'orders', 'customer_phone', (t) => {
    t.string('customer_phone').notNullable().defaultTo('');
  });
  await addColIfMissing(knex, 'orders', 'delivery_address', (t) => {
    t.text('delivery_address').notNullable().defaultTo('');
  });
  await addColIfMissing(knex, 'orders', 'delivery_zone', (t) => {
    t.string('delivery_zone').notNullable().defaultTo('');
  });
  await addColIfMissing(knex, 'orders', 'delivery_fee_xof', (t) => {
    t.integer('delivery_fee_xof').notNullable().defaultTo(0);
  });
  await addColIfMissing(knex, 'orders', 'scheduled_slot', (t) => {
    t.string('scheduled_slot').notNullable().defaultTo('');
  });
  await addColIfMissing(knex, 'orders', 'promo_code', (t) => {
    t.string('promo_code').notNullable().defaultTo('');
  });
  await addColIfMissing(knex, 'orders', 'loyalty_points_used', (t) => {
    t.integer('loyalty_points_used').notNullable().defaultTo(0);
  });
  await addColIfMissing(knex, 'orders', 'loyalty_points_earned', (t) => {
    t.integer('loyalty_points_earned').notNullable().defaultTo(0);
  });

  await addColIfMissing(knex, 'stocks', 'stock_section', (t) => {
    t.string('stock_section').notNullable().defaultTo('KITCHEN');
  });

  await addColIfMissing(knex, 'stock_movements', 'waste_category', (t) => {
    t.string('waste_category').notNullable().defaultTo('');
  });

  await addColIfMissing(knex, 'notifications', 'target_user_id', (t) => {
    t.string('target_user_id').nullable();
  });
  await addColIfMissing(knex, 'notifications', 'order_id', (t) => {
    t.string('order_id').nullable();
  });
  await addColIfMissing(knex, 'notifications', 'table_id', (t) => {
    t.string('table_id').nullable();
  });

  // 2. Nouvelles tables opérationnelles v2
  if (!(await knex.schema.hasTable('menu_combos'))) {
    await knex.schema.createTable('menu_combos', (t) => {
      t.string('id').primary();
      t.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      t.string('name').notNullable();
      t.text('description').notNullable().defaultTo('');
      t.integer('price_xof').notNullable();
      t.string('image_url').nullable();
      t.integer('is_daily_special').notNullable().defaultTo(0);
      t.text('items_json').notNullable().defaultTo('[]');
      t.integer('active').notNullable().defaultTo(1);
      t.string('created_at').notNullable();
      t.index(['restaurant_id'], 'idx_menu_combos_restaurant');
    });
  }

  if (!(await knex.schema.hasTable('promotions'))) {
    await knex.schema.createTable('promotions', (t) => {
      t.string('id').primary();
      t.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      t.string('name').notNullable();
      t.string('code').nullable();
      t.string('promo_type').notNullable().defaultTo('PROMO_CODE');
      t.string('discount_type').notNullable().defaultTo('PERCENT');
      t.integer('discount_value').notNullable().defaultTo(10);
      t.integer('min_order_xof').notNullable().defaultTo(0);
      t.text('days_json').notNullable().defaultTo('[0,1,2,3,4,5,6]');
      t.string('start_time').notNullable().defaultTo('17:00');
      t.string('end_time').notNullable().defaultTo('20:00');
      t.string('category_id').nullable();
      t.integer('max_uses').nullable();
      t.integer('uses_count').notNullable().defaultTo(0);
      t.integer('active').notNullable().defaultTo(1);
      t.string('created_at').notNullable();
      t.index(['restaurant_id', 'code'], 'idx_promotions_restaurant_code');
    });
  }

  if (!(await knex.schema.hasTable('cash_register_sessions'))) {
    await knex.schema.createTable('cash_register_sessions', (t) => {
      t.string('id').primary();
      t.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      t.string('z_number').notNullable().defaultTo('');
      t.string('opened_by_user_id').nullable();
      t.string('opened_by_name').notNullable();
      t.integer('opening_float_xof').notNullable().defaultTo(0);
      t.string('opened_at').notNullable();
      t.string('closed_by_user_id').nullable();
      t.string('closed_by_name').nullable();
      t.string('closed_at').nullable();
      t.string('status').notNullable().defaultTo('OPEN');
      t.integer('expected_cash_xof').notNullable().defaultTo(0);
      t.integer('expected_mobile_xof').notNullable().defaultTo(0);
      t.integer('expected_card_xof').notNullable().defaultTo(0);
      t.integer('counted_cash_xof').notNullable().defaultTo(0);
      t.integer('counted_mobile_xof').notNullable().defaultTo(0);
      t.integer('counted_card_xof').notNullable().defaultTo(0);
      t.integer('variance_xof').notNullable().defaultTo(0);
      t.integer('total_sales_xof').notNullable().defaultTo(0);
      t.integer('refunds_xof').notNullable().defaultTo(0);
      t.integer('orders_count').notNullable().defaultTo(0);
      t.text('notes').notNullable().defaultTo('');
      t.index(['restaurant_id', 'status'], 'idx_cash_register_restaurant_status');
    });
  }

  if (!(await knex.schema.hasTable('table_calls'))) {
    await knex.schema.createTable('table_calls', (t) => {
      t.string('id').primary();
      t.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      t.string('table_id').notNullable().references('id').inTable('dining_tables').onDelete('CASCADE');
      t.string('table_label').notNullable();
      t.string('call_type').notNullable().defaultTo('WAITER');
      t.text('note').notNullable().defaultTo('');
      t.string('status').notNullable().defaultTo('PENDING');
      t.string('acknowledged_by_name').nullable();
      t.string('acknowledged_at').nullable();
      t.string('created_at').notNullable();
      t.index(['restaurant_id', 'status'], 'idx_table_calls_restaurant_status');
    });
  }

  if (!(await knex.schema.hasTable('loyalty_transactions'))) {
    await knex.schema.createTable('loyalty_transactions', (t) => {
      t.string('id').primary();
      t.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      t.string('customer_id').notNullable().references('id').inTable('customers').onDelete('CASCADE');
      t.string('order_id').nullable().references('id').inTable('orders').onDelete('SET NULL');
      t.integer('points_delta').notNullable();
      t.text('reason').notNullable().defaultTo('');
      t.string('created_at').notNullable();
      t.index(['restaurant_id', 'customer_id'], 'idx_loyalty_tx_restaurant_cust');
    });
  }

  if (!(await knex.schema.hasTable('customer_reviews'))) {
    await knex.schema.createTable('customer_reviews', (t) => {
      t.string('id').primary();
      t.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      t.string('order_id').nullable().unique().references('id').inTable('orders').onDelete('CASCADE');
      t.string('order_number').notNullable().defaultTo('');
      t.string('table_label').notNullable().defaultTo('');
      t.string('customer_name').notNullable().defaultTo('Client');
      t.integer('rating').notNullable();
      t.integer('service_rating').notNullable().defaultTo(5);
      t.integer('food_rating').notNullable().defaultTo(5);
      t.integer('speed_rating').notNullable().defaultTo(5);
      t.string('waiter_name').notNullable().defaultTo('');
      t.string('channel').notNullable().defaultTo('QR_ORDER');
      t.text('comment').notNullable().defaultTo('');
      t.text('reply').notNullable().defaultTo('');
      t.string('created_at').notNullable();
      t.index(['restaurant_id', 'created_at'], 'idx_reviews_restaurant_created');
    });
  }

  if (!(await knex.schema.hasTable('inventory_counts'))) {
    await knex.schema.createTable('inventory_counts', (t) => {
      t.string('id').primary();
      t.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      t.string('title').notNullable();
      t.string('stock_section').notNullable().defaultTo('ALL');
      t.string('status').notNullable().defaultTo('VALIDATED');
      t.text('notes').notNullable().defaultTo('');
      t.integer('total_variance_xof').notNullable().defaultTo(0);
      t.string('created_by_name').notNullable().defaultTo('');
      t.string('validated_at').nullable();
      t.string('created_at').notNullable();
      t.index(['restaurant_id', 'created_at'], 'idx_inv_counts_restaurant_created');
    });
  }

  if (!(await knex.schema.hasTable('inventory_count_lines'))) {
    await knex.schema.createTable('inventory_count_lines', (t) => {
      t.string('id').primary();
      t.string('inventory_count_id').notNullable().references('id').inTable('inventory_counts').onDelete('CASCADE');
      t.string('stock_id').notNullable().references('id').inTable('stocks').onDelete('CASCADE');
      t.string('stock_name').notNullable();
      t.string('unit').notNullable().defaultTo('kg');
      t.float('expected_qty').notNullable();
      t.float('counted_qty').notNullable();
      t.float('variance_qty').notNullable();
      t.integer('unit_cost_xof').notNullable().defaultTo(0);
      t.integer('variance_xof').notNullable().defaultTo(0);
      t.index(['inventory_count_id'], 'idx_inv_count_lines_parent');
    });
  }

  if (!(await knex.schema.hasTable('staff_shifts'))) {
    await knex.schema.createTable('staff_shifts', (t) => {
      t.string('id').primary();
      t.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      t.string('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.string('staff_name').notNullable();
      t.string('role').notNullable();
      t.string('shift_date').notNullable();
      t.string('start_time').notNullable();
      t.string('end_time').notNullable();
      t.text('notes').notNullable().defaultTo('');
      t.string('created_at').notNullable();
      t.index(['restaurant_id', 'shift_date'], 'idx_staff_shifts_restaurant_date');
    });
  }

  if (!(await knex.schema.hasTable('staff_time_clocks'))) {
    await knex.schema.createTable('staff_time_clocks', (t) => {
      t.string('id').primary();
      t.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      t.string('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
      t.string('staff_name').notNullable();
      t.string('role').notNullable();
      t.string('clock_in_at').notNullable();
      t.string('clock_out_at').nullable();
      t.integer('duration_minutes').notNullable().defaultTo(0);
      t.text('notes').notNullable().defaultTo('');
      t.index(['restaurant_id', 'clock_in_at'], 'idx_staff_clocks_restaurant_in');
    });
  }

  if (!(await knex.schema.hasTable('b2b_invoices'))) {
    await knex.schema.createTable('b2b_invoices', (t) => {
      t.string('id').primary();
      t.string('restaurant_id').notNullable().references('id').inTable('restaurants').onDelete('CASCADE');
      t.string('invoice_number').notNullable().unique();
      t.string('doc_type').notNullable().defaultTo('PROFORMA');
      t.string('client_name').notNullable();
      t.string('client_company').notNullable().defaultTo('');
      t.string('client_tax_id').notNullable().defaultTo('');
      t.string('client_email').notNullable().defaultTo('');
      t.string('client_phone').notNullable().defaultTo('');
      t.text('client_address').notNullable().defaultTo('');
      t.text('items_json').notNullable().defaultTo('[]');
      t.integer('subtotal_ht_xof').notNullable().defaultTo(0);
      t.float('tax_rate_percent').notNullable().defaultTo(18.0);
      t.integer('tax_xof').notNullable().defaultTo(0);
      t.integer('total_ttc_xof').notNullable().defaultTo(0);
      t.string('status').notNullable().defaultTo('DRAFT');
      t.string('due_date').nullable();
      t.text('notes').notNullable().defaultTo('');
      t.string('created_at').notNullable();
      t.index(['restaurant_id', 'created_at'], 'idx_b2b_invoices_restaurant_created');
    });
  }

  // 3. Index composites multi-tenant & idempotence
  await knex.raw(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_reservations_idem ON reservations(restaurant_id, idempotency_key) WHERE idempotency_key IS NOT NULL',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_orders_restaurant_created ON orders(restaurant_id, created_at)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_orders_restaurant_status ON orders(restaurant_id, status)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_order_items_order ON order_items(order_id)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_payments_restaurant_created ON payments(restaurant_id, created_at)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_stocks_restaurant_section ON stocks(restaurant_id, stock_section)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_stock_movements_restaurant_created ON stock_movements(restaurant_id, created_at)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_notifications_restaurant_created ON notifications(restaurant_id, created_at)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_audit_logs_restaurant_created ON audit_logs(restaurant_id, created_at)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_auth_tokens_hash ON auth_tokens(token_hash, token_type)',
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_platform_invoices_payment_token ON platform_invoices(payment_token)',
  );
}

export async function down(knex: Knex): Promise<void> {
  const indexNames = [
    'idx_reservations_idem',
    'idx_orders_restaurant_created',
    'idx_orders_restaurant_status',
    'idx_order_items_order',
    'idx_payments_restaurant_created',
    'idx_stocks_restaurant_section',
    'idx_stock_movements_restaurant_created',
    'idx_notifications_restaurant_created',
    'idx_audit_logs_restaurant_created',
    'idx_auth_tokens_hash',
    'idx_platform_invoices_payment_token',
  ];
  for (const idx of indexNames) {
    await knex.raw(`DROP INDEX IF EXISTS ${idx}`);
  }

  const newTables = [
    'b2b_invoices',
    'staff_time_clocks',
    'staff_shifts',
    'inventory_count_lines',
    'inventory_counts',
    'customer_reviews',
    'loyalty_transactions',
    'table_calls',
    'cash_register_sessions',
    'promotions',
    'menu_combos',
  ];
  for (const tbl of newTables) {
    await knex.schema.dropTableIfExists(tbl);
  }

  await dropColIfPresent(knex, 'notifications', 'table_id');
  await dropColIfPresent(knex, 'notifications', 'order_id');
  await dropColIfPresent(knex, 'notifications', 'target_user_id');
  await dropColIfPresent(knex, 'stock_movements', 'waste_category');
  await dropColIfPresent(knex, 'stocks', 'stock_section');
  await dropColIfPresent(knex, 'orders', 'loyalty_points_earned');
  await dropColIfPresent(knex, 'orders', 'loyalty_points_used');
  await dropColIfPresent(knex, 'orders', 'promo_code');
  await dropColIfPresent(knex, 'orders', 'scheduled_slot');
  await dropColIfPresent(knex, 'orders', 'delivery_fee_xof');
  await dropColIfPresent(knex, 'orders', 'delivery_zone');
  await dropColIfPresent(knex, 'orders', 'delivery_address');
  await dropColIfPresent(knex, 'orders', 'customer_phone');
  await dropColIfPresent(knex, 'dining_tables', 'assigned_waiter_name');
  await dropColIfPresent(knex, 'dining_tables', 'assigned_waiter_user_id');
  await dropColIfPresent(knex, 'menu_items', 'option_groups_json');
  await dropColIfPresent(knex, 'restaurants', 'loyalty_xof_per_point');
  await dropColIfPresent(knex, 'restaurants', 'loyalty_points_per_1000_xof');
  await dropColIfPresent(knex, 'restaurants', 'loyalty_enabled');
  await dropColIfPresent(knex, 'restaurants', 'pickup_slots_json');
  await dropColIfPresent(knex, 'restaurants', 'delivery_zones_json');
  await dropColIfPresent(knex, 'restaurants', 'delivery_enabled');
  await dropColIfPresent(knex, 'restaurants', 'storefront_enabled');
}
