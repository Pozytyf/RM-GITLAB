import type { Knex } from 'knex';
import { generateId } from '../../db.ts';
import { getDbClientType } from '../../knex.ts';
import { decryptSecret, encryptSecret } from '../../secrets.ts';
import { roundStockQty, type StockOutPolicy } from '../../../shared/stockUnits.ts';
import type {
  NotificationOrderDetails,
  NotificationOrderDetailsItem,
} from '../../../types/index.ts';
import { BaseRepository } from '../BaseRepository.ts';

export class SuppliersAlertsRepository extends BaseRepository {
  constructor() {
    super({ tableName: 'stocks', tenantColumn: 'restaurant_id' });
  }

  async findStocksAndMovements(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const stocksRaw = (await conn('stocks as s')
      .select(
        's.id',
        's.restaurant_id as restaurantId',
        's.name',
        's.unit',
        conn.raw("COALESCE(s.stock_section, 'KITCHEN') as \"stockSection\""),
        conn.raw("COALESCE(s.stock_kind, 'COMPONENT') as \"stockKind\""),
        conn.raw('COALESCE(s.manual_tracking, 0) as "manualTracking"'),
        's.quantity',
        's.min_threshold as minThreshold',
        's.unit_cost_xof as unitCostXof',
        's.supplier_name as supplierName',
        's.updated_at as updatedAt',
        conn.raw(
          '(SELECT COUNT(*) FROM menu_item_recipes r WHERE r.stock_id = s.id AND r.restaurant_id = s.restaurant_id) as "usedInRecipesCount"',
        ),
        conn.raw(
          '(SELECT mi.id FROM menu_items mi WHERE mi.stock_id = s.id AND mi.restaurant_id = s.restaurant_id LIMIT 1) as "linkedMenuItemId"',
        ),
      )
      .where('s.restaurant_id', rid)
      .orderBy('s.name', 'asc')) as Array<Record<string, unknown>>;

    const stocks = stocksRaw.map((s) => ({
      ...s,
      stockKind: s.stockKind === 'PRODUCT' ? 'PRODUCT' : 'COMPONENT',
      manualTracking: Boolean(s.manualTracking),
      linkedMenuItemId: s.linkedMenuItemId ? String(s.linkedMenuItemId) : null,
      quantity: Number(s.quantity || 0),
      minThreshold: Number(s.minThreshold || 0),
      unitCostXof: Number(s.unitCostXof || 0),
      usedInRecipesCount: Number(s.usedInRecipesCount || 0),
    }));

    const movements = await conn('stock_movements as m')
      .join('stocks as s', 's.id', 'm.stock_id')
      .select(
        'm.id',
        's.name as stockName',
        conn.raw("COALESCE(s.stock_section, 'KITCHEN') as \"stockSection\""),
        's.unit as stockUnit',
        'm.movement_type as movementType',
        conn.raw("COALESCE(m.waste_category, '') as \"wasteCategory\""),
        'm.quantity_delta as quantityDelta',
        'm.reason',
        'm.created_at as createdAt',
      )
      .where('m.restaurant_id', rid)
      .orderBy('m.created_at', 'desc')
      .limit(40);

    const controlledRaw = stocks.filter(
      (s) => s.stockKind === 'COMPONENT' && !s.manualTracking,
    );
    const prepRaw = stocks.filter(
      (s) => s.stockKind === 'COMPONENT' && s.manualTracking,
    );
    const commercialProducts = stocks.filter((s) => s.stockKind === 'PRODUCT');

    const sumValue = (list: typeof stocks) =>
      Math.round(
        list.reduce(
          (acc, s) =>
            acc +
            Math.max(0, Number(s.quantity || 0)) * Math.max(0, Number(s.unitCostXof || 0)),
          0,
        ),
      );
    const controlledValueXof = sumValue(controlledRaw);
    const preparationValueXof = sumValue(prepRaw);
    const rawMaterialsTotalValueXof = controlledValueXof + preparationValueXof;
    const commercialProductsTotalValueXof = sumValue(commercialProducts);

    const valuation = {
      rawMaterials: {
        controlledCount: controlledRaw.length,
        controlledValueXof,
        preparationCount: prepRaw.length,
        preparationValueXof,
        totalCount: controlledRaw.length + prepRaw.length,
        totalValueXof: rawMaterialsTotalValueXof,
      },
      commercialProducts: {
        totalCount: commercialProducts.length,
        totalValueXof: commercialProductsTotalValueXof,
      },
      globalTotalValueXof: rawMaterialsTotalValueXof + commercialProductsTotalValueXof,
    };

    return { stocks, movements, valuation };
  }

