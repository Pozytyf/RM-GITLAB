import type { Knex } from 'knex';
import { generateId } from '../../db.ts';
import { getDbClientType } from '../../knex.ts';
import { AppError } from '../../services/errors.ts';
import {
  areStockUnitsCompatible,
  convertStockUnit,
  roundStockQty,
} from '../../../shared/stockUnits.ts';
import { BaseRepository } from '../BaseRepository.ts';
import type { SuppliersAlertsRepository } from './suppliersAlertsRepository.ts';

export class MenuStocksRepository extends BaseRepository {
  constructor(private readonly suppliersAlerts: SuppliersAlertsRepository) {
    super({ tableName: 'menu_items', tenantColumn: 'restaurant_id' });
  }

  async findMenuCategories(rid: string, trx?: Knex | Knex.Transaction) {
    return (await this.kx(trx)('menu_categories')
      .select('id', 'restaurant_id as restaurantId', 'name', 'station', 'sort_order as sortOrder', 'active')
      .where('restaurant_id', rid)
      .orderBy('sort_order', 'asc')) as Array<Record<string, unknown>>;
  }

  async findMenuItems(rid: string, trx?: Knex | Knex.Transaction) {
    const conn = this.kx(trx);
    return (await conn('menu_items as m')
      .join('menu_categories as c', 'c.id', 'm.category_id')
      .select(
        'm.id',
        'm.restaurant_id as restaurantId',
        'm.category_id as categoryId',
        'c.name as categoryName',
        'c.station',
        'm.name',
        'm.description',
        'm.price_xof as priceXof',
        'm.cost_price_xof as costPriceXof',
        'm.image_url as imageUrl',
        'm.available',
        'm.sort_order as sortOrder',
        conn.raw('COALESCE(m.stock_tracking_enabled, 0) as "stockTrackingEnabled"'),
        'm.stock_quantity as stockQuantity',
        conn.raw('COALESCE(m.stock_min_quantity, 0) as "stockMinQuantity"'),
        'm.stock_id as stockId',
        'm.options_json',
        conn.raw("COALESCE(m.option_groups_json, '[]') as option_groups_json"),
        conn.raw("COALESCE(m.portions_json, '[]') as portions_json"),
      )
      .where('m.restaurant_id', rid)
      .whereNull('m.deleted_at')
      .orderBy('m.sort_order', 'asc')
      .orderBy('m.name', 'asc')) as Array<Record<string, unknown>>;
  }

  async countCategories(rid: string, trx?: Knex | Knex.Transaction): Promise<number> {
    const row = (await this.kx(trx)('menu_categories')
      .where('restaurant_id', rid)
      .count<{ c: number | string }>('* as c')
      .first());
    return Number(row?.c || 0);
  }

  async createCategory(
    rid: string,
    name: string,
    station: string,
    sortOrder: number,
    trx?: Knex | Knex.Transaction,
  ) {
    const id = generateId('cat');
    await this.kx(trx)('menu_categories').insert({
      id,
      restaurant_id: rid,
      name,
      station,
      sort_order: sortOrder,
      active: 1,
    });
    return id;
  }

  async findCategory(
    categoryId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    return (await this.kx(trx)('menu_categories')
      .select('id', 'name', 'station', 'sort_order as sortOrder', 'active')
      .where({ id: categoryId, restaurant_id: rid })
      .first()) as
      | { id: string; name: string; station: string; sortOrder: number; active: number }
      | undefined;
  }

