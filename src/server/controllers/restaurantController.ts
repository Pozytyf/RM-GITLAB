import type { Request, Response } from 'express';
import { setAuthCookie } from '../auth.ts';
import { hasPermission } from '../rbac.ts';
import { resolveSafeBaseUrl } from './authController.ts';
import { authService } from '../services/authService.ts';
import { restaurantService } from '../services/restaurantService.ts';
import { handleControllerError } from '../services/errors.ts';

export const restaurantController = {
  async getDashboard(req: Request, res: Response) {
    try {
      const data = await restaurantService.getDashboard(req.auth!);
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement dashboard.');
    }
  },

  async getMenu(req: Request, res: Response) {
    try {
      const menu = await restaurantService.getMenu(req.auth!);
      res.json(menu);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement menu.');
    }
  },

  async createCategory(req: Request, res: Response) {
    try {
      const category = await restaurantService.createCategory(
        req.auth!.restaurantId!,
        req.body || {},
      );
      res.status(201).json({ category });
    } catch (err) {
      handleControllerError(res, err, 'Erreur création catégorie.');
    }
  },

  async updateCategory(req: Request, res: Response) {
    try {
      await restaurantService.updateCategory(
        req.auth!.restaurantId!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour catégorie.');
    }
  },

  async deleteCategory(req: Request, res: Response) {
    try {
      await restaurantService.deleteCategory(req.auth!, String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur suppression catégorie.');
    }
  },

  async createMenuItem(req: Request, res: Response) {
    try {
      const id = await restaurantService.createMenuItem(req.auth!, req.body || {});
      res.status(201).json({ id });
    } catch (err) {
      handleControllerError(res, err, 'Erreur création article.');
    }
  },

  async addMenuItemStock(req: Request, res: Response) {
    try {
      const result = await restaurantService.addMenuItemStock(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur réapprovisionnement article.');
    }
  },

  async adjustMenuItemStock(req: Request, res: Response) {
    try {
      const result = await restaurantService.adjustMenuItemStock(req.auth!, String(req.params.id), req.body || {});
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur ajustement stock article.');
    }
  },

  async updateMenuItem(req: Request, res: Response) {
    try {
      await restaurantService.updateMenuItem(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour article.');
    }
  },

  async deleteMenuItem(req: Request, res: Response) {
    try {
      await restaurantService.deleteMenuItem(req.auth!, String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur suppression article.');
    }
  },

  async getRecipes(req: Request, res: Response) {
    try {
      const menuItemId =
        typeof req.query.menuItemId === 'string' ? req.query.menuItemId : undefined;
      const recipes = await restaurantService.getRecipes(
        req.auth!.restaurantId!,
        menuItemId,
      );
      res.json({ recipes });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement fiches techniques.');
    }
  },

  async updateMenuItemRecipe(req: Request, res: Response) {
    try {
      const recipes = await restaurantService.updateMenuItemRecipe(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ recipes });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour fiche technique.');
    }
  },

  async getOrders(req: Request, res: Response) {
    try {
      const result = await restaurantService.getOrders(req.auth!, {
        page: req.query.page,
        limit: req.query.limit,
        status: req.query.status,
        orderType: req.query.orderType,
        tableId: req.query.tableId,
        search: req.query.search ?? req.query.q,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        sortBy: req.query.sortBy,
        sortDir: req.query.sortDir,
      });
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement commandes.');
    }
  },

  async createPosOrder(req: Request, res: Response) {
    try {
      const offlineOriginHeader = String(req.headers['x-offline-origin'] || '').trim();
      const offlineMeta =
        offlineOriginHeader === 'pos-queue'
          ? {
              origin: 'pos-queue' as const,
              createdAt: String(req.headers['x-offline-created-at'] || '').slice(0, 64),
              localRef: String(req.headers['x-offline-ref'] || '').slice(0, 64),
            }
          : undefined;
      const result = await restaurantService.createPosOrder(
        req.auth!,
        req.body || {},
        offlineMeta,
      );
      if (result.deduplicated) {
        res.status(200).json({ order: result.order, deduplicated: true });
        return;
      }
      res.status(201).json({ order: result.order });
    } catch (err) {
      handleControllerError(res, err, 'Erreur création commande.');
    }
  },

  async updateOrderPrepStatus(req: Request, res: Response) {
    try {
      const result = await restaurantService.updateOrderPrepStatus(
        req.auth!, String(req.params.id), req.body?.prepStatus, req.body?.station,
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour globale de préparation.');
    }
  },

  async updateOrderItemPrepStatus(req: Request, res: Response) {
    try {
      const result = await restaurantService.updateOrderItemPrepStatus(
        req.auth!,
        String(req.params.id),
        String(req.params.itemId),
        req.body?.prepStatus,
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour préparation article.');
    }
  },

  async updateOrderStatus(req: Request, res: Response) {
    try {
      await restaurantService.updateOrderStatus(
        req.auth!,
        String(req.params.id),
        req.body?.status,
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour commande.');
    }
  },

  async getPayments(req: Request, res: Response) {
    try {
      const result = await restaurantService.getPayments(req.auth!.restaurantId!, {
        page: req.query.page,
        limit: req.query.limit,
        status: req.query.status,
        method: req.query.method,
        search: req.query.search ?? req.query.q,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        sortBy: req.query.sortBy,
        sortDir: req.query.sortDir,
      });
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement paiements.');
    }
  },

  async payOrder(req: Request, res: Response) {
    try {
      const offlineOriginHeader = String(req.headers['x-offline-origin'] || '').trim();
      const offlineMeta =
        offlineOriginHeader === 'pos-queue'
          ? {
              origin: 'pos-queue' as const,
              createdAt: String(req.headers['x-offline-created-at'] || '').slice(0, 64),
              localRef: String(req.headers['x-offline-ref'] || '').slice(0, 64),
            }
          : undefined;
      const result = await restaurantService.payOrder(
        req.auth!,
        String(req.params.id),
        req.body || {},
        offlineMeta,
      );
      if (result.deduplicated) {
        res.status(200).json({
          payment: result.payment,
          payments: result.payments,
          fullyPaid: result.fullyPaid,
          deduplicated: true,
        });
        return;
      }
      const isFullyPaid = Boolean(
        result.payments?.some((p: { fullyPaid?: boolean }) => p.fullyPaid) ??
          (result.payment as { fullyPaid?: boolean } | undefined)?.fullyPaid,
      );
      res.status(201).json({
        payment: result.payment,
        payments: result.payments,
        fullyPaid: isFullyPaid,
        pointsEarned: result.pointsEarned ?? 0,
      });
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors de l’encaissement.');
    }
  },

  async refundPayment(req: Request, res: Response) {
    try {
      const result = await restaurantService.refundPayment(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true, ...result });
    } catch (err) {
      handleControllerError(res, err, 'Erreur remboursement.');
    }
  },

  async getTables(req: Request, res: Response) {
    try {
      const rid = req.auth!.restaurantId!;
      const canReadQr =
        req.auth!.permissions.includes('qr:read') ||
        req.auth!.permissions.includes('superadmin:all');
      const [tables, unassignedQrCodes] = await Promise.all([
        restaurantService.getTables(rid),
        canReadQr ? restaurantService.getUnassignedQrCodes(rid) : Promise.resolve([]),
      ]);
      const visibleTables = canReadQr
        ? tables
        : tables.map(({ qrToken: _qrToken, ...table }) => table);
      res.json({ tables: visibleTables, unassignedQrCodes });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement tables.');
    }
  },

  async createUnassignedQrCode(req: Request, res: Response) {
    try {
      const result = await restaurantService.createUnassignedQrCode(req.auth!);
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur création QR code.');
    }
  },

  async assignQrToTable(req: Request, res: Response) {
    try {
      const result = await restaurantService.assignQrToTable(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur affectation QR code.');
    }
  },

  async getSpaces(req: Request, res: Response) { try { res.json(await restaurantService.getSpaces(req.auth!.restaurantId!)); } catch (err) { handleControllerError(res, err, 'Erreur chargement des espaces.'); } },
  async createSpace(req: Request, res: Response) { try { res.status(201).json(await restaurantService.createSpace(req.auth!, req.body || {})); } catch (err) { handleControllerError(res, err, 'Erreur création espace.'); } },
  async updateSpace(req: Request, res: Response) { try { await restaurantService.updateSpace(req.auth!, String(req.params.id), req.body || {}); res.json({ ok: true }); } catch (err) { handleControllerError(res, err, 'Erreur modification espace.'); } },
  async deleteSpace(req: Request, res: Response) { try { await restaurantService.deleteSpace(req.auth!, String(req.params.id)); res.json({ ok: true }); } catch (err) { handleControllerError(res, err, 'Erreur suppression espace.'); } },

  async createTable(req: Request, res: Response) {
    try {
      const result = await restaurantService.createTable(
        req.auth!.restaurantId!,
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur création table.');
    }
  },

  async updateTable(req: Request, res: Response) {
    try {
      await restaurantService.updateTable(
        req.auth!.restaurantId!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur modification table.');
    }
  },

  async deleteTable(req: Request, res: Response) {
    try {
      await restaurantService.deleteTable(req.auth!, String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur suppression table.');
    }
  },

  async transferTable(req: Request, res: Response) {
    try {
      await restaurantService.transferTable(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur transfert de table.');
    }
  },

  async mergeTables(req: Request, res: Response) {
    try {
      await restaurantService.mergeTables(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur fusion de tables.');
    }
  },

  async updateTableStatus(req: Request, res: Response) {
    try {
      await restaurantService.updateTableStatus(
        req.auth!.restaurantId!,
        String(req.params.id),
        req.body?.status,
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour table.');
    }
  },

  async regenerateTableQr(req: Request, res: Response) {
    try {
      const result = await restaurantService.regenerateTableQr(
        req.auth!,
        String(req.params.id),
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur régénération QR.');
    }
  },

  async getStocks(req: Request, res: Response) {
    try {
      const data = await restaurantService.getStocks(req.auth!.restaurantId!);
      const canReadCosts = req.auth!.permissions.includes('stocks:write');
      res.json({
        ...data,
        stocks: canReadCosts
          ? data.stocks
          : data.stocks.map((stock) => ({
              ...stock,
              unitCostXof: 0,
              supplierName: '',
            })),
      });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement stocks.');
    }
  },

  async createStockItem(req: Request, res: Response) {
    try {
      const id = await restaurantService.createStockItem(
        req.auth!,
        req.body || {},
      );
      res.status(201).json({ id });
    } catch (err) {
      handleControllerError(res, err, 'Erreur ajout ingrédient.');
    }
  },

  async updateStockItem(req: Request, res: Response) {
    try {
      const result = await restaurantService.updateStockItem(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur modification ingrédient.');
    }
  },

  async deleteStockItem(req: Request, res: Response) {
    try {
      await restaurantService.deleteStockItem(req.auth!, String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur suppression ingrédient.');
    }
  },

  async getPurchaseOrders(req: Request, res: Response) {
    try {
      const purchaseOrders = await restaurantService.getPurchaseOrders(
        req.auth!.restaurantId!,
      );
      res.json({ purchaseOrders });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement bons de commande.');
    }
  },

  async createPurchaseOrder(req: Request, res: Response) {
    try {
      const result = await restaurantService.createPurchaseOrder(
        req.auth!,
        req.body || {},
      );
      res.status(201).json({ purchaseOrder: result });
    } catch (err) {
      handleControllerError(res, err, 'Erreur création bon de commande.');
    }
  },

  async updatePurchaseOrderStatus(req: Request, res: Response) {
    try {
      await restaurantService.updatePurchaseOrderStatus(
        req.auth!,
        String(req.params.id),
        req.body?.status,
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour bon de commande.');
    }
  },

  async reportManualStockDecrease(req: Request, res: Response) {
    try {
      const result = await restaurantService.reportManualStockDecrease(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur signalement baisse de composant.');
    }
  },

  async moveStock(req: Request, res: Response) {
    try {
      const result = await restaurantService.moveStock(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur mouvement stock.');
    }
  },

  async transferKitchenStock(req: Request, res: Response) {
    try {
      const result = await restaurantService.transferKitchenStock(
        req.auth!,
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur transfert stock cuisine.');
    }
  },

  async listRawStockCategories(req: Request, res: Response) {
    try {
      const rawCategories = await restaurantService.listRawStockCategories(
        req.auth!.restaurantId!,
      );
      res.json({ rawCategories });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement catégories de stock brut.');
    }
  },

  async createRawStockCategory(req: Request, res: Response) {
    try {
      const result = await restaurantService.createRawStockCategory(
        req.auth!,
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur création catégorie de stock brut.');
    }
  },

  async deleteRawStockCategory(req: Request, res: Response) {
    try {
      const result = await restaurantService.deleteRawStockCategory(
        req.auth!,
        String(req.params.id),
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur suppression catégorie de stock brut.');
    }
  },

  async listStockControlSessions(req: Request, res: Response) {
    try {
      const data = await restaurantService.listStockControlSessions(
        req.auth!.restaurantId!,
      );
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement sessions de contrôle de stock.');
    }
  },

  async openStockControlSession(req: Request, res: Response) {
    try {
      const result = await restaurantService.openStockControlSession(
        req.auth!,
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur ouverture session de contrôle de stock.');
    }
  },

  async importToStockControlSession(req: Request, res: Response) {
    try {
      const result = await restaurantService.importToStockControlSession(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur import vers session de contrôle.');
    }
  },

  async closeStockControlSession(req: Request, res: Response) {
    try {
      const result = await restaurantService.closeStockControlSession(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur clôture session de contrôle de stock.');
    }
  },

  async getStockAlertConfig(req: Request, res: Response) {
    try {
      const data = await restaurantService.getStockAlertConfig(
        req.auth!.restaurantId!,
      );
      res.json(data);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur chargement configuration alertes stock.',
      );
    }
  },

  async updateStockAlertConfig(req: Request, res: Response) {
    try {
      const settings = await restaurantService.updateStockAlertConfig(
        req.auth!,
        req.body || {},
      );
      res.json({ settings });
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur mise à jour configuration alertes stock.',
      );
    }
  },

  async triggerManualStockAlert(req: Request, res: Response) {
    try {
      const result = await restaurantService.triggerManualStockAlert(
        req.auth!,
        String(req.params.id),
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur envoi alerte stock.');
    }
  },

  async testStockAlertEmail(req: Request, res: Response) {
    try {
      const result = await restaurantService.testStockAlertEmail(req.auth!);
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur test SMTP.');
    }
  },

  async dispatchCriticalStockAlerts(req: Request, res: Response) {
    try {
      const result = await restaurantService.dispatchCriticalStocksSummary(
        req.auth!,
      );
      res.json(result);
    } catch (err) {
      handleControllerError(
        res,
        err,
        'Erreur envoi bilan critique des stocks.',
      );
    }
  },

  async getNotifications(req: Request, res: Response) {
    try {
      const data = await restaurantService.getNotifications(req.auth!);
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement notifications.');
    }
  },

  async markNotificationsRead(req: Request, res: Response) {
    try {
      await restaurantService.markNotificationsRead(req.auth!, req.body || {});
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour notifications.');
    }
  },

  async getStaff(req: Request, res: Response) {
    try {
      const data = await restaurantService.getStaff(req.auth!.restaurantId!);
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement équipe.');
    }
  },

  async getPinDirectory(req: Request, res: Response) {
    try {
      const directory = await restaurantService.getPinDirectory(
        req.auth!.restaurantId!,
      );
      res.json({ directory });
    } catch (err) {
      handleControllerError(res, err, 'Erreur annuaire PIN.');
    }
  },

  async getPosPinOperators(req: Request, res: Response) {
    try {
      const operators = await restaurantService.getPosPinOperators(
        req.auth!.restaurantId!,
      );
      res.json({ operators });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement opérateurs POS.');
    }
  },

  async posPinSwitch(req: Request, res: Response) {
    try {
      const userAgent = String(req.headers['user-agent'] || '');
      const result = await authService.pinLogin(
        req.body || {},
        userAgent,
        req.auth!.restaurantId!,
        { allowedRoles: ['WAITER', 'CASHIER'] },
      );
      setAuthCookie(req, res, result.token);
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur bascule rapide POS par code PIN.');
    }
  },

  async createStaff(req: Request, res: Response) {
    try {
      const result = await restaurantService.createStaff(
        req.auth!,
        req.body || {},
        resolveSafeBaseUrl(req),
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur création employé.');
    }
  },

  async resendStaffInvite(req: Request, res: Response) {
    try {
      const result = await restaurantService.resendStaffInvite(
        req.auth!,
        String(req.params.memberId),
        resolveSafeBaseUrl(req),
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur renvoi invitation employé.');
    }
  },

  async updateStaff(req: Request, res: Response) {
    try {
      await restaurantService.updateStaff(
        req.auth!,
        String(req.params.memberId),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour employé.');
    }
  },

  async deleteStaff(req: Request, res: Response) {
    try {
      await restaurantService.deleteStaff(req.auth!, String(req.params.memberId));
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur suppression employé.');
    }
  },

  async getCustomers(req: Request, res: Response) {
    try {
      const customers = await restaurantService.getCustomers(req.auth!.restaurantId!);
      res.json({ customers });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement clients.');
    }
  },

  async createCustomer(req: Request, res: Response) {
    try {
      const id = await restaurantService.createCustomer(
        req.auth!.restaurantId!,
        req.body || {},
      );
      res.status(201).json({ id });
    } catch (err) {
      handleControllerError(res, err, 'Erreur création client.');
    }
  },

  async updateCustomer(req: Request, res: Response) {
    try {
      await restaurantService.updateCustomer(
        req.auth!.restaurantId!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour client.');
    }
  },

  async deleteCustomer(req: Request, res: Response) {
    try {
      await restaurantService.deleteCustomer(req.auth!, String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur suppression client.');
    }
  },

  async getReservations(req: Request, res: Response) {
    try {
      const reservations = await restaurantService.getReservations(
        req.auth!.restaurantId!,
        {
          date: req.query.date,
          status: req.query.status,
        },
      );
      res.json({ reservations });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement réservations.');
    }
  },

  async createReservation(req: Request, res: Response) {
    try {
      const result = await restaurantService.createReservation(
        req.auth!.restaurantId!,
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur création réservation.');
    }
  },

  async updateReservationStatus(req: Request, res: Response) {
    try {
      await restaurantService.updateReservationStatus(
        req.auth!.restaurantId!,
        String(req.params.id),
        req.body?.status,
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour réservation.');
    }
  },

  async updateReservation(req: Request, res: Response) {
    try {
      await restaurantService.updateReservation(
        req.auth!.restaurantId!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur modification réservation.');
    }
  },

  async sendReservationWhatsapp(req: Request, res: Response) {
    try {
      const result = await restaurantService.sendReservationWhatsapp(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur envoi WhatsApp réservation.');
    }
  },

  async sendOrderWhatsappReceipt(req: Request, res: Response) {
    try {
      const result = await restaurantService.sendOrderWhatsappReceipt(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur envoi reçu WhatsApp.');
    }
  },

  async getWhatsappLogs(req: Request, res: Response) {
    try {
      const logs = await restaurantService.getWhatsappLogs(req.auth!.restaurantId!);
      res.json({ logs });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement journaux WhatsApp.');
    }
  },

  async getFinance(req: Request, res: Response) {
    try {
      const data = await restaurantService.getFinanceSummary(
        req.auth!.restaurantId!,
        {
          startDate: req.query.startDate,
          endDate: req.query.endDate,
        },
      );
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement finances.');
    }
  },

  async createExpense(req: Request, res: Response) {
    try {
      const id = await restaurantService.createExpense(
        req.auth!,
        req.body || {},
      );
      res.status(201).json({ id });
    } catch (err) {
      handleControllerError(res, err, 'Erreur création dépense.');
    }
  },

  async updateExpense(req: Request, res: Response) {
    try {
      await restaurantService.updateExpense(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur modification dépense.');
    }
  },

  async deleteExpense(req: Request, res: Response) {
    try {
      await restaurantService.deleteExpense(req.auth!, String(req.params.id));
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur suppression dépense.');
    }
  },

  async exportOrdersCsv(req: Request, res: Response) {
    try {
      const csv = await restaurantService.exportOrdersCsv(req.auth!.restaurantId!, {
        startDate: req.query.startDate,
        endDate: req.query.endDate,
      });
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="rapport-ventes-restomax.csv"',
      );
      res.send(csv);
    } catch (err) {
      handleControllerError(res, err, 'Erreur export CSV.');
    }
  },

  async getSettings(req: Request, res: Response) {
    try {
      const data = await restaurantService.getSettings(req.auth!.restaurantId!);
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement paramètres.');
    }
  },

  async updateSettings(req: Request, res: Response) {
    try {
      await restaurantService.updateSettings(req.auth!, req.body || {});
      res.json({ ok: true });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour paramètres.');
    }
  },

  async getSubscriptionPortal(req: Request, res: Response) {
    try {
      const data = await restaurantService.getSubscriptionPortal(
        req.auth!.restaurantId!,
      );
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement portail abonnement.');
    }
  },

  async checkoutSubscription(req: Request, res: Response) {
    try {
      const baseUrl = resolveSafeBaseUrl(req);
      const result = await restaurantService.checkoutSubscription(
        req.auth!,
        req.body || {},
        baseUrl,
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur paiement abonnement.');
    }
  },

  async verifySubscription(req: Request, res: Response) {
    try {
      const result = await restaurantService.verifySubscriptionPayment(
        req.auth!,
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification du paiement en ligne.');
    }
  },

  async updateAutoRenew(req: Request, res: Response) {
    try {
      const result = await restaurantService.updateSubscriptionAutoRenew(
        req.auth!,
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour renouvellement automatique.');
    }
  },

  async renewSubscription(req: Request, res: Response) {
    try {
      const baseUrl = resolveSafeBaseUrl(req);
      const result = await restaurantService.renewSubscriptionNow(
        req.auth!,
        req.body || {},
        baseUrl,
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur renouvellement abonnement.');
    }
  },

  async printEscposTicket(req: Request, res: Response) {
    try {
      const result = await restaurantService.printEscposTicket(
        req.auth!,
        req.body || {},
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur impression thermique ESC/POS.');
    }
  },

  async getTickets(req: Request, res: Response) {
    try {
      const tickets = await restaurantService.getTickets(req.auth!.restaurantId!);
      res.json({ tickets });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement tickets.');
    }
  },

  async createTicket(req: Request, res: Response) {
    try {
      const id = await restaurantService.createTicket(req.auth!, req.body || {});
      res.status(201).json({ id });
    } catch (err) {
      handleControllerError(res, err, 'Erreur création ticket.');
    }
  },

  async getAuditLogs(req: Request, res: Response) {
    try {
      const result = await restaurantService.getAuditLogs(req.auth!.restaurantId!, {
        page: req.query.page,
        limit: req.query.limit,
        action: req.query.action,
        targetType: req.query.targetType,
        search: req.query.search ?? req.query.q,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        sortDir: req.query.sortDir,
      });
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement du journal d’audit.');
    }
  },

  async verifyAuditLogsChain(req: Request, res: Response) {
    try {
      const verification = await restaurantService.verifyAuditLogsChain(
        req.auth!.restaurantId!,
      );
      res.json(verification);
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification intégrité journal d’audit.');
    }
  },

  // ── FNE (FACTURE NORMALISEE ELECTRONIQUE) ──────────────────────────────────
  async getFneOverview(req: Request, res: Response) {
    try {
      const data = await restaurantService.getFneOverview(req.auth!.restaurantId!);
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement du module FNE.');
    }
  },

  async updateFneSettings(req: Request, res: Response) {
    try {
      const settings = await restaurantService.updateFneSettings(
        req.auth!,
        req.body || {},
      );
      res.json({ settings });
    } catch (err) {
      handleControllerError(res, err, 'Erreur configuration FNE.');
    }
  },

  async certifyFneInvoice(req: Request, res: Response) {
    try {
      const invoice = await restaurantService.certifyFneInvoice(
        req.auth!,
        req.body || {},
      );
      res.status(201).json({ invoice });
    } catch (err) {
      handleControllerError(res, err, 'Erreur normalisation facture FNE.');
    }
  },

  async issueFneCreditNote(req: Request, res: Response) {
    try {
      const invoice = await restaurantService.issueFneCreditNote(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.status(201).json({ invoice });
    } catch (err) {
      handleControllerError(res, err, 'Erreur émission avoir FNE.');
    }
  },

  async retryFneInvoice(req: Request, res: Response) {
    try {
      const invoice = await restaurantService.retryFneInvoiceNow(
        req.auth!,
        String(req.params.id),
      );
      res.json({ invoice });
    } catch (err) {
      handleControllerError(res, err, 'Erreur relance synchronisation FNE.');
    }
  },

  // ── COMPTABILITE SYSCOHADA ─────────────────────────────────────────────────
  async getAccountingWorkspace(req: Request, res: Response) {
    try {
      const data = await restaurantService.getAccountingWorkspace(
        req.auth!.restaurantId!,
        {
          startDate: req.query.startDate,
          endDate: req.query.endDate,
          journalCode: req.query.journalCode,
          accountId: req.query.accountId,
        },
      );
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement de la comptabilité.');
    }
  },

  async syncAccounting(req: Request, res: Response) {
    try {
      const result = await restaurantService.syncOperationsToAccounting(req.auth!);
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur synchronisation comptable.');
    }
  },

  async createAccountingAccount(req: Request, res: Response) {
    try {
      const account = await restaurantService.createAccountingAccount(
        req.auth!,
        req.body || {},
      );
      res.status(201).json({ account });
    } catch (err) {
      handleControllerError(res, err, 'Erreur création compte comptable.');
    }
  },

  async toggleAccountingAccount(req: Request, res: Response) {
    try {
      const account = await restaurantService.toggleAccountingAccountActive(
        req.auth!,
        String(req.params.id),
        Boolean(req.body?.active),
      );
      res.json({ account });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour compte comptable.');
    }
  },

  async createAccountingEntry(req: Request, res: Response) {
    try {
      const entry = await restaurantService.createAccountingEntry(
        req.auth!,
        req.body || {},
      );
      res.status(201).json({ entry });
    } catch (err) {
      handleControllerError(res, err, 'Erreur passation écriture comptable.');
    }
  },

  async reverseAccountingEntry(req: Request, res: Response) {
    try {
      const entry = await restaurantService.reverseAccountingEntry(
        req.auth!,
        String(req.params.id),
      );
      res.status(201).json({ entry });
    } catch (err) {
      handleControllerError(res, err, 'Erreur contre-passation écriture.');
    }
  },

  async exportAccountingCsv(req: Request, res: Response) {
    try {
      const csv = await restaurantService.exportAccountingCsv(
        req.auth!.restaurantId!,
        {
          startDate: req.query.startDate,
          endDate: req.query.endDate,
          journalCode: req.query.journalCode,
        },
      );
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="grand-journal-syscohada-restomax.csv"',
      );
      res.send(csv);
    } catch (err) {
      handleControllerError(res, err, 'Erreur export comptable CSV.');
    }
  },

  async listAccountingArchives(req: Request, res: Response) {
    try {
      const archives = await restaurantService.listAccountingArchives(
        req.auth!.restaurantId!,
      );
      res.json({ archives });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement archives comptables.');
    }
  },

  async createAccountingArchive(req: Request, res: Response) {
    try {
      const archive = await restaurantService.createAccountingArchive(
        req.auth!,
        req.body || {},
      );
      res.status(201).json({ archive });
    } catch (err) {
      handleControllerError(res, err, 'Erreur scellement archive comptable.');
    }
  },

  async verifyAccountingArchive(req: Request, res: Response) {
    try {
      const verification = await restaurantService.verifyAccountingArchive(
        req.auth!.restaurantId!,
        String(req.params.id),
      );
      res.json(verification);
    } catch (err) {
      handleControllerError(res, err, 'Erreur vérification archive comptable.');
    }
  },

  async exportAccountingArchiveJson(req: Request, res: Response) {
    try {
      const bundle = await restaurantService.exportAccountingArchiveJson(
        req.auth!.restaurantId!,
        String(req.params.id),
      );
      const filename = `archive-fiscale-${bundle.archive.periodMonth}-restomax.json`;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${filename}"`,
      );
      res.send(JSON.stringify(bundle, null, 2));
    } catch (err) {
      handleControllerError(res, err, 'Erreur export archive comptable signée.');
    }
  },

  // ── ESPACE DE GESTION INTÉGRÉ ──────────────────────────────────────────────
  async getManagementOverview(req: Request, res: Response) {
    try {
      const overview = await restaurantService.getManagementOverview(req.auth!.restaurantId!, {
        startDate: req.query.startDate,
        endDate: req.query.endDate,
      });
      res.json(overview);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement espace de gestion.');
    }
  },

  async listTreasury(req: Request, res: Response) {
    try {
      const data = await restaurantService.listTreasury(req.auth!.restaurantId!, {
        accountId: req.query.accountId,
        startDate: req.query.startDate,
        endDate: req.query.endDate,
        direction: req.query.direction,
        limit: req.query.limit,
        offset: req.query.offset,
      });
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement trésorerie.');
    }
  },

  async createTreasuryAccount(req: Request, res: Response) {
    try {
      const account = await restaurantService.createTreasuryAccount(req.auth!, req.body || {});
      res.status(201).json({ account });
    } catch (err) {
      handleControllerError(res, err, 'Erreur création compte de trésorerie.');
    }
  },

  async updateTreasuryAccount(req: Request, res: Response) {
    try {
      const account = await restaurantService.updateTreasuryAccount(
        req.auth!,
        String(req.params.id),
        req.body || {},
      );
      res.json({ account });
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour compte de trésorerie.');
    }
  },

  async recordManualTreasuryMovement(req: Request, res: Response) {
    try {
      const movement = await restaurantService.recordManualTreasuryMovement(req.auth!, req.body || {});
      res.status(201).json({ movement });
    } catch (err) {
      handleControllerError(res, err, 'Erreur enregistrement mouvement de trésorerie.');
    }
  },

  async transferTreasuryBetweenAccounts(req: Request, res: Response) {
    try {
      const result = await restaurantService.transferTreasuryBetweenAccounts(req.auth!, req.body || {});
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur transfert inter-comptes.');
    }
  },

  async listSuppliersAndPayments(req: Request, res: Response) {
    try {
      const data = await restaurantService.listSuppliersAndPayments(req.auth!.restaurantId!);
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement fournisseurs et règlements.');
    }
  },

  async createSupplier(req: Request, res: Response) {
    try {
      const supplier = await restaurantService.createSupplier(req.auth!, req.body || {});
      res.status(201).json({ supplier });
    } catch (err) {
      handleControllerError(res, err, 'Erreur création fournisseur.');
    }
  },

  async updateSupplier(req: Request, res: Response) {
    try {
      const result = await restaurantService.updateSupplier(req.auth!, String(req.params.id), req.body || {});
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour fournisseur.');
    }
  },

  async recordSupplierPayment(req: Request, res: Response) {
    try {
      const result = await restaurantService.recordSupplierPayment(req.auth!, req.body || {});
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur enregistrement règlement fournisseur.');
    }
  },

  async listPayroll(req: Request, res: Response) {
    try {
      const data = await restaurantService.listPayroll(req.auth!.restaurantId!, req.query.periodMonth);
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement paie et rémunérations.');
    }
  },

  async generatePayrollForMonth(req: Request, res: Response) {
    try {
      const result = await restaurantService.generatePayrollForMonth(req.auth!, req.body?.periodMonth);
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur calcul automatique de la paie.');
    }
  },

  async updatePayrollEntry(req: Request, res: Response) {
    try {
      const result = await restaurantService.updatePayrollEntry(req.auth!, String(req.params.id), req.body || {});
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour fiche de paie.');
    }
  },

  async payPayrollEntry(req: Request, res: Response) {
    try {
      const result = await restaurantService.payPayrollEntry(req.auth!, String(req.params.id), req.body || {});
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur versement salaire.');
    }
  },

  async listCustomerCredits(req: Request, res: Response) {
    try {
      const data = await restaurantService.listCustomerCredits(req.auth!.restaurantId!);
      res.json(data);
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement crédits et ardoises clients.');
    }
  },

  async recordCustomerCreditTx(req: Request, res: Response) {
    try {
      const result = await restaurantService.recordCustomerCreditTx(
        req.auth!,
        String(req.params.customerId),
        req.body || {},
      );
      res.status(201).json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur opération ardoise client.');
    }
  },

  async updateCustomerCreditLimit(req: Request, res: Response) {
    try {
      const result = await restaurantService.updateCustomerCreditLimit(
        req.auth!,
        String(req.params.customerId),
        Number(req.body?.creditLimitXof ?? 0),
      );
      res.json(result);
    } catch (err) {
      handleControllerError(res, err, 'Erreur mise à jour plafond client.');
    }
  },

  async getControlsAndAnomalies(req: Request, res: Response) {
    try {
      const anomalies = await restaurantService.getControlsAndAnomalies(req.auth!.restaurantId!);
      res.json({ anomalies });
    } catch (err) {
      handleControllerError(res, err, 'Erreur contrôles et détection d’anomalies.');
    }
  },

  async getFinancialSettings(req: Request, res: Response) {
    try {
      const settings = await restaurantService.getFinancialSettings(req.auth!.restaurantId!);
      res.json({ settings });
    } catch (err) {
      handleControllerError(res, err, 'Erreur chargement paramètres financiers.');
    }
  },

  async updateFinancialSettings(req: Request, res: Response) {
    try {
      const settings = await restaurantService.updateFinancialSettings(req.auth!, req.body || {});
      res.json({ settings });
    } catch (err) {
      handleControllerError(res, err, 'Erreur sauvegarde paramètres financiers.');
    }
  },

  async runDiagnostic(req: Request, res: Response) {
    try {
      const canProbeNetwork = hasPermission(req.auth!.permissions, 'settings:write');
      const report = await restaurantService.runSystemDiagnostic(req.auth!, {
        probeNetwork: canProbeNetwork && req.body?.probeNetwork !== false,
      });
      res.json(report);
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors de l’exécution du diagnostic système.');
    }
  },

  async runIntegrityTests(req: Request, res: Response) {
    try {
      const report = await restaurantService.runIntegrityTests(req.auth!);
      res.json(report);
    } catch (err) {
      handleControllerError(res, err, 'Erreur lors de l’exécution des tests d’intégrité.');
    }
  },
};
