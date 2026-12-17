import { generateId, withTransaction } from '../../db.ts';
import { getDbClientType } from '../../knex.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { operationsRepository, OperationsRepository } from '../../repositories/operationsRepository.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { restaurantService } from '../restaurantService.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { BaseService } from '../BaseService.ts';
import { AppError } from '../errors.ts';
import { roundStockQty } from '../../../shared/stockUnits.ts';

export class InventoryCountsService extends BaseService<OperationsRepository> {
  constructor(repo = operationsRepository) {
    super(repo);
  }

  async listInventoryCounts(rid: string) {
    this.ensureTenantId(rid);
    return operationsRepository.findInventoryCounts(rid);
  }

  async createInventoryCount(
    auth: AuthContext,
    body: Record<string, unknown>,
  ) {
    const rid = auth.restaurantId!;
    const rawSection = String(body?.stockSection || 'ALL').toUpperCase();
    const stockSection: 'ALL' | 'KITCHEN' | 'BEVERAGE' =
      rawSection === 'KITCHEN' || rawSection === 'BEVERAGE'
        ? rawSection
        : 'ALL';
    const validateImmediately = body?.validateImmediately !== false;
    const title =
      typeof body?.title === 'string' && body.title.trim().length >= 2
        ? body.title.trim()
        : `Inventaire ${stockSection === 'BEVERAGE' ? 'Boissons' : stockSection === 'KITCHEN' ? 'Cuisine' : 'complet'} du ${new Date().toLocaleDateString('fr-FR')}`;
    const rawLines = Array.isArray(body?.lines) ? body.lines : [];
    if (rawLines.length === 0) {
      throw new AppError(400, 'Saisissez au moins une ligne de comptage.');
    }

    const countId = generateId('inv_cnt');
    const now = new Date().toISOString();
    const lowStocksTriggered: Array<{
      id: string;
      name: string;
      stockSection: 'KITCHEN' | 'BEVERAGE';
      quantity: number;
      minThreshold: number;
      unit: string;
      supplierName: string;
    }> = [];

    await withTransaction(async (trx) => {
      await trx('inventory_counts').insert({
        id: countId,
        restaurant_id: rid,
        title,
        stock_section: stockSection,
        status: validateImmediately ? 'VALIDATED' : 'PENDING_VALIDATION',
        notes: String(body?.notes || '').slice(0, 400),
        total_variance_xof: 0,
        created_by_name: auth.fullName,
        validated_at: validateImmediately ? now : null,
        created_at: now,
      });

      let totalVarianceXof = 0;

      const parsedLines: Array<{ stockId: string; countedQty: number }> = [];
      for (const raw of rawLines) {
        const line = (raw || {}) as { stockId?: unknown; countedQty?: unknown };
        const stockId = String(line.stockId || '').trim();
        const countedQty = Number(line.countedQty);
        if (!stockId || !Number.isFinite(countedQty) || countedQty < 0) {
          throw new AppError(400, 'La quantité comptée doit être positive ou nulle.');
        }
        parsedLines.push({ stockId, countedQty: roundStockQty(countedQty) });
      }

      const stockIds = parsedLines.map((line) => line.stockId);
      if (new Set(stockIds).size !== stockIds.length) {
        throw new AppError(400, 'Un même article ne peut apparaître qu’une seule fois dans un inventaire.');
      }

      const stockMap = await restaurantRepository.findStocksForUpdate(
        stockIds,
        rid,
        trx,
      );

      for (const line of parsedLines) {
        const stock = stockMap.get(line.stockId);

        if (!stock) {
          throw new AppError(404, 'Ingrédient introuvable pour cet établissement.');
        }
        if (stockSection !== 'ALL' && stock.stock_section !== stockSection) {
          throw new AppError(
            400,
            `L’article « ${stock.name} » n’appartient pas à la section ${stockSection === 'BEVERAGE' ? 'Boissons' : 'Cuisine'}.`,
          );
        }

        const expectedQty = Number(stock.quantity || 0);
        const roundedCounted = roundStockQty(line.countedQty);
        const varianceQty = roundStockQty(roundedCounted - expectedQty);
        const unitCost = Number(stock.unit_cost_xof || 0);
        const varianceXof = Math.round(varianceQty * unitCost);
        totalVarianceXof += varianceXof;

        await trx('inventory_count_lines').insert({
          id: generateId('icl'),
          inventory_count_id: countId,
          stock_id: stock.id,
          stock_name: stock.name,
          unit: stock.unit,
          expected_qty: expectedQty,
          counted_qty: roundedCounted,
          variance_qty: varianceQty,
          unit_cost_xof: unitCost,
          variance_xof: varianceXof,
        });

        if (validateImmediately && varianceQty !== 0) {
          await restaurantRepository.applyStockMovement(
            {
              rid,
              stockId: stock.id,
              nextQty: roundedCounted,
              movementType: 'INVENTORY',
              delta: varianceQty,
              reason: `Inventaire : ${title}`,
              userId: auth.userId,
            },
            trx,
          );

          if (roundedCounted <= Number(stock.min_threshold)) {
            lowStocksTriggered.push({
              id: stock.id,
              name: stock.name,
              stockSection:
                stock.stock_section === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN',
              quantity: roundedCounted,
              minThreshold: Number(stock.min_threshold),
              unit: stock.unit,
              supplierName: stock.supplier_name || '',
            });
          }
        }
      }

      await trx('inventory_counts')
        .where({ id: countId, restaurant_id: rid })
        .update({ total_variance_xof: totalVarianceXof });

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: validateImmediately
          ? 'INVENTORY_COUNT_VALIDATED'
          : 'INVENTORY_COUNT_RECORDED_PENDING',
        targetType: 'INVENTORY_COUNT',
        targetId: countId,
        details: `${title} (${stockSection}) · Écart valorisé ${totalVarianceXof} FCFA`,
      });
    });

    if (validateImmediately) {
      broadcastRestaurantEvent(rid, 'stock:updated', { inventoryCountId: countId });

      for (const low of lowStocksTriggered) {
        await restaurantService.dispatchCriticalStockAlert({
          restaurantId: rid,
          auth,
          stockId: low.id,
          stockName: low.name,
          stockSection: low.stockSection,
          quantity: low.quantity,
          minThreshold: low.minThreshold,
          unit: low.unit,
          supplierName: low.supplierName,
        });
      }
    }

    const counts = await operationsRepository.findInventoryCounts(rid);
    return counts.find((c) => c.id === countId);
  }

  async validateInventoryCount(auth: AuthContext, countId: string) {
    const rid = auth.restaurantId!;
    const now = new Date().toISOString();
    const lowStocksTriggered: Array<{
      id: string;
      name: string;
      stockSection: 'KITCHEN' | 'BEVERAGE';
      quantity: number;
      minThreshold: number;
      unit: string;
      supplierName: string;
    }> = [];

    await withTransaction(async (trx) => {
      const qb = trx('inventory_counts')
        .select('*')
        .where({ id: countId, restaurant_id: rid });
      if (getDbClientType(trx) === 'pg') {
        qb.forUpdate();
      }
      const header = (await qb.first()) as Record<string, unknown> | undefined;
      if (!header) {
        throw new AppError(404, 'Session d’inventaire introuvable.');
      }
      if (header.status !== 'PENDING_VALIDATION') {
        throw new AppError(
          409,
          'Cet inventaire a déjà été validé pour le stock en présence.',
        );
      }

      const lines = (await trx('inventory_count_lines')
        .select('*')
        .where('inventory_count_id', countId)) as Array<Record<string, unknown>>;

      const stockIds = lines.map((l) => String(l.stock_id));
      const stockMap = await restaurantRepository.findStocksForUpdate(
        stockIds,
        rid,
        trx,
      );

      let totalVarianceXof = 0;
      const title = String(header.title || 'Inventaire');

      for (const line of lines) {
        const stockId = String(line.stock_id);
        const stock = stockMap.get(stockId);
        if (!stock) {
          throw new AppError(
            404,
            `L’article « ${String(line.stock_name || stockId)} » n’existe plus dans le stock actif.`,
          );
        }

        const expectedQty = Number(stock.quantity || 0);
        const countedQty = roundStockQty(Number(line.counted_qty || 0));
        const varianceQty = roundStockQty(countedQty - expectedQty);
        const unitCost = Number(stock.unit_cost_xof || 0);
        const varianceXof = Math.round(varianceQty * unitCost);
        totalVarianceXof += varianceXof;

        await trx('inventory_count_lines')
          .where({ id: String(line.id), inventory_count_id: countId })
          .update({
            expected_qty: expectedQty,
            variance_qty: varianceQty,
            unit_cost_xof: unitCost,
            variance_xof: varianceXof,
          });

        if (varianceQty !== 0) {
          await restaurantRepository.applyStockMovement(
            {
              rid,
              stockId: stock.id,
              nextQty: countedQty,
              movementType: 'INVENTORY',
              delta: varianceQty,
              reason: `Validation stock en présence : ${title}`,
              userId: auth.userId,
            },
            trx,
          );

          if (countedQty <= Number(stock.min_threshold)) {
            lowStocksTriggered.push({
              id: stock.id,
              name: stock.name,
              stockSection:
                stock.stock_section === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN',
              quantity: countedQty,
              minThreshold: Number(stock.min_threshold),
              unit: stock.unit,
              supplierName: stock.supplier_name || '',
            });
          }
        }
      }

      await trx('inventory_counts')
        .where({ id: countId, restaurant_id: rid })
        .update({
          status: 'VALIDATED',
          validated_at: now,
          total_variance_xof: totalVarianceXof,
        });

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'INVENTORY_COUNT_VALIDATED',
        targetType: 'INVENTORY_COUNT',
        targetId: countId,
        details: `Validation stock en présence : ${title} · Écart valorisé ${totalVarianceXof} FCFA`,
      });
    });

    broadcastRestaurantEvent(rid, 'stock:updated', { inventoryCountId: countId });
    broadcastRestaurantEvent(rid, 'menu:updated', { inventoryCountId: countId });

    for (const low of lowStocksTriggered) {
      await restaurantService.dispatchCriticalStockAlert({
        restaurantId: rid,
        auth,
        stockId: low.id,
        stockName: low.name,
        stockSection: low.stockSection,
        quantity: low.quantity,
        minThreshold: low.minThreshold,
        unit: low.unit,
        supplierName: low.supplierName,
      });
    }

    const counts = await operationsRepository.findInventoryCounts(rid);
    return counts.find((c) => c.id === countId);
  }

  async recordTypedWaste(
    auth: AuthContext,
    stockId: string,
    body: Record<string, unknown>,
  ) {
    const rid = auth.restaurantId!;
    const qty = Number(body?.quantity);
    const cat = String(body?.wasteCategory || 'BROKEN').toUpperCase();
    const validCategories = ['EXPIRED', 'BROKEN', 'COMPLIMENTARY'];
    if (!validCategories.includes(cat)) {
      throw new AppError(
        400,
        'Catégorie de perte invalide (EXPIRED, BROKEN ou COMPLIMENTARY).',
      );
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new AppError(400, 'La quantité de perte doit être strictement positive.');
    }

    const roundedDelta = roundStockQty(qty);
    const now = new Date().toISOString();
    const labels: Record<string, string> = {
      EXPIRED: 'Péremption',
      BROKEN: 'Casse / Préparation ratée',
      COMPLIMENTARY: 'Offert client / Dégustation',
    };
    const reasonText =
      String(body?.reason || '').trim() || `Perte (${labels[cat]})`;

    const { stock, nextQty } = await withTransaction(async (trx) => {
      const existingStock = await restaurantRepository.findStockById(
        stockId,
        rid,
        trx,
      );
      if (!existingStock) throw new AppError(404, 'Ingrédient introuvable.');

      const stockOutPolicy =
        await restaurantRepository.getRestaurantStockOutPolicy(rid, trx);
      const currentQty = Number(existingStock.quantity);
      const computedNext = roundStockQty(currentQty - roundedDelta);
      if (computedNext < 0 && stockOutPolicy === 'BLOCK_ON_INSUFFICIENT') {
        throw new AppError(
          409,
          `Stock insuffisant pour « ${existingStock.name} » (disponible : ${currentQty} ${existingStock.unit}, perte : ${roundedDelta} ${existingStock.unit}).`,
        );
      }

      await trx('stocks')
        .where({ id: stockId, restaurant_id: rid })
        .update({ quantity: computedNext, updated_at: now });

      await trx('stock_movements').insert({
        id: generateId('smv'),
        restaurant_id: rid,
        stock_id: stockId,
        movement_type: 'WASTE',
        quantity_delta: -roundedDelta,
        reason: reasonText,
        waste_category: cat,
        created_by_user_id: auth.userId,
        created_at: now,
      });

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'STOCK_WASTE_RECORDED',
        targetType: 'STOCK',
        targetId: stockId,
        details: `${existingStock.name} : -${roundedDelta} (${cat})`,
      });

      return { stock: existingStock, nextQty: computedNext };
    });

    broadcastRestaurantEvent(rid, 'stock:updated', { stockId, quantity: nextQty });

    let alertTriggered = false;
    let emailStatus: string | undefined;
    let emailError: string | undefined;
    if (nextQty <= Number(stock.min_threshold) && nextQty !== Number(stock.quantity)) {
      alertTriggered = true;
      const alertRes = await restaurantService.dispatchCriticalStockAlert({
        restaurantId: rid,
        auth,
        stockId: stock.id,
        stockName: stock.name,
        stockSection:
          stock.stock_section === 'BEVERAGE' ? 'BEVERAGE' : 'KITCHEN',
        quantity: nextQty,
        minThreshold: Number(stock.min_threshold),
        unit: stock.unit,
        supplierName: stock.supplier_name || '',
      });
      emailStatus = alertRes.emailStatus;
      emailError = alertRes.errorMessage;
    }

    return {
      stockId,
      quantity: nextQty,
      wasteCategory: cat,
      alertTriggered,
      emailStatus,
      emailError,
    };
  }
}