  async updateCategory(
    categoryId: string,
    rid: string,
    updates: {
      name?: string;
      station?: string;
      sortOrder?: number;
      active?: boolean;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.name !== undefined) patch.name = updates.name;
    if (updates.station !== undefined) patch.station = updates.station;
    if (updates.sortOrder !== undefined) patch.sort_order = updates.sortOrder;
    if (typeof updates.active === 'boolean') patch.active = updates.active ? 1 : 0;
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('menu_categories')
        .where({ id: categoryId, restaurant_id: rid })
        .update(patch);
    }
  }

  async countItemsInCategory(
    categoryId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const row = (await this.kx(trx)('menu_items')
      .where({ category_id: categoryId, restaurant_id: rid })
      .whereNull('deleted_at')
      .count<{ c: number | string }>('* as c')
      .first());
    return Number(row?.c || 0);
  }

  async deleteCategory(
    categoryId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('menu_categories')
      .where({ id: categoryId, restaurant_id: rid })
      .del();
  }

  async createMenuItem(
    params: {
      rid: string;
      categoryId: string;
      name: string;
      description: string;
      priceXof: number;
      costPriceXof: number;
      imageUrl: string | null;
      available: boolean;
      sortOrder: number;
      stockTrackingEnabled?: boolean;
      stockQuantity?: number | null;
      stockMinQuantity?: number;
      stockId?: string | null;
      optionsJson: string;
      optionGroupsJson?: string;
      portionsJson?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const id = generateId('itm');
    await this.kx(trx)('menu_items').insert({
      id,
      restaurant_id: params.rid,
      category_id: params.categoryId,
      name: params.name,
      description: params.description,
      price_xof: params.priceXof,
      cost_price_xof: params.costPriceXof,
      image_url: params.imageUrl,
      available: params.available ? 1 : 0,
      sort_order: params.sortOrder,
      stock_tracking_enabled: params.stockTrackingEnabled ? 1 : 0,
      stock_quantity:
        params.stockTrackingEnabled && params.stockQuantity !== undefined
          ? params.stockQuantity
          : null,
      stock_min_quantity: params.stockTrackingEnabled ? Number(params.stockMinQuantity || 0) : 0,
      stock_id: params.stockId ?? null,
      options_json: params.optionsJson,
      option_groups_json: params.optionGroupsJson || '[]',
      portions_json: params.portionsJson || '[]',
      created_at: new Date().toISOString(),
    });
    return id;
  }

  async findMenuItemById(
    itemId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('menu_items')
      .select(
        'id',
        'name',
        'price_xof',
        'category_id',
        'cost_price_xof',
        'stock_tracking_enabled',
        'stock_quantity',
        'stock_min_quantity',
        'stock_id',
      )
      .where({ id: itemId, restaurant_id: rid })
      .whereNull('deleted_at');
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    return (await qb.first()) as
      | {
          id: string;
          name: string;
          price_xof: number;
          category_id: string;
          cost_price_xof: number;
          stock_tracking_enabled: number;
          stock_quantity: number | null;
          stock_min_quantity: number;
          stock_id: string | null;
        }
      | undefined;
  }

  async countOrderReferencesForMenuItem(
    itemId: string,
    trx?: Knex | Knex.Transaction,
  ): Promise<number> {
    const row = (await this.kx(trx)('order_items')
      .where('menu_item_id', itemId)
      .count<{ c: number | string }>('* as c')
      .first());
    return Number(row?.c || 0);
  }

  async deleteMenuItem(
    itemId: string,
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();
    // Détache uniquement les lignes de fiche technique de ce plat :
    // les ingrédients / stocks contrôlés sous-jacents restent intacts pour d'autres plats.
    await conn('menu_item_recipes')
      .where({ menu_item_id: itemId, restaurant_id: rid })
      .del();

    await conn('menu_items')
      .where({ id: itemId, restaurant_id: rid })
      .update({
        deleted_at: now,
        available: 0,
        stock_id: null,
        stock_tracking_enabled: 0,
      });
  }

  async updateMenuItem(
    itemId: string,
    rid: string,
    updates: {
      categoryId?: string;
      available?: boolean;
      priceXof?: number;
      costPriceXof?: number;
      name?: string;
      description?: string;
      imageUrl?: string | null;
      sortOrder?: number;
      stockTrackingEnabled?: boolean;
      stockQuantity?: number;
      stockMinQuantity?: number;
      stockId?: string | null;
      optionsJson?: string;
      optionGroupsJson?: string;
      portionsJson?: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const patch: Record<string, unknown> = {};
    if (updates.categoryId !== undefined) patch.category_id = updates.categoryId;
    if (typeof updates.available === 'boolean') patch.available = updates.available ? 1 : 0;
    if (updates.priceXof !== undefined) patch.price_xof = updates.priceXof;
    if (updates.costPriceXof !== undefined) patch.cost_price_xof = updates.costPriceXof;
    if (updates.name !== undefined) patch.name = updates.name;
    if (updates.description !== undefined) patch.description = updates.description;
    if (updates.imageUrl !== undefined) patch.image_url = updates.imageUrl;
    if (updates.sortOrder !== undefined) patch.sort_order = updates.sortOrder;
    if (typeof updates.stockTrackingEnabled === 'boolean') {
      patch.stock_tracking_enabled = updates.stockTrackingEnabled ? 1 : 0;
    }
    if (updates.stockQuantity !== undefined) patch.stock_quantity = updates.stockQuantity;
    if (updates.stockMinQuantity !== undefined) {
      patch.stock_min_quantity = updates.stockMinQuantity;
    }
    if (updates.stockId !== undefined) patch.stock_id = updates.stockId;
    if (updates.optionsJson !== undefined) patch.options_json = updates.optionsJson;
    if (updates.optionGroupsJson !== undefined) patch.option_groups_json = updates.optionGroupsJson;
    if (updates.portionsJson !== undefined) patch.portions_json = updates.portionsJson;
    if (Object.keys(patch).length > 0) {
      await this.kx(trx)('menu_items')
        .where({ id: itemId, restaurant_id: rid })
        .update(patch);
    }
  }

  async findMenuItemStockAdjustments(
    rid: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const rows = (await this.kx(trx)('menu_item_stock_adjustments')
      .select(
        'id',
        'menu_item_id as menuItemId',
        'quantity_delta as quantityDelta',
        'reason',
        'created_by_user_id as createdByUserId',
        'created_at as createdAt',
      )
      .where('restaurant_id', rid)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      menuItemId: String(r.menuItemId),
      quantityDelta: Number(r.quantityDelta || 0),
      reason: String(r.reason || ''),
      createdByUserId: r.createdByUserId ? String(r.createdByUserId) : null,
      createdAt: String(r.createdAt),
    }));
  }

  async insertMenuItemStockAdjustment(
    params: {
      rid: string;
      menuItemId: string;
      quantityDelta: number;
      reason: string;
      userId: string | null;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    await this.kx(trx)('menu_item_stock_adjustments').insert({
      id: generateId('msa'),
      restaurant_id: params.rid,
      menu_item_id: params.menuItemId,
      quantity_delta: roundStockQty(params.quantityDelta),
      reason: params.reason,
      created_by_user_id: params.userId,
      created_at: new Date().toISOString(),
    });
  }

  async upsertOrIncrementProductStockForMenuItem(
    params: {
      rid: string;
      name: string;
      station: 'KITCHEN' | 'BAR';
      quantity: number;
      minThreshold: number;
      unitCostXof: number;
      userId: string | null;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<{
    stockId: string;
    linkStockId: string | null;
    quantity: number;
    addedQuantity: number;
    incremented: boolean;
  }> {
    const conn = this.kx(trx);
    const cleanAdded = roundStockQty(Math.max(0, Number(params.quantity || 0)));
    const qb = conn('stocks')
      .select('id', 'quantity', 'min_threshold', 'unit_cost_xof')
      .where('restaurant_id', params.rid)
      .whereNull('deleted_at')
      .andWhere((sub) => {
        sub.whereNull('kitchen_stock_type').orWhere('kitchen_stock_type', '!=', 'RAW_BULK');
      })
      .whereRaw('lower(trim(name)) = lower(trim(?))', [params.name])
      .orderBy('updated_at', 'desc');
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const existing = (await qb.first()) as
      | {
          id: string;
          quantity: number;
          min_threshold: number;
          unit_cost_xof: number;
        }
      | undefined;

    if (!existing) {
      const stockId = await this.createProductStockForMenuItem(params, trx);
      return {
        stockId,
        linkStockId: stockId as string | null,
        quantity: cleanAdded,
        addedQuantity: cleanAdded,
        incremented: false,
      };
    }

    const now = new Date().toISOString();
    const nextQty = roundStockQty(Number(existing.quantity || 0) + cleanAdded);
    const nextThreshold =
      Number(params.minThreshold || 0) > 0
        ? roundStockQty(Number(params.minThreshold))
        : Number(existing.min_threshold || 0);

    await conn('stocks')
      .where({ id: existing.id, restaurant_id: params.rid })
      .update({
        stock_kind: 'PRODUCT',
        quantity: nextQty,
        min_threshold: nextThreshold,
        ...(params.unitCostXof > 0
          ? { unit_cost_xof: Math.round(params.unitCostXof) }
          : {}),
        updated_at: now,
      });

    if (cleanAdded > 0) {
      await conn('stock_movements').insert({
        id: generateId('smv'),
        restaurant_id: params.rid,
        stock_id: existing.id,
        movement_type: 'IN',
        quantity_delta: cleanAdded,
        reason: 'Création article menu (incrément stock)',
        waste_category: '',
        created_by_user_id: params.userId,
        created_at: now,
      });
    }

    const linkedMenuItems = (await conn('menu_items')
      .select('id', 'price_xof')
      .where({ stock_id: existing.id, restaurant_id: params.rid })
      .whereNull('deleted_at')) as Array<{
      id: string;
      price_xof: number;
    }>;
    for (const mi of linkedMenuItems) {
      await conn('menu_items')
        .where({ id: mi.id, restaurant_id: params.rid })
        .update({
          stock_tracking_enabled: 1,
          stock_quantity: nextQty,
          stock_min_quantity: nextThreshold,
          ...(Number(mi.price_xof || 0) > 0 ? { available: nextQty > 0 ? 1 : 0 } : {}),
        });
    }

    return {
      stockId: existing.id,
      linkStockId: linkedMenuItems.length === 0 ? existing.id : null,
      quantity: nextQty,
      addedQuantity: cleanAdded,
      incremented: true,
    };
  }

  async createProductStockForMenuItem(
    params: {
      rid: string;
      name: string;
      station: 'KITCHEN' | 'BAR';
      quantity: number;
      minThreshold: number;
      unitCostXof: number;
      userId: string | null;
    },
    trx?: Knex | Knex.Transaction,
  ): Promise<string> {
    const conn = this.kx(trx);
    const id = generateId('stk');
    const now = new Date().toISOString();
    const cleanQty = roundStockQty(Math.max(0, Number(params.quantity || 0)));
    await conn('stocks').insert({
      id,
      restaurant_id: params.rid,
      name: params.name,
      unit: 'unité',
      stock_section: params.station === 'BAR' ? 'BEVERAGE' : 'KITCHEN',
      stock_kind: 'PRODUCT',
      quantity: cleanQty,
      min_threshold: roundStockQty(Math.max(0, Number(params.minThreshold || 0))),
      unit_cost_xof: Math.max(0, Math.round(Number(params.unitCostXof || 0))),
      supplier_name: '',
      manual_tracking: 0,
      updated_at: now,
    });
    if (cleanQty > 0) {
      await conn('stock_movements').insert({
        id: generateId('smv'),
        restaurant_id: params.rid,
        stock_id: id,
        movement_type: 'INITIAL',
        quantity_delta: cleanQty,
        reason: 'Stock initial catalogue',
        waste_category: '',
        created_by_user_id: params.userId,
        created_at: now,
      });
    }
    return id;
  }

  async syncProductStockMetadata(
    stockId: string,
    rid: string,
    updates: {
      name?: string;
      quantity?: number;
      minThreshold?: number;
      unitCostXof?: number;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const current = await this.suppliersAlerts.findStockById(stockId, rid, trx);
    if (!current) return;

    const patch: Record<string, unknown> = { stock_kind: 'PRODUCT' };
    if (updates.name !== undefined) patch.name = updates.name;
    if (updates.minThreshold !== undefined) patch.min_threshold = updates.minThreshold;
    if (updates.unitCostXof !== undefined) patch.unit_cost_xof = updates.unitCostXof;

    const now = new Date().toISOString();
    if (updates.quantity !== undefined) {
      const targetQty = roundStockQty(Math.max(0, Number(updates.quantity)));
      const delta = roundStockQty(targetQty - Number(current.quantity || 0));
      patch.quantity = targetQty;
      if (delta !== 0) {
        await conn('stock_movements').insert({
          id: generateId('smv'),
          restaurant_id: rid,
          stock_id: stockId,
          movement_type: delta > 0 ? 'IN' : 'OUT',
          quantity_delta: delta,
          reason: 'Ajustement depuis le catalogue',
          waste_category: '',
          created_by_user_id: null,
          created_at: now,
        });
      }
    }

    patch.updated_at = now;
    await conn('stocks')
      .where({ id: stockId, restaurant_id: rid })
      .update(patch);
  }

  async adjustMenuItemCommercialStock(
    params: {
      rid: string;
      itemId: string;
      delta: number;
      reason: string;
      movementType: 'PURCHASE' | 'IN' | 'OUT';
      userId: string | null;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const item = await this.findMenuItemById(params.itemId, params.rid, trx);
    if (!item) {
      throw new AppError(404, 'Article introuvable.');
    }
    if (!item.stock_tracking_enabled) {
      throw new AppError(
        400,
        'Le suivi de stock commercial n’est pas activé sur cet article.',
      );
    }

    const linkedStock = item.stock_id
      ? await this.suppliersAlerts.findStockById(item.stock_id, params.rid, trx)
      : undefined;
    const currentQty = Number(linkedStock ? linkedStock.quantity : (item.stock_quantity ?? 0));
    const nextQty = roundStockQty(currentQty + params.delta);
    if (nextQty < 0) {
      throw new AppError(
        409,
        `Stock insuffisant pour « ${item.name} » (disponible : ${currentQty}, sortie demandée : ${Math.abs(params.delta)}).`,
      );
    }

    const now = new Date().toISOString();
    const nextAvailable = nextQty > 0;
    await conn('menu_items')
      .where({ id: params.itemId, restaurant_id: params.rid })
      .update({
        stock_quantity: nextQty,
        available: nextAvailable ? 1 : 0,
      });

    await conn('menu_item_stock_adjustments').insert({
      id: generateId('msa'),
      restaurant_id: params.rid,
      menu_item_id: params.itemId,
      quantity_delta: roundStockQty(params.delta),
      reason: params.reason,
      created_by_user_id: params.userId,
      created_at: now,
    });

    if (linkedStock) {
      await conn('stocks')
        .where({ id: linkedStock.id, restaurant_id: params.rid })
        .update({ quantity: nextQty, updated_at: now });
      await conn('stock_movements').insert({
        id: generateId('smv'),
        restaurant_id: params.rid,
        stock_id: linkedStock.id,
        movement_type: params.movementType,
        quantity_delta: roundStockQty(params.delta),
        reason: params.reason,
        waste_category: '',
        created_by_user_id: params.userId,
        created_at: now,
      });
    }

    return {
      id: params.itemId,
      stockQuantity: nextQty,
      available: nextAvailable,
    };
  }

  async findMenuRecipes(
    rid: string,
    menuItemId?: string,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qb = conn('menu_item_recipes as r')
      .join('stocks as s', 's.id', 'r.stock_id')
      .join('menu_items as m', 'm.id', 'r.menu_item_id')
      .select(
        'r.id',
        'r.menu_item_id as menuItemId',
        'r.stock_id as stockId',
        'r.quantity_per_unit as quantityPerUnit',
        conn.raw('COALESCE(r.is_optional, 0) as "isOptional"'),
        conn.raw('COALESCE(r.recipe_unit, s.unit) as "recipeUnit"'),
        's.name as stockName',
        's.unit',
        conn.raw('COALESCE(s.manual_tracking, 0) as "manualTracking"'),
        's.unit_cost_xof as unitCostXof',
        's.quantity as currentStockQty',
      )
      .where('r.restaurant_id', rid)
      .whereNull('s.deleted_at')
      .whereNull('m.deleted_at');
    if (menuItemId) {
      qb.andWhere('r.menu_item_id', menuItemId);
    }
    const rows = (await qb.orderBy('s.name', 'asc')) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      id: String(row.id),
      menuItemId: String(row.menuItemId),
      stockId: String(row.stockId),
      stockName: String(row.stockName),
      unit: String(row.unit),
      recipeUnit: String(row.recipeUnit || row.unit),
      quantityPerUnit: Number(row.quantityPerUnit),
      isOptional: Boolean(row.isOptional),
      manualTracking: Boolean(row.manualTracking),
      unitCostXof: Number(row.unitCostXof || 0),
      currentStockQty: Number(row.currentStockQty || 0),
    }));
  }

  async replaceMenuItemRecipe(
    rid: string,
    menuItemId: string,
    lines: Array<{
      stockId: string;
      quantityPerUnit: number;
      recipeUnit?: string | null;
      isOptional?: boolean;
    }>,
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const now = new Date().toISOString();

    const uniqueIds = Array.from(new Set(lines.map((l) => l.stockId))).sort();
    const stockMap = await this.suppliersAlerts.findStocksForUpdate(uniqueIds, rid, trx);

    await conn('menu_item_recipes')
      .where({ restaurant_id: rid, menu_item_id: menuItemId })
      .del();

    let computedCostXof = 0;
    for (const line of lines) {
      const stock = stockMap.get(line.stockId);
      if (!stock) {
        continue;
      }
      const isPrepIngredient = Boolean(stock.manual_tracking);
      const effectiveOptional = Boolean(line.isOptional) || isPrepIngredient;
      const qty = roundStockQty(Math.max(0, Number(line.quantityPerUnit || 0)));
      if (!effectiveOptional && qty <= 0) {
        throw new AppError(
          400,
          `La quantité par portion doit être positive pour le produit contrôlé « ${stock.name} ».`,
        );
      }

      const effectiveRecipeUnit =
        typeof line.recipeUnit === 'string' && line.recipeUnit.trim()
          ? line.recipeUnit.trim().slice(0, 24)
          : stock.unit;

      let convertedQty = 0;
      if (qty > 0) {
        if (!areStockUnitsCompatible(effectiveRecipeUnit, stock.unit)) {
          throw new AppError(
            400,
            `Unité recette incompatible pour « ${stock.name} » (${effectiveRecipeUnit} vs ${stock.unit}).`,
          );
        }
        const conv = convertStockUnit(qty, effectiveRecipeUnit, stock.unit);
        if ('error' in conv) {
          throw new AppError(400, conv.error);
        }
        convertedQty = conv.quantity;
      }

      await conn('menu_item_recipes').insert({
        id: generateId('rec'),
        restaurant_id: rid,
        menu_item_id: menuItemId,
        stock_id: line.stockId,
        quantity_per_unit: qty,
        recipe_unit: effectiveRecipeUnit,
        is_optional: effectiveOptional ? 1 : 0,
        created_at: now,
        updated_at: now,
      });
      if (convertedQty > 0 && !line.isOptional) {
        computedCostXof += Number(stock.unit_cost_xof || 0) * convertedQty;
      }
    }

    if (lines.length > 0 && computedCostXof > 0) {
      await conn('menu_items')
        .where({ id: menuItemId, restaurant_id: rid })
        .update({ cost_price_xof: Math.round(computedCostXof) });
    }

    return this.findMenuRecipes(rid, menuItemId, trx);
  }

  async deductStocksForOrderItems(
    params: {
      rid: string;
      orderId?: string | null;
      orderNumber: string;
      items: Array<{ menuItemId: string; quantity: number }>;
      userId: string | null;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qtyByMenuItem = new Map<string, number>();
    for (const it of params.items) {
      qtyByMenuItem.set(
        it.menuItemId,
        (qtyByMenuItem.get(it.menuItemId) || 0) + Number(it.quantity || 0),
      );
    }

    const menuItemIds = Array.from(qtyByMenuItem.keys());
    const recipeRows: Array<{
      menu_item_id: string;
      stock_id: string;
      quantity_per_unit: number;
      recipe_unit: string | null;
      is_optional: number;
    }> = [];
    if (menuItemIds.length > 0) {
      const rows = (await conn('menu_item_recipes')
        .select(
          'menu_item_id',
          'stock_id',
          'quantity_per_unit',
          'recipe_unit',
          conn.raw('COALESCE(is_optional, 0) as is_optional'),
        )
        .where('restaurant_id', params.rid)
        .whereIn('menu_item_id', menuItemIds)) as Array<{
        menu_item_id: string;
        stock_id: string;
        quantity_per_unit: number;
        recipe_unit: string | null;
        is_optional: number;
      }>;
      recipeRows.push(...rows);
    }

    const sortedStockIds = Array.from(
      new Set(recipeRows.map((r) => r.stock_id)),
    ).sort();
    if (sortedStockIds.length === 0) {
      return {
        deductedCount: 0,
        lowStocksTriggered: [] as Array<{
          id: string;
          name: string;
          quantity: number;
          minThreshold: number;
          unit: string;
          supplierName: string;
        }>,
      };
    }

    const stockMap = await this.suppliersAlerts.findStocksForUpdate(sortedStockIds, params.rid, trx);
    const stockOutPolicy = await this.suppliersAlerts.getRestaurantStockOutPolicy(params.rid, trx);

    const deductionByStock = new Map<string, number>();
    for (const rec of recipeRows) {
      const orderedQty = qtyByMenuItem.get(rec.menu_item_id) || 0;
      if (orderedQty <= 0) continue;
      const stock = stockMap.get(rec.stock_id);
      if (!stock || stock.manual_tracking || Number(rec.is_optional || 0) === 1) {
        continue;
      }
      const rawAmount = Number(rec.quantity_per_unit) * orderedQty;
      if (rawAmount <= 0) continue;

      const conv = convertStockUnit(
        rawAmount,
        rec.recipe_unit || stock.unit,
        stock.unit,
      );
      if ('error' in conv) {
        throw new AppError(400, conv.error);
      }
      if (conv.quantity > 0) {
        deductionByStock.set(
          rec.stock_id,
          roundStockQty((deductionByStock.get(rec.stock_id) || 0) + conv.quantity),
        );
      }
    }

    const lowStocksTriggered: Array<{
      id: string;
      name: string;
      quantity: number;
      minThreshold: number;
      unit: string;
      supplierName: string;
    }> = [];

    for (const stockId of sortedStockIds) {
      const deduct = deductionByStock.get(stockId) || 0;
      if (deduct <= 0) continue;
      const stock = stockMap.get(stockId);
      if (!stock || stock.manual_tracking) continue;

      const currentQty = Number(stock.quantity);
      const nextQty = roundStockQty(currentQty - deduct);
      if (nextQty < 0 && stockOutPolicy === 'BLOCK_ON_INSUFFICIENT') {
        throw new AppError(
          409,
          `Stock insuffisant pour « ${stock.name} » (disponible : ${currentQty} ${stock.unit}, requis : ${deduct} ${stock.unit}).`,
        );
      }

      await conn('stocks')
        .where({ id: stockId, restaurant_id: params.rid })
        .update({ quantity: nextQty, updated_at: params.now });
      await conn('stock_movements').insert({
        id: generateId('smv'),
        restaurant_id: params.rid,
        stock_id: stockId,
        order_id: params.orderId || null,
        movement_type: 'AUTO_ORDER',
        quantity_delta: -deduct,
        reason: `Déduction auto · ${params.orderNumber}`,
        waste_category: '',
        created_by_user_id: params.userId,
        created_at: params.now,
      });

      if (nextQty <= Number(stock.min_threshold) && nextQty !== currentQty) {
        lowStocksTriggered.push({
          id: stock.id,
          name: stock.name,
          quantity: nextQty,
          minThreshold: Number(stock.min_threshold),
          unit: stock.unit,
          supplierName: stock.supplier_name,
        });
      }
    }

    return {
      deductedCount: deductionByStock.size,
      lowStocksTriggered,
    };
  }

  async deductSellableMenuStocks(
    params: {
      rid: string;
      orderId: string;
      orderNumber: string;
      items: Array<{ menuItemId: string; quantity: number }>;
      userId: string | null;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const qtyByMenuItem = new Map<string, number>();
    for (const it of params.items) {
      if (!it.menuItemId || Number(it.quantity || 0) <= 0) continue;
      qtyByMenuItem.set(
        it.menuItemId,
        (qtyByMenuItem.get(it.menuItemId) || 0) + Number(it.quantity || 0),
      );
    }

    const sortedMenuIds = Array.from(qtyByMenuItem.keys()).sort();
    const lowStocksTriggered: Array<{
      id: string;
      name: string;
      quantity: number;
      minThreshold: number;
      unit: string;
      supplierName: string;
    }> = [];
    if (sortedMenuIds.length === 0) {
      return { deductedCount: 0, lowStocksTriggered };
    }

    const qb = conn('menu_items')
      .select('id', 'name', 'stock_tracking_enabled', 'stock_quantity', 'stock_min_quantity', 'stock_id')
      .where({ restaurant_id: params.rid, stock_tracking_enabled: 1 })
      .whereNull('deleted_at')
      .whereIn('id', sortedMenuIds)
      .orderBy('id', 'asc');
    if (trx && getDbClientType(conn) === 'pg') {
      qb.forUpdate();
    }
    const trackedItems = (await qb) as Array<{
      id: string;
      name: string;
      stock_tracking_enabled: number;
      stock_quantity: number | null;
      stock_min_quantity: number;
      stock_id: string | null;
    }>;

    if (trackedItems.length === 0) {
      return { deductedCount: 0, lowStocksTriggered };
    }

    const linkedStockIds = trackedItems
      .map((item) => item.stock_id)
      .filter((sid): sid is string => Boolean(sid));
    const stockMap = await this.suppliersAlerts.findStocksForUpdate(linkedStockIds, params.rid, trx);
    let deductedCount = 0;

    for (const item of trackedItems) {
      const qty = qtyByMenuItem.get(item.id) || 0;
      if (qty <= 0) continue;
      const linkedStock = item.stock_id ? stockMap.get(item.stock_id) : undefined;
      const currentQty = Number(linkedStock ? linkedStock.quantity : (item.stock_quantity ?? 0));
      const nextQty = roundStockQty(currentQty - qty);
      if (nextQty < 0) {
        throw new AppError(
          409,
          `Stock insuffisant pour « ${item.name} » (disponible : ${currentQty}, demandé : ${qty}).`,
        );
      }

      await conn('menu_items')
        .where({ id: item.id, restaurant_id: params.rid })
        .update({
          stock_quantity: nextQty,
          available: nextQty > 0 ? 1 : 0,
        });

      await conn('menu_item_stock_movements').insert({
        id: generateId('msm'),
        restaurant_id: params.rid,
        order_id: params.orderId,
        menu_item_id: item.id,
        quantity_delta: -qty,
        movement_type: 'AUTO_ORDER',
        created_at: params.now,
      });

      if (linkedStock) {
        await conn('stocks')
          .where({ id: linkedStock.id, restaurant_id: params.rid })
          .update({ quantity: nextQty, updated_at: params.now });
        await conn('stock_movements').insert({
          id: generateId('smv'),
          restaurant_id: params.rid,
          stock_id: linkedStock.id,
          order_id: params.orderId,
          movement_type: 'AUTO_ORDER',
          quantity_delta: -qty,
          reason: `Déduction auto · ${params.orderNumber}`,
          waste_category: '',
          created_by_user_id: params.userId,
          created_at: params.now,
        });

        if (nextQty <= Number(linkedStock.min_threshold) && nextQty !== currentQty) {
          lowStocksTriggered.push({
            id: linkedStock.id,
            name: linkedStock.name,
            quantity: nextQty,
            minThreshold: Number(linkedStock.min_threshold),
            unit: linkedStock.unit,
            supplierName: linkedStock.supplier_name,
          });
        }
      }

      deductedCount += 1;
    }

    return { deductedCount, lowStocksTriggered };
  }

  async restoreStocksForCancelledOrder(
    params: {
      rid: string;
      orderId: string;
      orderNumber: string;
      userId: string | null;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const alreadyRestored = (await conn('stock_movements')
      .select('id')
      .where({ restaurant_id: params.rid, movement_type: 'CANCEL_RESTORE' })
      .andWhere((qb) => {
        qb.where('order_id', params.orderId).orWhere(
          'reason',
          `Annulation commande · ${params.orderNumber}`,
        );
      })
      .first()) as { id: string } | undefined;
    if (alreadyRestored) {
      return { restoredCount: 0 };
    }

    const deductions = (await conn('stock_movements')
      .select('stock_id', 'quantity_delta')
      .where({ restaurant_id: params.rid, movement_type: 'AUTO_ORDER' })
      .andWhere((qb) => {
        qb.where('order_id', params.orderId).orWhere((sub) => {
          sub
            .whereNull('order_id')
            .andWhere('reason', `Déduction auto · ${params.orderNumber}`);
        });
      })) as Array<{ stock_id: string; quantity_delta: number }>;

    if (deductions.length === 0) {
      return { restoredCount: 0 };
    }

    const restoreByStock = new Map<string, number>();
    for (const d of deductions) {
      const amount = Math.abs(Number(d.quantity_delta || 0));
      if (amount <= 0) continue;
      restoreByStock.set(
        d.stock_id,
        roundStockQty((restoreByStock.get(d.stock_id) || 0) + amount),
      );
    }

    const sortedStockIds = Array.from(restoreByStock.keys()).sort();
    const stockMap = await this.suppliersAlerts.findStocksForUpdate(sortedStockIds, params.rid, trx);
    let restoredCount = 0;

    for (const stockId of sortedStockIds) {
      const restoreQty = restoreByStock.get(stockId) || 0;
      if (restoreQty <= 0) continue;
      const stock = stockMap.get(stockId);
      if (!stock) continue;

      const nextQty = roundStockQty(Number(stock.quantity) + restoreQty);
      await conn('stocks')
        .where({ id: stockId, restaurant_id: params.rid })
        .update({ quantity: nextQty, updated_at: params.now });
      await conn('stock_movements').insert({
        id: generateId('smv'),
        restaurant_id: params.rid,
        stock_id: stockId,
        order_id: params.orderId,
        movement_type: 'CANCEL_RESTORE',
        quantity_delta: restoreQty,
        reason: `Annulation commande · ${params.orderNumber}`,
        waste_category: '',
        created_by_user_id: params.userId,
        created_at: params.now,
      });

      const linkedItems = (await conn('menu_items')
        .select('id', 'price_xof')
        .where({ stock_id: stockId, restaurant_id: params.rid })) as Array<{
        id: string;
        price_xof: number;
      }>;
      for (const mi of linkedItems) {
        await conn('menu_items')
          .where({ id: mi.id, restaurant_id: params.rid })
          .update({
            stock_quantity: nextQty,
            ...(Number(mi.price_xof || 0) > 0 ? { available: nextQty > 0 ? 1 : 0 } : {}),
          });
      }

      restoredCount += 1;
    }

    return { restoredCount };
  }

  async restoreSellableMenuStocksForCancelledOrder(
    params: {
      rid: string;
      orderId: string;
      now: string;
    },
    trx?: Knex | Knex.Transaction,
  ) {
    const conn = this.kx(trx);
    const alreadyRestored = (await conn('menu_item_stock_movements')
      .select('id')
      .where({
        restaurant_id: params.rid,
        order_id: params.orderId,
        movement_type: 'CANCEL_RESTORE',
      })
      .first()) as { id: string } | undefined;
    if (alreadyRestored) {
      return { restoredCount: 0 };
    }

    const deductions = (await conn('menu_item_stock_movements')
      .select('menu_item_id', 'quantity_delta')
      .where({
        restaurant_id: params.rid,
        order_id: params.orderId,
        movement_type: 'AUTO_ORDER',
      })) as Array<{ menu_item_id: string; quantity_delta: number }>;

    if (deductions.length === 0) {
      return { restoredCount: 0 };
    }

    const restoreByItem = new Map<string, number>();
    for (const d of deductions) {
      const amount = Math.abs(Number(d.quantity_delta || 0));
      if (amount <= 0) continue;
      restoreByItem.set(
        d.menu_item_id,
        roundStockQty((restoreByItem.get(d.menu_item_id) || 0) + amount),
      );
    }

    let restoredCount = 0;
    for (const menuItemId of Array.from(restoreByItem.keys()).sort()) {
      const restoreQty = restoreByItem.get(menuItemId) || 0;
      if (restoreQty <= 0) continue;
      const item = await this.findMenuItemById(menuItemId, params.rid, trx);
      if (!item) continue;

      await conn('menu_item_stock_movements').insert({
        id: generateId('msm'),
        restaurant_id: params.rid,
        order_id: params.orderId,
        menu_item_id: menuItemId,
        quantity_delta: restoreQty,
        movement_type: 'CANCEL_RESTORE',
        created_at: params.now,
      });

      if (!item.stock_id) {
        const nextQty = roundStockQty(Number(item.stock_quantity || 0) + restoreQty);
        await conn('menu_items')
          .where({ id: menuItemId, restaurant_id: params.rid })
          .update({
            stock_quantity: nextQty,
            available: nextQty > 0 ? 1 : 0,
          });
      }
      restoredCount += 1;
    }

    return { restoredCount };
  }
}
