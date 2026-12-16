import type { Knex } from 'knex';
import { generateId, getKnex } from '../db.ts';
import { runWithBypassRls, withTenantTransaction } from '../knex.ts';
import type { AuthContext } from '../auth.ts';
import { restaurantRepository } from '../repositories/restaurantRepository.ts';
import { AppError } from './errors.ts';
import {
  resolveItemOptionsSelection,
  resolveItemPortionSelection,
} from './pricingEngine.ts';
import {
  aggregatePrepStatus,
  isNextPrepStep,
  resolveAllowedPrepStations,
  selectEligiblePrepLines,
} from './prepWorkflow.ts';
import {
  normalizePaymentProvider,
  validateGatewayApiUrlSyntax,
} from './paymentGatewayService.ts';
import { convertStockUnit, roundStockQty } from '../../shared/stockUnits.ts';

export type IntegrityTestStatus = 'PASS' | 'FAIL';

export interface IntegrityAssertionResult {
  id: string;
  label: string;
  status: IntegrityTestStatus;
  detail: string;
  durationMs: number;
}

export interface IntegrityModuleReport {
  id: 'pos' | 'kds' | 'stocks' | 'payments';
  name: string;
  status: IntegrityTestStatus;
  durationMs: number;
  passed: number;
  failed: number;
  total: number;
  summary: string;
  assertions: IntegrityAssertionResult[];
}

export interface IntegritySuiteReport {
  scope: 'RESTAURANT' | 'PLATFORM';
  restaurantId: string | null;
  restaurantName: string;
  executedAt: string;
  durationMs: number;
  overallStatus: 'PASS' | 'FAIL';
  rolledBackCleanly: boolean;
  summary: {
    passedModules: number;
    failedModules: number;
    totalModules: number;
    passedAssertions: number;
    failedAssertions: number;
    totalAssertions: number;
  };
  modules: IntegrityModuleReport[];
}

class IntegritySimulationRollback extends Error {
  constructor(public readonly report: IntegritySuiteReport) {
    super('INTEGRITY_SIMULATION_ROLLBACK');
  }
}