  async createStockItem(
    params: {
      rid: string;
      name: string;
      unit: string;
      stockSection: 'KITCHEN' | 'BEVERAGE';
      stockKind?: 'COMPONENT' | 'PRODUCT';
      manualTracking?: boolean;
      initialPurchase?: boolean;
      priceXof?: number;
      categoryId?: string;
      quantity: number;
      minThreshold: number;
      unitCostXof: number;
      supplierName: string;
      userId?: string | null;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const id = generateId('stk');
    const now = new Date().toISOString();
    const cleanQty = roundStockQty(params.quantity);
    const resolvedKind: 'COMPONENT' | 'PRODUCT' =
      params.stockKind === 'COMPONENT'
        ? 'COMPONENT'
        : params.stockSection === 'BEVERAGE' || params.stockKind === 'PRODUCT'
          ? 'PRODUCT'
          : 'COMPONENT';

    await conn('stocks').insert({
      id,
      restaurant_id: params.rid,
      name: params.name,
      unit: params.unit,
      stock_section: params.stockSection,
      stock_kind: resolvedKind,
      quantity: cleanQty,
      min_threshold: params.minThreshold,
      unit_cost_xof: params.unitCostXof,
      supplier_name: params.supplierName,
      manual_tracking: params.manualTracking ? 1 : 0,
      updated_at: now,
    });
    if (cleanQty > 0) {
      await conn('stock_movements').insert({
        id: generateId('smv'),
        restaurant_id: params.rid,
        stock_id: id,
        movement_type: 'INITIAL',
        quantity_delta: cleanQty,
        reason: 'Stock initial',
        waste_category: '',
        created_by_user_id: params.userId ?? null,
        created_at: now,
      });
    }

    if (params.initialPurchase && cleanQty > 0 && params.unitCostXof > 0) {
      const amountXof = Math.round(cleanQty * params.unitCostXof);
      if (amountXof > 0) {
        await conn('expenses').insert({
          id: generateId('exp'),
          restaurant_id: params.rid,
          category: 'APPROVISIONNEMENT',
          description: `Achat initial · ${params.name} (${cleanQty} ${params.unit})`,
          amount_xof: amountXof,
          expense_date: now,
          created_at: now,
        });
      }
    }

    if (resolvedKind === 'PRODUCT') {
      const station = params.stockSection === 'BEVERAGE' ? 'BAR' : 'KITCHEN';
      const existingUnlinked = (await conn('menu_items as mi')
        .join('menu_categories as mc', function () {
          this.on('mc.id', '=', 'mi.category_id').andOn(
            'mc.restaurant_id',
            '=',
            'mi.restaurant_id',
          );
        })
        .select('mi.id', 'mi.price_xof')
        .where('mi.restaurant_id', params.rid)
        .whereNull('mi.stock_id')
        .where('mc.station', station)
        .whereRaw('lower(trim(mi.name)) = lower(trim(?))', [params.name])
        .first()) as { id: string; price_xof: number } | undefined;

      if (existingUnlinked) {
        const finalPrice =
          params.priceXof !== undefined
            ? params.priceXof
            : Number(existingUnlinked.price_xof || 0);
        await conn('menu_items')
          .where({ id: existingUnlinked.id, restaurant_id: params.rid })
          .update({
            stock_id: id,
            stock_tracking_enabled: 1,
            stock_quantity: cleanQty,
            stock_min_quantity: params.minThreshold,
            cost_price_xof: params.unitCostXof,
            ...(params.priceXof !== undefined ? { price_xof: params.priceXof } : {}),
            ...(finalPrice > 0 ? { available: cleanQty > 0 ? 1 : 0 } : {}),
          });
      } else {
        let targetCatId: string | null = null;
        if (params.categoryId) {
          const explicit = (await conn('menu_categories')
            .select('id')
            .where({ id: params.categoryId, restaurant_id: params.rid })
            .first()) as { id: string } | undefined;
          targetCatId = explicit?.id ?? null;
        }
        if (!targetCatId) {
          const preferred = (await conn('menu_categories')
            .select('id')
            .where({ restaurant_id: params.rid, station, active: 1 })
            .orderBy('sort_order', 'asc')
            .first()) as { id: string } | undefined;
          targetCatId = preferred?.id ?? null;
        }
        if (!targetCatId) {
          const fallback = (await conn('menu_categories')
            .select('id')
            .where({ restaurant_id: params.rid, active: 1 })
            .orderBy('sort_order', 'asc')
            .first()) as { id: string } | undefined;
          targetCatId = fallback?.id ?? null;
        }

        if (targetCatId) {
          const sellingPrice = Math.max(0, Math.round(Number(params.priceXof ?? 0)));
          await conn('menu_items').insert({
            id: generateId('itm'),
            restaurant_id: params.rid,
            category_id: targetCatId,
            name: params.name,
            description:
              sellingPrice > 0
                ? ''
                : 'Importé automatiquement du stock. Renseigner le prix de vente avant activation.',
            price_xof: sellingPrice,
            cost_price_xof: params.unitCostXof,
            image_url: null,
            available: sellingPrice > 0 && cleanQty > 0 ? 1 : 0,
            sort_order: 999,
            options_json: '[]',
            option_groups_json: '[]',
            stock_tracking_enabled: 1,
            stock_quantity: cleanQty,
            stock_min_quantity: params.minThreshold,
            stock_id: id,
            created_at: now,
          });
        }
      }
    }

    return id;
  }

  async getRestaurantStockOutPolicy(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<StockOutPolicy> {
    const conn = this.kx(trx);
    const row = (await conn('restaurants')
      .select(
        conn.raw("COALESCE(stock_out_policy, 'ALLOW_NEGATIVE') as stock_out_policy"),
      )
      .where('id', rid)
      .first()) as { stock_out_policy?: string } | undefined;
    return row?.stock_out_policy === 'BLOCK_ON_INSUFFICIENT'
      ? 'BLOCK_ON_INSUFFICIENT'
      : 'ALLOW_NEGATIVE';
  }

  async findStocksForUpdate(
    stockIds: string[],
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const sorted = Array.from(new Set(stockIds.filter(Boolean))).sort();
    const map = new Map<
      string,
      {
        id: string;
        quantity: number;
        name: string;
        unit: string;
        stock_section: string;
        stock_kind: string;
        manual_tracking: number;
        min_threshold: number;
        unit_cost_xof: number;
        supplier_name: string;
      }
    >();
    if (sorted.length === 0) return map;

    const conn = this.kx(trx);
    const qb = conn('stocks')
      .select(
        'id',
        'quantity',
        'name',
        'unit',
        conn.raw("COALESCE(stock_section, 'KITCHEN') as stock_section"),
        conn.raw("COALESCE(stock_kind, 'COMPONENT') as stock_kind"),
        conn.raw('COALESCE(manual_tracking, 0) as manual_tracking'),
        'min_threshold',
        'unit_cost_xof',
        'supplier_name',
      )
      .where('restaurant_id', rid)
      .whereIn('id', sorted)
      .orderBy('id', 'asc');
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const rows = (await qb) as Array<{
      id: string;
      quantity: number;
      name: string;
      unit: string;
      stock_section: string;
      stock_kind: string;
      manual_tracking: number;
      min_threshold: number;
      unit_cost_xof: number;
      supplier_name: string;
    }>;
    for (const r of rows) {
      map.set(r.id, {
        ...r,
        manual_tracking: Number(r.manual_tracking || 0),
      });
    }
    return map;
  }

  async findStockById(
    stockId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('stocks')
      .select(
        'id',
        'quantity',
        'name',
        'unit',
        conn.raw("COALESCE(stock_section, 'KITCHEN') as stock_section"),
        conn.raw("COALESCE(stock_kind, 'COMPONENT') as stock_kind"),
        conn.raw('COALESCE(manual_tracking, 0) as manual_tracking'),
        'min_threshold',
        'unit_cost_xof',
        'supplier_name',
      )
      .where({ id: stockId, restaurant_id: rid });
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const row = (await qb.first()) as
      | {
          id: string;
          quantity: number;
          name: string;
          unit: string;
          stock_section: string;
          stock_kind: string;
          manual_tracking: number;
          min_threshold: number;
          unit_cost_xof: number;
          supplier_name: string;
        }
      | undefined;
    if (!row) return undefined;
    return {
      ...row,
      manual_tracking: Number(row.manual_tracking || 0),
    };
  }

  async updateStockItem(
    stockId: string,
    rid: string,
    updates: {
      name?: string;
      unit?: string;
      stockSection?: 'KITCHEN' | 'BEVERAGE';
      manualTracking?: boolean;
      minThreshold?: number;
      unitCostXof?: number;
      supplierName?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const patch: Record<string, unknown> = {};
    if (updates.name !== undefined) patch.name = updates.name;
    if (updates.unit !== undefined) patch.unit = updates.unit;
    if (updates.stockSection !== undefined) patch.stock_section = updates.stockSection;
    if (typeof updates.manualTracking === 'boolean') {
      patch.manual_tracking = updates.manualTracking ? 1 : 0;
    }
    if (updates.minThreshold !== undefined) patch.min_threshold = updates.minThreshold;
    if (updates.unitCostXof !== undefined) patch.unit_cost_xof = updates.unitCostXof;
    if (updates.supplierName !== undefined) patch.supplier_name = updates.supplierName;
    if (Object.keys(patch).length > 0) {
      patch.updated_at = new Date().toISOString();
      await conn('stocks')
        .where({ id: stockId, restaurant_id: rid })
        .update(patch);

      const menuPatch: Record<string, unknown> = {};
      if (updates.name !== undefined) menuPatch.name = updates.name;
      if (updates.minThreshold !== undefined) {
        menuPatch.stock_min_quantity = updates.minThreshold;
      }
      if (updates.unitCostXof !== undefined) {
        menuPatch.cost_price_xof = updates.unitCostXof;
      }
      if (Object.keys(menuPatch).length > 0) {
        await conn('menu_items')
          .where({ stock_id: stockId, restaurant_id: rid })
          .update(menuPatch);
      }
    }
  }

  async countRecipeReferencesForStock(
    stockId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const row = await this.kx(trx)('menu_item_recipes')
      .where({ stock_id: stockId, restaurant_id: rid })
      .count<{ c: number | string }>('* as c')
      .first();
    return Number(row?.c || 0);
  }

  async countStockDependencies(
    stockId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<{ recipes: number; menuItems: number; purchaseOrders: number }> {
    const conn = this.kx(trx);
    const [recipeRow, menuRow, poRow] = await Promise.all([
      conn('menu_item_recipes')
        .where({ stock_id: stockId, restaurant_id: rid })
        .count<{ c: number | string }>('* as c')
        .first(),
      conn('menu_items')
        .where({ stock_id: stockId, restaurant_id: rid })
        .count<{ c: number | string }>('* as c')
        .first(),
      conn('purchase_order_items as poi')
        .join('purchase_orders as po', 'po.id', 'poi.purchase_order_id')
        .where({ 'poi.stock_id': stockId, 'po.restaurant_id': rid })
        .whereIn('po.status', ['DRAFT', 'ORDERED'])
        .count<{ c: number | string }>('* as c')
        .first(),
    ]);
    return {
      recipes: Number(recipeRow?.c || 0),
      menuItems: Number(menuRow?.c || 0),
      purchaseOrders: Number(poRow?.c || 0),
    };
  }

  async deleteStockItem(
    stockId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('stocks')
      .where({ id: stockId, restaurant_id: rid })
      .del();
  }

  async findCriticalStocks(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    return (await conn('stocks')
      .select(
        'id',
        'name',
        'unit',
        conn.raw("COALESCE(stock_section, 'KITCHEN') as \"stockSection\""),
        'quantity',
        'min_threshold as minThreshold',
        'unit_cost_xof as unitCostXof',
        'supplier_name as supplierName',
      )
      .where('restaurant_id', rid)
      .whereRaw('quantity <= min_threshold')
      .orderBy('stockSection', 'asc')
      .orderBy('name', 'asc')) as Array<{
      id: string;
      name: string;
      unit: string;
      stockSection: 'KITCHEN' | 'BEVERAGE';
      quantity: number;
      minThreshold: number;
      unitCostXof: number;
      supplierName: string;
    }>;
  }

  async findPurchaseOrders(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    const orders = (await conn('purchase_orders')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'po_number as poNumber',
        'supplier_id as supplierId',
        'supplier_name as supplierName',
        'status',
        'total_cost_xof as totalCostXof',
        conn.raw('COALESCE(paid_amount_xof, 0) as "paidAmountXof"'),
        conn.raw("COALESCE(payment_status, 'UNPAID') as \"paymentStatus\""),
        'due_date as dueDate',
        'notes',
        'expected_date as expectedDate',
        'received_at as receivedAt',
        'created_at as createdAt',
        'updated_at as updatedAt',
      )
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')) as Array<Record<string, unknown>>;

    if (orders.length === 0) return [];

    const poIds = orders.map((po) => String(po.id));
    const allItems = (await conn('purchase_order_items')
      .select(
        'id',
        'purchase_order_id as purchaseOrderId',
        'stock_id as stockId',
        'stock_name as stockName',
        'unit',
        'quantity',
        'unit_cost_xof as unitCostXof',
        'line_total_xof as lineTotalXof',
      )
      .whereIn('purchase_order_id', poIds)) as Array<Record<string, unknown>>;

    const itemsByPo = new Map<string, Array<Record<string, unknown>>>();
    for (const item of allItems) {
      const pid = String(item.purchaseOrderId);
      const list = itemsByPo.get(pid) || [];
      list.push(item);
      itemsByPo.set(pid, list);
    }

    return orders.map((po) => ({
      ...po,
      items: itemsByPo.get(String(po.id)) || [],
    }));
  }

  async countPurchaseOrders(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const row = (await this.kx(trx)('purchase_orders')
      .where('restaurant_id', rid)
      .count<{ c: number | string }>('* as c')
      .first());
    return Number(row?.c || 0);
  }

  async insertPurchaseOrder(
    params: {
      id: string;
      rid: string;
      poNumber: string;
      supplierId?: string | null;
      supplierName: string;
      status: string;
      totalCostXof: number;
      dueDate?: string | null;
      notes: string;
      expectedDate: string | null;
      userId: string;
      now: string;
      items: Array<{
        id: string;
        stockId: string;
        stockName: string;
        unit: string;
        quantity: number;
        unitCostXof: number;
        lineTotalXof: number;
      }>;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    await conn('purchase_orders').insert({
      id: params.id,
      restaurant_id: params.rid,
      po_number: params.poNumber,
      supplier_id: params.supplierId ?? null,
      supplier_name: params.supplierName,
      status: params.status,
      total_cost_xof: params.totalCostXof,
      paid_amount_xof: 0,
      payment_status: 'UNPAID',
      due_date: params.dueDate ?? null,
      notes: params.notes,
      expected_date: params.expectedDate,
      created_by_user_id: params.userId,
      created_at: params.now,
      updated_at: params.now,
    });

    if (params.items.length > 0) {
      await conn('purchase_order_items').insert(
        params.items.map((item) => ({
          id: item.id,
          purchase_order_id: params.id,
          stock_id: item.stockId,
          stock_name: item.stockName,
          unit: item.unit,
          quantity: item.quantity,
          unit_cost_xof: item.unitCostXof,
          line_total_xof: item.lineTotalXof,
        })),
      );
    }
  }

  async findPurchaseOrderById(
    poId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('purchase_orders')
      .select('id', 'po_number', 'supplier_id', 'supplier_name', 'status', 'total_cost_xof')
      .where({ id: poId, restaurant_id: rid });
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const po = (await qb.first()) as
      | {
          id: string;
          po_number: string;
          supplier_id: string | null;
          supplier_name: string;
          status: string;
          total_cost_xof: number;
        }
      | undefined;
    if (!po) return undefined;
    const items = (await conn('purchase_order_items')
      .select(
        'id',
        'stock_id',
        'stock_name',
        'unit',
        'quantity',
        'unit_cost_xof',
        'line_total_xof',
      )
      .where('purchase_order_id', poId)
      .orderBy('stock_id', 'asc')) as Array<{
      id: string;
      stock_id: string;
      stock_name: string;
      unit: string;
      quantity: number;
      unit_cost_xof: number;
      line_total_xof: number;
    }>;
    return { po, items };
  }

  async updatePurchaseOrderStatus(
    poId: string,
    rid: string,
    status: string,
    receivedAt?: string | null,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    const updatedCount = await conn('purchase_orders')
      .where({ id: poId, restaurant_id: rid })
      .whereNotIn('status', ['RECEIVED', 'CANCELLED'])
      .update({
        status,
        received_at: conn.raw('COALESCE(?, received_at)', [receivedAt ?? null]),
        updated_at: now,
      });
    return updatedCount;
  }

  async applyStockMovement(
    params: {
      rid: string;
      stockId: string;
      nextQty: number;
      movementType: string;
      delta: number;
      reason: string;
      userId: string;
      unitCostXof?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    if (params.unitCostXof !== undefined && params.unitCostXof > 0) {
      await conn('stocks')
        .where({ id: params.stockId, restaurant_id: params.rid })
        .update({
          quantity: params.nextQty,
          unit_cost_xof: params.unitCostXof,
          updated_at: now,
        });
    } else {
      await conn('stocks')
        .where({ id: params.stockId, restaurant_id: params.rid })
        .update({ quantity: params.nextQty, updated_at: now });
    }
    await conn('stock_movements').insert({
      id: generateId('smv'),
      restaurant_id: params.rid,
      stock_id: params.stockId,
      movement_type: params.movementType,
      quantity_delta: params.delta,
      reason: params.reason,
      waste_category: '',
      created_by_user_id: params.userId,
      created_at: now,
    });

    const linkedItems = (await conn('menu_items')
      .select('id', 'price_xof')
      .where({ stock_id: params.stockId, restaurant_id: params.rid })) as Array<{
      id: string;
      price_xof: number;
    }>;
    for (const mi of linkedItems) {
      await conn('menu_items')
        .where({ id: mi.id, restaurant_id: params.rid })
        .update({
          stock_quantity: params.nextQty,
          ...(params.unitCostXof !== undefined && params.unitCostXof > 0
            ? { cost_price_xof: params.unitCostXof }
            : {}),
          ...(Number(mi.price_xof || 0) > 0
            ? { available: params.nextQty > 0 ? 1 : 0 }
            : {}),
        });
    }
  }

  async createPurchaseOrderExpenseIfMissing(
    params: {
      rid: string;
      purchaseOrderId: string;
      poNumber: string;
      supplierId?: string | null;
      supplierName: string;
      amountXof: number;
      expenseDate: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const existing = await conn('expenses')
      .select('id')
      .where({
        restaurant_id: params.rid,
        purchase_order_id: params.purchaseOrderId,
      })
      .first();
    if (existing) {
      return;
    }
    try {
      await conn('expenses').insert({
        id: generateId('exp'),
        restaurant_id: params.rid,
        category: 'APPROVISIONNEMENT',
        description: `Réception bon ${params.poNumber} (${params.supplierName})`,
        amount_xof: params.amountXof,
        expense_date: params.expenseDate,
        purchase_order_id: params.purchaseOrderId,
        supplier_id: params.supplierId ?? null,
        payment_method: 'SUPPLIER_CREDIT',
        charge_type: 'VARIABLE',
        status: 'PENDING',
        reference: params.poNumber,
        created_at: new Date().toISOString(),
      });
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      if (code === '23505' || code === 'SQLITE_CONSTRAINT' || code === 'SQLITE_CONSTRAINT_UNIQUE') {
        return;
      }
      throw err;
    }
  }

  async findRestaurantNameById(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<string> {
    const row = (await this.kx(trx)('restaurants')
      .select('name')
      .where('id', rid)
      .first()) as { name: string } | undefined;
    return row?.name || 'Établissement Resto’MAX';
  }

  async findStockAlertSettings(rid: string, trx?: Knex | Knex.Transaction) {
    const row = (await this.kx(trx)('stock_alert_settings')
      .select(
        'restaurant_id as restaurantId',
        'in_app_enabled as inAppEnabled',
        'email_enabled as emailEnabled',
        'recipient_emails as recipientEmails',
        'smtp_host as smtpHost',
        'smtp_port as smtpPort',
        'smtp_secure as smtpSecure',
        'smtp_user as smtpUser',
        'smtp_pass as smtpPass',
        'smtp_from as smtpFrom',
        'updated_at as updatedAt',
      )
      .where('restaurant_id', rid)
      .first()) as
      | {
          restaurantId: string;
          inAppEnabled: number;
          emailEnabled: number;
          recipientEmails: string;
          smtpHost: string;
          smtpPort: number;
          smtpSecure: number;
          smtpUser: string;
          smtpPass: string;
          smtpFrom: string;
          updatedAt: string;
        }
      | undefined;

    if (!row) {
      return {
        restaurantId: rid,
        inAppEnabled: true,
        emailEnabled: true,
        recipientEmails: '',
        smtpHost: '',
        smtpPort: 587,
        smtpSecure: false,
        smtpUser: '',
        smtpPass: '',
        smtpFrom: '',
        updatedAt: new Date().toISOString(),
      };
    }

    return {
      restaurantId: row.restaurantId,
      inAppEnabled: Boolean(row.inAppEnabled),
      emailEnabled: Boolean(row.emailEnabled),
      recipientEmails: row.recipientEmails,
      smtpHost: row.smtpHost || '',
      smtpPort: Number(row.smtpPort || 587),
      smtpSecure: Boolean(row.smtpSecure),
      smtpUser: row.smtpUser || '',
      smtpPass: decryptSecret(row.smtpPass || ''),
      smtpFrom: row.smtpFrom || '',
      updatedAt: row.updatedAt,
    };
  }

  async upsertStockAlertSettings(
    params: {
      rid: string;
      inAppEnabled: boolean;
      emailEnabled: boolean;
      recipientEmails: string;
      smtpHost: string;
      smtpPort: number;
      smtpSecure: boolean;
      smtpUser: string;
      smtpPass?: string;
      smtpFrom: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const now = new Date().toISOString();
    const current = await this.findStockAlertSettings(params.rid, trx);
    const rawNextPass =
      params.smtpPass && params.smtpPass.trim().length > 0
        ? params.smtpPass
        : current.smtpPass;
    const nextPass = rawNextPass ? encryptSecret(rawNextPass) : '';

    await this.kx(trx)('stock_alert_settings')
      .insert({
        restaurant_id: params.rid,
        in_app_enabled: params.inAppEnabled ? 1 : 0,
        email_enabled: params.emailEnabled ? 1 : 0,
        recipient_emails: params.recipientEmails,
        smtp_host: params.smtpHost,
        smtp_port: params.smtpPort,
        smtp_secure: params.smtpSecure ? 1 : 0,
        smtp_user: params.smtpUser,
        smtp_pass: nextPass,
        smtp_from: params.smtpFrom,
        updated_at: now,
      })
      .onConflict('restaurant_id')
      .merge({
        in_app_enabled: params.inAppEnabled ? 1 : 0,
        email_enabled: params.emailEnabled ? 1 : 0,
        recipient_emails: params.recipientEmails,
        smtp_host: params.smtpHost,
        smtp_port: params.smtpPort,
        smtp_secure: params.smtpSecure ? 1 : 0,
        smtp_user: params.smtpUser,
        smtp_pass: nextPass,
        smtp_from: params.smtpFrom,
        updated_at: now,
      });

    return this.findStockAlertSettings(params.rid, trx);
  }

  async findManagerEmailsForRestaurant(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<string[]> {
    const rows = (await this.kx(trx)('restaurant_members as rm')
      .join('users as u', 'u.id', 'rm.user_id')
      .distinct('u.email')
      .where({
        'rm.restaurant_id': rid,
        'rm.status': 'ACTIVE',
        'u.status': 'ACTIVE',
      })
      .whereNotNull('u.email')
      .where('u.email', '!=', '')
      .whereIn('rm.role', ['OWNER', 'MANAGER'])) as Array<{ email: string }>;
    return rows.map((r) => r.email);
  }

  async createNotification(
    params: {
      rid: string;
      type: string;
      title: string;
      message: string;
      stockId: string | null;
      targetUserId?: string | null;
      orderId?: string | null;
      tableId?: string | null;
      emailDispatched: boolean;
      emailRecipients: string;
      emailStatus: 'SENT' | 'QUEUED_NO_SMTP' | 'SKIPPED' | 'FAILED';
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const id = generateId('ntf');
    const now = new Date().toISOString();
    await this.kx(trx)('notifications').insert({
      id,
      restaurant_id: params.rid,
      type: params.type,
      title: params.title,
      message: params.message,
      stock_id: params.stockId,
      target_user_id: params.targetUserId ?? null,
      order_id: params.orderId ?? null,
      table_id: params.tableId ?? null,
      email_dispatched: params.emailDispatched ? 1 : 0,
      email_recipients: params.emailRecipients,
      email_status: params.emailStatus,
      is_read: 0,
      created_at: now,
    });
    return {
      id,
      restaurantId: params.rid,
      type: params.type,
      title: params.title,
      message: params.message,
      stockId: params.stockId,
      targetUserId: params.targetUserId ?? null,
      orderId: params.orderId ?? null,
      tableId: params.tableId ?? null,
      emailDispatched: params.emailDispatched,
      emailRecipients: params.emailRecipients,
      emailStatus: params.emailStatus,
      isRead: false,
      createdAt: now,
    };
  }

  async updateNotificationEmailStatus(
    notificationId: string,
    emailDispatched: boolean,
    emailStatus: 'SENT' | 'QUEUED_NO_SMTP' | 'SKIPPED' | 'FAILED',
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('notifications')
      .where('id', notificationId)
      .update({
        email_dispatched: emailDispatched ? 1 : 0,
        email_status: emailStatus,
      });
  }

  async findNotificationOrderDetailsMap(
    rid: string,
    orderIds: string[],
    trx?: Knex | Knex.Transaction,
  ): Promise<Map<string, NotificationOrderDetails>> {
    const uniqueIds = Array.from(
      new Set(orderIds.map((id) => id.trim()).filter(Boolean)),
    );
    const result = new Map<string, NotificationOrderDetails>();
    if (uniqueIds.length === 0) return result;

    const conn = this.kx(trx);
    const orderRows = (await conn('orders as o')
      .leftJoin('dining_tables as dt', function () {
        this.on('dt.id', '=', 'o.table_id').andOn(
          'dt.restaurant_id',
          '=',
          'o.restaurant_id',
        );
      })
      .select(
        'o.id',
        'o.order_number',
        'o.order_type',
        'o.status',
        'o.table_id',
        'o.customer_name',
        'o.total_xof',
        'o.notes',
        'dt.label as table_label',
        'dt.zone as table_zone',
        'dt.assigned_waiter_name as waiter_name',
      )
      .where('o.restaurant_id', rid)
      .whereIn('o.id', uniqueIds)) as Array<{
      id: string;
      order_number: string;
      order_type: string;
      status: string;
      table_id: string | null;
      customer_name: string;
      total_xof: number;
      notes: string;
      table_label: string | null;
      table_zone: string | null;
      waiter_name: string | null;
    }>;

    if (orderRows.length === 0) return result;

    const itemRows = (await conn('order_items')
      .select(
        'order_id',
        'name',
        'quantity',
        'unit_price_xof',
        'line_total_xof',
        'options_summary',
        'notes',
        'station',
      )
      .whereIn('order_id', uniqueIds)
      .orderBy('id', 'asc')) as Array<{
      order_id: string;
      name: string;
      quantity: number;
      unit_price_xof: number;
      line_total_xof: number;
      options_summary: string;
      notes: string;
      station: string;
    }>;

    const itemsByOrder = new Map<string, NotificationOrderDetailsItem[]>();
    for (const item of itemRows) {
      const list = itemsByOrder.get(item.order_id) ?? [];
      list.push({
        name: String(item.name),
        quantity: Number(item.quantity),
        unitPriceXof: Number(item.unit_price_xof),
        lineTotalXof: Number(item.line_total_xof),
        optionsSummary: String(item.options_summary || ''),
        notes: String(item.notes || ''),
        station: String(item.station || ''),
      });
      itemsByOrder.set(item.order_id, list);
    }

    for (const row of orderRows) {
      result.set(row.id, {
        orderId: row.id,
        orderNumber: row.order_number,
        orderType: row.order_type,
        status: row.status,
        tableId: row.table_id ?? null,
        tableLabel: row.table_label ?? null,
        tableZone: row.table_zone ?? null,
        waiterName: row.waiter_name || null,
        customerName: row.customer_name || 'Client',
        totalXof: Number(row.total_xof || 0),
        notes: String(row.notes || ''),
        items: itemsByOrder.get(row.id) ?? [],
      });
    }

    return result;
  }

  async findNotificationsForRestaurant(
    rid: string,
    limit = 40,
    viewer?: { userId: string; role: string },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const restrictToTarget =
      viewer && !['OWNER', 'MANAGER', 'SUPER_ADMIN'].includes(viewer.role);

    const qb = conn('notifications')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'type',
        'title',
        'message',
        'stock_id as stockId',
        'target_user_id as targetUserId',
        'order_id as orderId',
        'table_id as tableId',
        'email_dispatched as emailDispatched',
        'email_recipients as emailRecipients',
        'email_status as emailStatus',
        'is_read as isRead',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid);

    if (restrictToTarget) {
      qb.andWhere((sub) => {
        sub.whereNull('target_user_id').orWhere('target_user_id', viewer!.userId);
      });
    }

    const rows = (await qb
      .orderBy('created_at', 'desc')
      .limit(limit)) as Array<Record<string, unknown>>;

    const orderIds = rows
      .map((r) => (r.orderId ? String(r.orderId) : ''))
      .filter(Boolean);
    const detailsMap = await this.findNotificationOrderDetailsMap(rid, orderIds, trx);

    return rows.map((r) => {
      const orderId = r.orderId ? String(r.orderId) : null;
      return {
        id: String(r.id),
        restaurantId: String(r.restaurantId),
        type: String(r.type),
        title: String(r.title),
        message: String(r.message),
        stockId: r.stockId ? String(r.stockId) : null,
        targetUserId: r.targetUserId ? String(r.targetUserId) : null,
        orderId,
        tableId: r.tableId ? String(r.tableId) : null,
        orderDetails: orderId ? (detailsMap.get(orderId) ?? null) : null,
        emailDispatched: Boolean(r.emailDispatched),
        emailRecipients: String(r.emailRecipients || ''),
        emailStatus: String(r.emailStatus || 'SKIPPED') as
          | 'SENT'
          | 'QUEUED_NO_SMTP'
          | 'SKIPPED'
          | 'FAILED',
        isRead: Boolean(r.isRead),
        createdAt: String(r.createdAt),
      };
    });
  }

  async markNotificationsRead(
    rid: string,
    notificationId?: string,
    viewer?: { userId: string; role: string; allowStockAlertDismiss?: boolean },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const restrictToTarget =
      viewer && !['OWNER', 'MANAGER', 'SUPER_ADMIN'].includes(viewer.role);

    const qb = conn('notifications').where('restaurant_id', rid);
    if (notificationId) {
      qb.andWhere('id', notificationId);
    }
    if (viewer?.allowStockAlertDismiss === false) {
      qb.andWhereNot('type', 'STOCK_CRITICAL');
    }
    if (restrictToTarget) {
      qb.andWhere((sub) => {
        sub.whereNull('target_user_id').orWhere('target_user_id', viewer!.userId);
      });
    }
    await qb.update({ is_read: 1 });
  }

  async findRecentStockAlerts(
    rid: string,
    limit = 15,
    trx?: Knex | Knex.Transaction,
  ) {
    const rows = (await this.kx(trx)('notifications')
      .select(
        'id',
        'restaurant_id as restaurantId',
        'type',
        'title',
        'message',
        'stock_id as stockId',
        'email_dispatched as emailDispatched',
        'email_recipients as emailRecipients',
        'email_status as emailStatus',
        'is_read as isRead',
        'created_at as createdAt',
      )
      .where({ restaurant_id: rid, type: 'STOCK_CRITICAL' })
      .orderBy('created_at', 'desc')
      .limit(limit)) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      restaurantId: String(r.restaurantId),
      type: String(r.type),
      title: String(r.title),
      message: String(r.message),
      stockId: r.stockId ? String(r.stockId) : null,
      emailDispatched: Boolean(r.emailDispatched),
      emailRecipients: String(r.emailRecipients || ''),
      emailStatus: String(r.emailStatus || 'SKIPPED') as
        | 'SENT'
        | 'QUEUED_NO_SMTP'
        | 'SKIPPED'
        | 'FAILED',
      isRead: Boolean(r.isRead),
      createdAt: String(r.createdAt),
    }));
  }
}
