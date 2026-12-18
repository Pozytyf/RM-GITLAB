import type { Knex } from 'knex';
import * as m001 from '../migrations/202611180001_create_tenants_and_users.ts';
import * as m002 from '../migrations/202611180002_add_auth_rbac_fields_to_users.ts';
import * as m003 from '../migrations/202611200003_recipes_smtp_printer_infra.ts';
import * as m004 from '../migrations/202611200004_full_restomax_schema.ts';
import * as m005 from '../migrations/202611220005_complete_features.ts';
import * as m006 from '../migrations/202611230006_subscription_payment_autorenew.ts';
import * as m007 from '../migrations/202611260007_complete_production_schema.ts';
import * as m008 from '../migrations/202611260008_security_rls_and_rate_limits.ts';
import * as m009 from '../migrations/202611260009_payment_security_and_webhooks.ts';
import * as m010 from '../migrations/202611260010_atomic_order_counters_and_indexes.ts';
import * as m011 from '../migrations/202611260011_stock_policy_and_unit_consistency.ts';
import * as m012 from '../migrations/202612020012_strict_rls_and_staff_activation.ts';
import * as m013 from '../migrations/202612020013_platform_tables_rls.ts';
import * as m014 from '../migrations/202612020014_public_rls_scopes.ts';
import * as m015 from '../migrations/202612030015_atomic_purchase_order_numbers.ts';
import * as m016 from '../migrations/202612040016_menu_item_image_url_text.ts';
import * as m017 from '../migrations/202612050015_staff_username_login.ts';
import * as m018 from '../migrations/202612050017_staff_email_optional.ts';
import * as m019 from '../migrations/202612050018_unassigned_qr_codes.ts';
import * as m020 from '../migrations/202612060016_click_collect_maps_coordinates.ts';
import * as m021 from '../migrations/202612060017_dynamic_delivery_distance_pricing.ts';
import * as m022 from '../migrations/202612060019_qr_table_order_sessions.ts';
import * as m023 from '../migrations/202612060020_qr_order_addition_idempotency.ts';
import * as m024 from '../migrations/202612060021_spaces_menu_stock_staff_username.ts';
import * as m025 from '../migrations/202612060022_manual_component_stock_tracking.ts';
import * as m026 from '../migrations/202612060023_lock_down_internal_tables.ts';
import * as m027 from '../migrations/202612060024_payment_refund_idempotency.ts';
import * as m028 from '../migrations/202612060025_reservation_duration_conflicts.ts';
import * as m029 from '../migrations/202612060026_order_item_cost_snapshot.ts';
import * as m030 from '../migrations/202612060027_public_reservation_idempotency_fingerprint.ts';
import * as m031 from '../migrations/202612060028_qr_order_idempotency_fingerprint.ts';
import * as m032 from '../migrations/202612060029_rls_public_tenant_data_hardening.ts';
import * as m033 from '../migrations/202612060031_unindexed_foreign_key_performance.ts';
import * as m034 from '../migrations/202612060032_finance_report_range_indexes.ts';
import * as m035 from '../migrations/202612070033_bidirectional_menu_stock_link.ts';
import * as m036 from '../migrations/202612090034_reservations_wa_fne_accounting.ts';
import * as m037 from '../migrations/202612100035_reliability_audit_chain_archives_observability.ts';
import * as m038 from '../migrations/202612110036_reservation_deposit_checkout.ts';
import * as m039 from '../migrations/202612110037_b2b_fne_concurrency_locks.ts';
import * as m040 from '../migrations/202612110038_management_workspace_integration.ts';
import * as m041 from '../migrations/202612130039_restaurant_logo_branding.ts';
import * as m042 from '../migrations/202612130115_menu_item_portions.ts';
import * as m043 from '../migrations/202612130130_menu_combos_discount.ts';
import * as m044 from '../migrations/202612140100_recipe_optional_components.ts';
import * as m045 from '../migrations/202612170040_stock_hierarchy_and_catalog_soft_delete.ts';
import * as m046 from '../migrations/202612170041_revoke_seeded_demo_accounts.ts';
import * as m047 from '../migrations/202612170100_stock_control_sessions.ts';
import * as m048 from '../migrations/202612170101_pos_offline_vault_backups.ts';
import * as m049 from '../migrations/202612180100_stock_raw_categories.ts';