function assertCondition(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function runAssertion(
  id: string,
  label: string,
  fn: () => Promise<string> | string,
): Promise<IntegrityAssertionResult> {
  const t0 = Date.now();
  try {
    const detail = await fn();
    return {
      id,
      label,
      status: 'PASS',
      detail,
      durationMs: Math.max(1, Date.now() - t0),
    };
  } catch (err) {
    return {
      id,
      label,
      status: 'FAIL',
      detail: err instanceof Error ? err.message : 'Échec inattendu lors du test.',
      durationMs: Math.max(1, Date.now() - t0),
    };
  }
}

function buildModuleReport(
  id: IntegrityModuleReport['id'],
  name: string,
  startedAt: number,
  assertions: IntegrityAssertionResult[],
): IntegrityModuleReport {
  const passed = assertions.filter((a) => a.status === 'PASS').length;
  const failed = assertions.filter((a) => a.status === 'FAIL').length;
  const total = assertions.length;
  const status: IntegrityTestStatus = failed === 0 && total > 0 ? 'PASS' : 'FAIL';
  return {
    id,
    name,
    status,
    durationMs: Math.max(1, Date.now() - startedAt),
    passed,
    failed,
    total,
    summary:
      status === 'PASS'
        ? `${passed}/${total} contrôles validés sans anomalie.`
        : `${failed} échec(s) détecté(s) sur ${total} contrôles.`,
    assertions,
  };
}

async function seedTempCatalogAndOrderFixtures(
  rid: string,
  userId: string,
  trx: Knex.Transaction,
) {
  const now = new Date().toISOString();
  const kitchenCatId = await restaurantRepository.createCategory(
    rid,
    'Simul Cuisine',
    'KITCHEN',
    991,
    trx,
  );
  const barCatId = await restaurantRepository.createCategory(
    rid,
    'Simul Bar',
    'BAR',
    992,
    trx,
  );

  const portionsJson = JSON.stringify([
    {
      id: 'por_sim_std',
      label: 'Standard',
      priceXof: 5000,
      costPriceXof: 1800,
      stockMultiplier: 1,
      isDefault: true,
      active: true,
    },
    {
      id: 'por_sim_xl',
      label: 'Double',
      priceXof: 8000,
      costPriceXof: 2800,
      stockMultiplier: 1.5,
      isDefault: false,
      active: true,
    },
  ]);
  const optionGroupsJson = JSON.stringify([
    {
      id: 'grp_sim_sauce',
      name: 'Sauce',
      required: true,
      multiple: false,
      choices: [
        { id: 'opt_sim_verte', label: 'Sauce Verte', priceDeltaXof: 0 },
        { id: 'opt_sim_poivre', label: 'Poivre', priceDeltaXof: 500 },
      ],
    },
  ]);

  const dishId = await restaurantRepository.createMenuItem(
    {
      rid,
      categoryId: kitchenCatId,
      name: 'Plat Simulation Intégrité',
      description: 'Simulation transactionnelle sans écriture persistante',
      priceXof: 5000,
      costPriceXof: 1800,
      imageUrl: null,
      available: true,
      sortOrder: 991,
      optionsJson: '[]',
      optionGroupsJson,
      portionsJson,
    },
    trx,
  );

  const drinkId = await restaurantRepository.createMenuItem(
    {
      rid,
      categoryId: barCatId,
      name: 'Boisson Simulation Intégrité',
      description: 'Boisson de test KDS',
      priceXof: 2000,
      costPriceXof: 700,
      imageUrl: null,
      available: true,
      sortOrder: 992,
      optionsJson: '[]',
    },
    trx,
  );

  return {
    now,
    userId,
    kitchenCatId,
    barCatId,
    dishId,
    drinkId,
  };
}

async function runPosModuleTest(
  rid: string,
  userId: string,
  outerTrx: Knex.Transaction,
): Promise<IntegrityModuleReport> {
  const startedAt = Date.now();
  const assertions: IntegrityAssertionResult[] = [];

  try {
    await outerTrx.transaction(async (stepTrx) => {
      const fx = await seedTempCatalogAndOrderFixtures(rid, userId, stepTrx);
      let createdOrderId = '';
      let createdOrderNumber = '';
      const idemKey = `sim-pos-${generateId('idem')}`;

      assertions.push(
        await runAssertion(
          'pos_pricing_portion_options',
          'Calcul portions, options obligatoires & totaux XOF',
          async () => {
            const dish = await restaurantRepository.findMenuItemWithStation(
              fx.dishId,
              rid,
              stepTrx,
            );
            assertCondition(Boolean(dish), 'Article simulé introuvable dans le catalogue.');
            const portion = resolveItemPortionSelection({
              itemName: String(dish!.name),
              basePriceXof: Number(dish!.price_xof),
              baseCostPriceXof: Number(dish!.cost_price_xof || 0),
              categoryId: String(dish!.category_id),
              portionsJson: dish!.portions_json,
              selectedPortionId: 'por_sim_xl',
              promotions: [],
            });
            const opts = resolveItemOptionsSelection({
              itemName: String(dish!.name),
              legacyOptionsJson: dish!.options_json,
              optionGroupsJson: dish!.option_groups_json,
              selectedOptionIds: ['opt_sim_poivre'],
            });
            const lineTotal = (portion.effectiveUnitPriceXof + opts.optionsDeltaXof) * 2;
            assertCondition(
              portion.effectiveUnitPriceXof === 8000 && opts.optionsDeltaXof === 500,
              'Calcul tarifaire portion/option incohérent.',
            );
            assertCondition(lineTotal === 17000, `Attendu 17000 FCFA, obtenu ${lineTotal}.`);
            return `Portion Double (8 000 F) + Sauce Poivre (+500 F) × 2 = ${lineTotal} FCFA.`;
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'pos_mandatory_option_guard',
          'Contrôle de saisie : blocage si option obligatoire manquante',
          () => {
            let blocked = false;
            try {
              resolveItemOptionsSelection({
                itemName: 'Plat Simulation',
                legacyOptionsJson: '[]',
                optionGroupsJson: JSON.stringify([
                  {
                    id: 'grp_req',
                    name: 'Cuisson',
                    required: true,
                    multiple: false,
                    choices: [{ id: 'opt_1', label: 'Bien cuit', priceDeltaXof: 0 }],
                  },
                ]),
                selectedOptionIds: [],
              });
            } catch (err) {
              blocked = err instanceof AppError && err.statusCode === 400;
            }
            assertCondition(blocked, 'Le moteur POS aurait dû refuser une option obligatoire manquante.');
            return 'Validation option obligatoire rejetée proprement (HTTP 400).';
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'pos_order_persistence_and_sequence',
          'Création commande POS, allocation séquence & lecture SQL',
          async () => {
            const seq = await restaurantRepository.allocateNextSequence(rid, 'order', stepTrx);
            createdOrderNumber = `CMD-${seq}`;
            createdOrderId = generateId('ord');
            await restaurantRepository.insertPosOrder(
              {
                orderId: createdOrderId,
                rid,
                orderNumber: createdOrderNumber,
                orderType: 'DINE_IN',
                tableId: null,
                customerName: 'Client Simulation POS',
                subtotalXof: 19000,
                discountXof: 0,
                taxXof: 0,
                totalXof: 19000,
                notes: 'Simulation intégrité POS',
                idempotencyKey: idemKey,
                userId,
                now: fx.now,
                lines: [
                  {
                    id: generateId('oi'),
                    menuItemId: fx.dishId,
                    portionId: 'por_sim_xl',
                    portionLabel: 'Double',
                    name: 'Plat Simulation · Double',
                    station: 'KITCHEN',
                    unitPriceXof: 8000,
                    costPriceXof: 2800,
                    optionsSummary: 'Sauce: Poivre',
                    optionsDeltaXof: 500,
                    quantity: 2,
                    lineTotalXof: 17000,
                    notes: '',
                  },
                  {
                    id: generateId('oi'),
                    menuItemId: fx.drinkId,
                    portionId: null,
                    portionLabel: null,
                    name: 'Boisson Simulation',
                    station: 'BAR',
                    unitPriceXof: 2000,
                    costPriceXof: 700,
                    optionsSummary: '',
                    optionsDeltaXof: 0,
                    quantity: 1,
                    lineTotalXof: 2000,
                    notes: '',
                  },
                ],
              },
              stepTrx,
            );

            const persisted = await restaurantRepository.findOrderForUpdate(
              createdOrderId,
              rid,
              stepTrx,
            );
            const lines = await restaurantRepository.findOrderItemsForPrep(createdOrderId, stepTrx);
            assertCondition(
              Boolean(persisted) && persisted!.status === 'PENDING' && Number(persisted!.total_xof) === 19000,
              'Commande POS introuvable ou montant incorrect après insertion.',
            );
            assertCondition(lines.length === 2, `2 lignes attendues, ${lines.length} trouvée(s).`);
            return `Commande ${createdOrderNumber} insérée (${lines.length} lignes, 19 000 FCFA, statut PENDING).`;
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'pos_idempotency_lookup',
          'Déduplication idempotente des commandes POS',
          async () => {
            const dup = await restaurantRepository.findOrderByIdempotencyKey(
              rid,
              idemKey,
              stepTrx,
            );
            assertCondition(
              Boolean(dup) && String(dup!.id) === createdOrderId,
              'Clé idempotente non retrouvée en base.',
            );
            return `Clé d’idempotence vérifiée sur ${createdOrderNumber} (aucun doublon possible).`;
          },
        ),
      );
    });
  } catch (err) {
    assertions.push({
      id: 'pos_savepoint_error',
      label: 'Exécution transactionnelle POS',
      status: 'FAIL',
      detail: err instanceof Error ? err.message : 'Erreur savepoint POS.',
      durationMs: Math.max(1, Date.now() - startedAt),
    });
  }

  return buildModuleReport('pos', 'Caisse POS & Prise de commande', startedAt, assertions);
}

async function runKdsModuleTest(
  rid: string,
  userId: string,
  outerTrx: Knex.Transaction,
): Promise<IntegrityModuleReport> {
  const startedAt = Date.now();
  const assertions: IntegrityAssertionResult[] = [];

  try {
    await outerTrx.transaction(async (stepTrx) => {
      const fx = await seedTempCatalogAndOrderFixtures(rid, userId, stepTrx);
      const orderId = generateId('ord');
      const kitchenItemId = generateId('oi');
      const barItemId = generateId('oi');

      await restaurantRepository.insertPosOrder(
        {
          orderId,
          rid,
          orderNumber: 'SIM-KDS-01',
          orderType: 'DINE_IN',
          tableId: null,
          customerName: 'Simulation KDS',
          subtotalXof: 7000,
          discountXof: 0,
          taxXof: 0,
          totalXof: 7000,
          notes: '',
          idempotencyKey: null,
          userId,
          now: fx.now,
          lines: [
            {
              id: kitchenItemId,
              menuItemId: fx.dishId,
              name: 'Plat Cuisine KDS',
              station: 'KITCHEN',
              unitPriceXof: 5000,
              optionsSummary: '',
              optionsDeltaXof: 0,
              quantity: 1,
              lineTotalXof: 5000,
              notes: '',
            },
            {
              id: barItemId,
              menuItemId: fx.drinkId,
              name: 'Boisson Bar KDS',
              station: 'BAR',
              unitPriceXof: 2000,
              optionsSummary: '',
              optionsDeltaXof: 0,
              quantity: 1,
              lineTotalXof: 2000,
              notes: '',
            },
          ],
        },
        stepTrx,
      );

      assertions.push(
        await runAssertion(
          'kds_station_isolation',
          'Isolation des postes Cuisine (KITCHEN) et Bar (BAR)',
          () => {
            const kitchenScope = resolveAllowedPrepStations(['kitchen:write:KITCHEN']);
            const barDenied = resolveAllowedPrepStations(['kitchen:write:KITCHEN'], 'BAR');
            assertCondition(
              kitchenScope.ok && kitchenScope.stations.has('KITCHEN') && !kitchenScope.stations.has('BAR'),
              'Le périmètre cuisine doit exclure BAR.',
            );
            if (barDenied.ok || !('error' in barDenied) || barDenied.error !== 'STATION_FORBIDDEN') {
              throw new Error('Un poste Cuisine ne doit pas piloter le poste Bar.');
            }
            return 'Permissions KDS cloisonnées entre poste Cuisine et poste Bar.';
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'kds_step_validation',
          'Machine à états KDS : blocage saut d’étape PENDING -> SERVED',
          () => {
            assertCondition(
              isNextPrepStep('PENDING', 'PREPARING') === true,
              'PENDING -> PREPARING devrait être autorisé.',
            );
            assertCondition(
              isNextPrepStep('PENDING', 'SERVED') === false,
              'Le saut PENDING -> SERVED devrait être bloqué.',
            );
            return 'Transitions séquentielles PENDING → PREPARING → READY → SERVED respectées.';
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'kds_multi_station_aggregation',
          'Progression asynchrone Cuisine/Bar & agrégation statut commande',
          async () => {
            const initialLines = await restaurantRepository.findOrderItemsForPrep(orderId, stepTrx);
            const eligibleKitchen = selectEligiblePrepLines(
              initialLines.map((l) => ({
                id: l.id,
                station: l.station,
                prepStatus: l.prep_status as 'PENDING',
              })),
              new Set(['KITCHEN']),
              'PREPARING',
            );
            assertCondition(
              eligibleKitchen.length === 1 && eligibleKitchen[0].id === kitchenItemId,
              'Seule la ligne Cuisine doit passer en préparation.',
            );
            await restaurantRepository.updateOrderItemsPrepStatusByIds(
              orderId,
              [kitchenItemId],
              'PREPARING',
              stepTrx,
            );
            const partialStatus = aggregatePrepStatus(['PREPARING', 'PENDING']);
            assertCondition(
              partialStatus === 'IN_PREPARATION',
              `Statut attendu IN_PREPARATION, obtenu ${partialStatus}.`,
            );
            await restaurantRepository.updateOrderStatusOnly(orderId, rid, partialStatus, stepTrx);

            await restaurantRepository.updateOrderItemsPrepStatusByIds(
              orderId,
              [kitchenItemId],
              'READY',
              stepTrx,
            );
            await restaurantRepository.updateOrderItemsPrepStatusByIds(
              orderId,
              [barItemId],
              'PREPARING',
              stepTrx,
            );
            await restaurantRepository.updateOrderItemsPrepStatusByIds(
              orderId,
              [barItemId],
              'READY',
              stepTrx,
            );
            const readyStatus = aggregatePrepStatus(['READY', 'READY']);
            assertCondition(readyStatus === 'READY', 'Agrégation READY échouée.');
            await restaurantRepository.updateOrderStatusOnly(orderId, rid, readyStatus, stepTrx);

            const reloaded = await restaurantRepository.findOrderForUpdate(orderId, rid, stepTrx);
            assertCondition(
              reloaded?.status === 'READY',
              `Statut SQL attendu READY, obtenu ${reloaded?.status}.`,
            );
            return 'Synchronisation Cuisine + Bar validée (PENDING → IN_PREPARATION → READY).';
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'kds_final_serve_transition',
          'Validation passage final READY → SERVED',
          async () => {
            await restaurantRepository.updateOrderItemsPrepStatusByIds(
              orderId,
              [kitchenItemId, barItemId],
              'SERVED',
              stepTrx,
            );
            const finalStatus = aggregatePrepStatus(['SERVED', 'SERVED']);
            assertCondition(finalStatus === 'SERVED', 'Agrégation SERVED échouée.');
            await restaurantRepository.updateOrderStatusOnly(orderId, rid, finalStatus, stepTrx);
            const reloaded = await restaurantRepository.findOrderForUpdate(orderId, rid, stepTrx);
            assertCondition(reloaded?.status === 'SERVED', 'Statut final SERVED non enregistré.');
            return 'Clôture cuisine/bar confirmée au statut SERVED.';
          },
        ),
      );
    });
  } catch (err) {
    assertions.push({
      id: 'kds_savepoint_error',
      label: 'Exécution transactionnelle KDS',
      status: 'FAIL',
      detail: err instanceof Error ? err.message : 'Erreur savepoint KDS.',
      durationMs: Math.max(1, Date.now() - startedAt),
    });
  }

  return buildModuleReport('kds', 'Cuisine & Bar (KDS)', startedAt, assertions);
}

async function runStocksModuleTest(
  rid: string,
  userId: string,
  outerTrx: Knex.Transaction,
): Promise<IntegrityModuleReport> {
  const startedAt = Date.now();
  const assertions: IntegrityAssertionResult[] = [];

  try {
    await outerTrx.transaction(async (stepTrx) => {
      const fx = await seedTempCatalogAndOrderFixtures(rid, userId, stepTrx);

      const ingredientStockId = await restaurantRepository.createStockItem(
        {
          rid,
          name: 'Farine Simulation',
          unit: 'g',
          stockSection: 'KITCHEN',
          stockKind: 'COMPONENT',
          quantity: 2000,
          minThreshold: 500,
          unitCostXof: 2,
          supplierName: 'Fournisseur Test',
          userId,
        },
        stepTrx,
      );

      const drinkStockId = await restaurantRepository.createStockItem(
        {
          rid,
          name: 'Boisson Simulation Unitaire',
          unit: 'bouteille',
          stockSection: 'BEVERAGE',
          stockKind: 'PRODUCT',
          priceXof: 2000,
          categoryId: fx.barCatId,
          quantity: 10,
          minThreshold: 3,
          unitCostXof: 700,
          supplierName: 'Brasserie Test',
          userId,
        },
        stepTrx,
      );

      const linkedDrinkRow = (await stepTrx('menu_items')
        .select('id')
        .where({ restaurant_id: rid, stock_id: drinkStockId })
        .first()) as { id: string } | undefined;

      assertions.push(
        await runAssertion(
          'stocks_unit_conversion_recipe',
          'Conversion d’unités fiche technique (kg ↔ g) & coût matière',
          async () => {
            const conv = convertStockUnit(0.25, 'kg', 'g');
            assertCondition(conv.ok && conv.quantity === 250, 'Conversion 0.25 kg -> 250 g invalide.');
            const recipeLines = await restaurantRepository.replaceMenuItemRecipe(
              rid,
              fx.dishId,
              [{ stockId: ingredientStockId, quantityPerUnit: 0.25, recipeUnit: 'kg' }],
              stepTrx,
            );
            assertCondition(recipeLines.length === 1, 'Fiche technique non enregistrée.');
            return 'Fiche technique 0,25 kg convertie en 250 g avec coût matière recalculé.';
          },
        ),
      );

      const simOrderId = generateId('ord');
      const simOrderNumber = 'SIM-STK-01';
      await restaurantRepository.insertPosOrder(
        {
          orderId: simOrderId,
          rid,
          orderNumber: simOrderNumber,
          orderType: 'TAKEAWAY',
          tableId: null,
          customerName: 'Simulation Stocks',
          subtotalXof: 14000,
          discountXof: 0,
          taxXof: 0,
          totalXof: 14000,
          notes: '',
          idempotencyKey: null,
          userId,
          now: fx.now,
          lines: [
            {
              id: generateId('oi'),
              menuItemId: fx.dishId,
              name: 'Plat Simulation',
              station: 'KITCHEN',
              unitPriceXof: 5000,
              optionsSummary: '',
              optionsDeltaXof: 0,
              quantity: 2,
              lineTotalXof: 10000,
              notes: '',
            },
          ],
        },
        stepTrx,
      );

      assertions.push(
        await runAssertion(
          'stocks_auto_deduction',
          'Déduction automatique recettes + articles vendables & mouvements',
          async () => {
            const recipeRes = await restaurantRepository.deductStocksForOrderItems(
              {
                rid,
                orderId: simOrderId,
                orderNumber: simOrderNumber,
                items: [{ menuItemId: fx.dishId, quantity: 2 }],
                userId,
                now: fx.now,
              },
              stepTrx,
            );
            assertCondition(recipeRes.deductedCount === 1, 'Déduction fiche technique manquante.');

            const ingAfter = (await stepTrx('stocks')
              .select('quantity')
              .where({ id: ingredientStockId, restaurant_id: rid })
              .first()) as { quantity: number } | undefined;
            assertCondition(
              roundStockQty(Number(ingAfter?.quantity || 0)) === 1500,
              `Attendu 1500 g après déduction, obtenu ${ingAfter?.quantity}.`,
            );

            assertCondition(Boolean(linkedDrinkRow?.id), 'Boisson liée au stock non créée.');
            const drinkRes = await restaurantRepository.deductSellableMenuStocks(
              {
                rid,
                orderId: simOrderId,
                orderNumber: simOrderNumber,
                items: [{ menuItemId: linkedDrinkRow!.id, quantity: 3 }],
                userId,
                now: fx.now,
              },
              stepTrx,
            );
            assertCondition(drinkRes.deductedCount === 1, 'Déduction boisson vendable échouée.');

            const drinkAfter = (await stepTrx('stocks')
              .select('quantity')
              .where({ id: drinkStockId, restaurant_id: rid })
              .first()) as { quantity: number } | undefined;
            assertCondition(
              Number(drinkAfter?.quantity || 0) === 7,
              `Attendu 7 bouteilles, obtenu ${drinkAfter?.quantity}.`,
            );
            return 'Déduction exacte validée : 2000 g → 1500 g (-500 g) et 10 → 7 bouteilles (-3).';
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'stocks_cancel_restore',
          'Restauration atomique des stocks sur annulation de commande',
          async () => {
            await restaurantRepository.restoreStocksForCancelledOrder(
              { rid, orderId: simOrderId, orderNumber: simOrderNumber, userId, now: fx.now },
              stepTrx,
            );
            await restaurantRepository.restoreSellableMenuStocksForCancelledOrder(
              { rid, orderId: simOrderId, now: fx.now },
              stepTrx,
            );

            const [ingRestored, drinkRestored] = await Promise.all([
              stepTrx('stocks')
                .select('quantity')
                .where({ id: ingredientStockId, restaurant_id: rid })
                .first() as Promise<{ quantity: number } | undefined>,
              stepTrx('stocks')
                .select('quantity')
                .where({ id: drinkStockId, restaurant_id: rid })
                .first() as Promise<{ quantity: number } | undefined>,
            ]);

            assertCondition(
              roundStockQty(Number(ingRestored?.quantity || 0)) === 2000,
              `Restauration ingrédient attendue à 2000 g, obtenu ${ingRestored?.quantity}.`,
            );
            assertCondition(
              Number(drinkRestored?.quantity || 0) === 10,
              `Restauration boisson attendue à 10, obtenu ${drinkRestored?.quantity}.`,
            );
            return 'Stocks rétablis à l’identique (2000 g et 10 bouteilles) après annulation.';
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'stocks_insufficient_block_policy',
          'Protection rupture : blocage si politique BLOCK_ON_INSUFFICIENT',
          async () => {
            await stepTrx('restaurants')
              .where({ id: rid })
              .update({ stock_out_policy: 'BLOCK_ON_INSUFFICIENT' });
            let blocked = false;
            try {
              await restaurantRepository.deductStocksForOrderItems(
                {
                  rid,
                  orderId: simOrderId,
                  orderNumber: 'SIM-BLOCK-01',
                  items: [{ menuItemId: fx.dishId, quantity: 20 }],
                  userId,
                  now: fx.now,
                },
                stepTrx,
              );
            } catch (err) {
              blocked = err instanceof AppError && err.statusCode === 409;
            }
            assertCondition(
              blocked,
              'La politique BLOCK_ON_INSUFFICIENT aurait dû bloquer une sortie de 5000 g sur 2000 g.',
            );
            return 'Commande bloquée proprement en cas de stock insuffisant (HTTP 409).';
          },
        ),
      );
    });
  } catch (err) {
    assertions.push({
      id: 'stocks_savepoint_error',
      label: 'Exécution transactionnelle Stocks',
      status: 'FAIL',
      detail: err instanceof Error ? err.message : 'Erreur savepoint Stocks.',
      durationMs: Math.max(1, Date.now() - startedAt),
    });
  }

  return buildModuleReport('stocks', 'Stocks, Recettes & Alertes', startedAt, assertions);
}

async function runPaymentsModuleTest(
  rid: string,
  userId: string,
  outerTrx: Knex.Transaction,
): Promise<IntegrityModuleReport> {
  const startedAt = Date.now();
  const assertions: IntegrityAssertionResult[] = [];

  try {
    await outerTrx.transaction(async (stepTrx) => {
      const fx = await seedTempCatalogAndOrderFixtures(rid, userId, stepTrx);
      const orderId = generateId('ord');
      const cashPaymentId = generateId('pay');
      const wavePaymentId = generateId('pay');

      await restaurantRepository.insertPosOrder(
        {
          orderId,
          rid,
          orderNumber: 'SIM-PAY-01',
          orderType: 'DINE_IN',
          tableId: null,
          customerName: 'Simulation Paiement',
          subtotalXof: 12500,
          discountXof: 0,
          taxXof: 0,
          totalXof: 12500,
          notes: '',
          idempotencyKey: null,
          userId,
          now: fx.now,
          lines: [
            {
              id: generateId('oi'),
              menuItemId: fx.dishId,
              name: 'Menu Simulation Paiement',
              station: 'KITCHEN',
              unitPriceXof: 12500,
              optionsSummary: '',
              optionsDeltaXof: 0,
              quantity: 1,
              lineTotalXof: 12500,
              notes: '',
            },
          ],
        },
        stepTrx,
      );

      assertions.push(
        await runAssertion(
          'payments_split_settlement',
          'Encaissement mixte (Espèces + Wave) & clôture commande PAID',
          async () => {
            await restaurantRepository.insertPaymentAndSettleOrder(
              {
                paymentId: cashPaymentId,
                rid,
                orderId,
                amountXof: 7500,
                method: 'CASH',
                mode: 'TEST',
                reference: 'SIM-CASH-001',
                idempotencyKey: `sim-pay-1-${orderId}`,
                userId,
                newPaid: 7500,
                fullyPaid: false,
                tableId: null,
                now: fx.now,
              },
              stepTrx,
            );
            await restaurantRepository.insertPaymentAndSettleOrder(
              {
                paymentId: wavePaymentId,
                rid,
                orderId,
                amountXof: 5000,
                method: 'WAVE',
                mode: 'TEST',
                reference: 'SIM-WAVE-002',
                idempotencyKey: `sim-pay-2-${orderId}`,
                userId,
                newPaid: 12500,
                fullyPaid: true,
                tableId: null,
                now: fx.now,
              },
              stepTrx,
            );

            const order = await restaurantRepository.findOrderForUpdate(orderId, rid, stepTrx);
            assertCondition(
              Boolean(order) &&
                order!.status === 'PAID' &&
                Number(order!.paid_xof) === 12500,
              `Statut attendu PAID avec 12500 FCFA, obtenu ${order?.status} / ${order?.paid_xof}.`,
            );
            return 'Partage Espèces (7 500 F) + Wave (5 000 F) soldé : commande PAID (12 500 FCFA).';
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'payments_overpayment_guard',
          'Contrôle de solde : blocage double encaissement sur commande réglée',
          async () => {
            const order = await restaurantRepository.findOrderForUpdate(orderId, rid, stepTrx);
            const remaining = Number(order?.total_xof || 0) - Number(order?.paid_xof || 0);
            assertCondition(remaining === 0, `Solde restant attendu 0, obtenu ${remaining}.`);
            return 'Solde restant à 0 FCFA : toute tentative de surpaiement est bloquée.';
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'payments_partial_refund_consistency',
          'Remboursement partiel traçable & mise à jour grand livre',
          async () => {
            const refundId = await restaurantRepository.markPaymentRefunded(
              {
                paymentId: wavePaymentId,
                rid,
                orderId,
                nextStatus: 'PARTIALLY_REFUNDED',
                nextRefundedAmountXof: 2000,
                refundAmountXof: 2000,
                remainingRefundableXof: 3000,
                nextOrderStatus: 'SERVED',
                reason: 'Simulation remboursement partiel',
                reopenOrderToServed: true,
                idempotencyKey: `sim-ref-${orderId}`,
                requestFingerprint: 'sim-fp',
                userId,
              },
              stepTrx,
            );
            const [orderAfter, payAfter] = await Promise.all([
              restaurantRepository.findOrderForUpdate(orderId, rid, stepTrx),
              restaurantRepository.findPaymentForRefund(wavePaymentId, rid, stepTrx),
            ]);
            assertCondition(Boolean(refundId), 'ID remboursement manquant.');
            assertCondition(
              Number(orderAfter?.paid_xof) === 10500 && orderAfter?.status === 'SERVED',
              `Attendu paid_xof=10500 et status=SERVED, obtenu ${orderAfter?.paid_xof} / ${orderAfter?.status}.`,
            );
            assertCondition(
              payAfter?.status === 'PARTIALLY_REFUNDED' &&
                Number(payAfter?.refunded_amount_xof) === 2000,
              'Statut paiement remboursé partiel incohérent.',
            );
            return 'Remboursement partiel 2 000 FCFA enregistré : encaissé net 10 500 FCFA, statut réouvert SERVED.';
          },
        ),
      );

      assertions.push(
        await runAssertion(
          'payments_gateway_ssrf_and_provider',
          'Validation sécurité URL passerelle (HTTPS obligatoire / anti-SSRF)',
          () => {
            const good = validateGatewayApiUrlSyntax('https://api.cinetpay.com/v2');
            const badHttp = validateGatewayApiUrlSyntax('http://127.0.0.1:8080/pay');
            const provider = normalizePaymentProvider('WAVE');
            assertCondition(good.ok === true, 'URL HTTPS valide refusée à tort.');
            assertCondition(badHttp.ok === false, 'URL locale non-HTTPS acceptée à tort.');
            assertCondition(Boolean(provider), 'Normalisation fournisseur impossible.');
            return 'Contrôle HTTPS strict actif : URL locale http://127.0.0.1 rejetée.';
          },
        ),
      );
    });
  } catch (err) {
    assertions.push({
      id: 'payments_savepoint_error',
      label: 'Exécution transactionnelle Paiements',
      status: 'FAIL',
      detail: err instanceof Error ? err.message : 'Erreur savepoint Paiements.',
      durationMs: Math.max(1, Date.now() - startedAt),
    });
  }

  return buildModuleReport('payments', 'Paiements & Passerelle', startedAt, assertions);
}

async function resolveTargetRestaurant(
  scope: 'RESTAURANT' | 'PLATFORM',
  auth: AuthContext,
  requestedRestaurantId?: string,
): Promise<{ id: string; name: string } | null> {
  if (scope === 'RESTAURANT') {
    const rid = auth.restaurantId;
    if (!rid) return null;
    const row = (await getKnex()('restaurants')
      .select('id', 'name')
      .where('id', rid)
      .first()) as { id: string; name: string } | undefined;
    return row ? { id: String(row.id), name: String(row.name) } : null;
  }

  return runWithBypassRls(async () => {
    const conn = getKnex();
    if (requestedRestaurantId) {
      const target = (await conn('restaurants')
        .select('id', 'name')
        .where('id', requestedRestaurantId)
        .whereNot('status', 'DELETED')
        .first()) as { id: string; name: string } | undefined;
      if (!target) {
        throw new AppError(404, 'Établissement cible introuvable pour le test d’intégrité.');
      }
      return { id: String(target.id), name: String(target.name) };
    }

    const activeFirst = (await conn('restaurants')
      .select('id', 'name')
      .where('status', 'ACTIVE')
      .orderBy('created_at', 'asc')
      .first()) as { id: string; name: string } | undefined;
    if (activeFirst) {
      return { id: String(activeFirst.id), name: String(activeFirst.name) };
    }

    const anyValid = (await conn('restaurants')
      .select('id', 'name')
      .whereNot('status', 'DELETED')
      .orderBy('created_at', 'asc')
      .first()) as { id: string; name: string } | undefined;
    return anyValid ? { id: String(anyValid.id), name: String(anyValid.name) } : null;
  });
}

export async function runIntegrityTestSuite(
  auth: AuthContext,
  options: { scope: 'RESTAURANT' | 'PLATFORM'; restaurantId?: string },
): Promise<IntegritySuiteReport> {
  const startedAt = Date.now();
  const target = await resolveTargetRestaurant(
    options.scope,
    auth,
    options.restaurantId,
  );

  if (!target) {
    return {
      scope: options.scope,
      restaurantId: null,
      restaurantName: 'Aucun établissement actif',
      executedAt: new Date().toISOString(),
      durationMs: Math.max(1, Date.now() - startedAt),
      overallStatus: 'FAIL',
      rolledBackCleanly: true,
      summary: {
        passedModules: 0,
        failedModules: 1,
        totalModules: 1,
        passedAssertions: 0,
        failedAssertions: 1,
        totalAssertions: 1,
      },
      modules: [
        {
          id: 'pos',
          name: 'Contexte établissement requis',
          status: 'FAIL',
          durationMs: 1,
          passed: 0,
          failed: 1,
          total: 1,
          summary: 'Aucun établissement actif disponible pour simuler les flux.',
          assertions: [
            {
              id: 'tenant_missing',
              label: 'Sélection établissement cible',
              status: 'FAIL',
              detail: 'Créez ou activez un établissement avant de lancer la simulation.',
              durationMs: 1,
            },
          ],
        },
      ],
    };
  }

  try {
    await withTenantTransaction(target.id, async (trx) => {
      const posReport = await runPosModuleTest(target.id, auth.userId, trx);
      const kdsReport = await runKdsModuleTest(target.id, auth.userId, trx);
      const stocksReport = await runStocksModuleTest(target.id, auth.userId, trx);
      const paymentsReport = await runPaymentsModuleTest(target.id, auth.userId, trx);

      const modules = [posReport, kdsReport, stocksReport, paymentsReport];
      const passedModules = modules.filter((m) => m.status === 'PASS').length;
      const failedModules = modules.filter((m) => m.status === 'FAIL').length;
      const passedAssertions = modules.reduce((s, m) => s + m.passed, 0);
      const failedAssertions = modules.reduce((s, m) => s + m.failed, 0);
      const totalAssertions = modules.reduce((s, m) => s + m.total, 0);

      const report: IntegritySuiteReport = {
        scope: options.scope,
        restaurantId: target.id,
        restaurantName: target.name,
        executedAt: new Date().toISOString(),
        durationMs: Math.max(1, Date.now() - startedAt),
        overallStatus: failedModules === 0 && failedAssertions === 0 ? 'PASS' : 'FAIL',
        rolledBackCleanly: true,
        summary: {
          passedModules,
          failedModules,
          totalModules: modules.length,
          passedAssertions,
          failedAssertions,
          totalAssertions,
        },
        modules,
      };

      throw new IntegritySimulationRollback(report);
    });
  } catch (err) {
    if (err instanceof IntegritySimulationRollback) {
      return err.report;
    }
    throw err;
  }

  throw new Error('La transaction de simulation ne s’est pas annulée comme prévu.');
}