export const STATIC_MIGRATIONS: Record<string, Knex.Migration> = {
  '202611180001_create_tenants_and_users.ts': m001,
  '202611180002_add_auth_rbac_fields_to_users.ts': m002,
  '202611200003_recipes_smtp_printer_infra.ts': m003,
  '202611200004_full_restomax_schema.ts': m004,
  '202611220005_complete_features.ts': m005,
  '202611230006_subscription_payment_autorenew.ts': m006,
  '202611260007_complete_production_schema.ts': m007,
  '202611260008_security_rls_and_rate_limits.ts': m008,
  '202611260009_payment_security_and_webhooks.ts': m009,
  '202611260010_atomic_order_counters_and_indexes.ts': m010,
  '202611260011_stock_policy_and_unit_consistency.ts': m011,
  '202612020012_strict_rls_and_staff_activation.ts': m012,
  '202612020013_platform_tables_rls.ts': m013,
  '202612020014_public_rls_scopes.ts': m014,
  '202612030015_atomic_purchase_order_numbers.ts': m015,
  '202612040016_menu_item_image_url_text.ts': m016,
  '202612050015_staff_username_login.ts': m017,
  '202612050017_staff_email_optional.ts': m018,
  '202612050018_unassigned_qr_codes.ts': m019,
  '202612060016_click_collect_maps_coordinates.ts': m020,
  '202612060017_dynamic_delivery_distance_pricing.ts': m021,
  '202612060019_qr_table_order_sessions.ts': m022,
  '202612060020_qr_order_addition_idempotency.ts': m023,
  '202612060021_spaces_menu_stock_staff_username.ts': m024,
  '202612060022_manual_component_stock_tracking.ts': m025,
  '202612060023_lock_down_internal_tables.ts': m026,
  '202612060024_payment_refund_idempotency.ts': m027,
  '202612060025_reservation_duration_conflicts.ts': m028,
  '202612060026_order_item_cost_snapshot.ts': m029,
  '202612060027_public_reservation_idempotency_fingerprint.ts': m030,
  '202612060028_qr_order_idempotency_fingerprint.ts': m031,
  '202612060029_rls_public_tenant_data_hardening.ts': m032,
  '202612060031_unindexed_foreign_key_performance.ts': m033,
  '202612060032_finance_report_range_indexes.ts': m034,
  '202612070033_bidirectional_menu_stock_link.ts': m035,
  '202612090034_reservations_wa_fne_accounting.ts': m036,
  '202612100035_reliability_audit_chain_archives_observability.ts': m037,
  '202612110036_reservation_deposit_checkout.ts': m038,
  '202612110037_b2b_fne_concurrency_locks.ts': m039,
  '202612110038_management_workspace_integration.ts': m040,
  '202612130039_restaurant_logo_branding.ts': m041,
  '202612130115_menu_item_portions.ts': m042,
  '202612130130_menu_combos_discount.ts': m043,
  '202612140100_recipe_optional_components.ts': m044,
  '202612170040_stock_hierarchy_and_catalog_soft_delete.ts': m045,
  '202612170041_revoke_seeded_demo_accounts.ts': m046,
  '202612170100_stock_control_sessions.ts': m047,
  '202612170101_pos_offline_vault_backups.ts': m048,
  '202612180100_stock_raw_categories.ts': m049,
};

const MIGRATION_NAMES = Object.keys(STATIC_MIGRATIONS).sort();

export const staticMigrationSource: Knex.MigrationSource<string> = {
  getMigrations(): Promise<string[]> {
    return Promise.resolve(MIGRATION_NAMES);
  },
  getMigrationName(migration: string): string {
    return migration;
  },
  getMigration(migration: string): Promise<Knex.Migration> {
    const mod = STATIC_MIGRATIONS[migration];
    if (!mod) {
      return Promise.reject(new Error(`Migration introuvable: ${migration}`));
    }
    return Promise.resolve(mod);
  },
};
