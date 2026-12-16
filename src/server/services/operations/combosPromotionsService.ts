import type { Knex } from 'knex';
import { withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { operationsRepository, OperationsRepository } from '../../repositories/operationsRepository.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { BaseService } from '../BaseService.ts';
import { AppError } from '../errors.ts';

function sanitizeComboImageUrl(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw !== 'string') {
    throw new AppError(400, 'Format de photo de formule invalide.');
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 600_000) {
    throw new AppError(400, 'Photo de formule trop volumineuse (max 450 Ko).');
  }
  if (/^\/[a-zA-Z0-9._\-\/]+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^https?:\/\/[^\s<>"]+$/.test(trimmed)) {
    return trimmed;
  }
  if (/^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  throw new AppError(
    400,
    'URL ou format de photo invalide (PNG, JPG, WebP, GIF ou lien HTTPS).',
  );
}

export class CombosPromotionsService extends BaseService<OperationsRepository> {
  constructor(repo = operationsRepository) {
    super(repo);
  }

  async listCombos(rid: string) {
    this.ensureTenantId(rid);
    return operationsRepository.findCombos(rid, false);
  }

  private async validateComboItems(
    rid: string,
    rawItems: unknown[],
    trx: Knex.Transaction,
  ): Promise<
    Array<{
      label: string;
      quantity: number;
      menuItemId?: string;
      unitPriceXof?: number;
    }>
  > {
    if (rawItems.length === 0) {
      throw new AppError(400, 'Ajoutez au moins un plat ou composant à la formule.');
    }
    const items: Array<{
      label: string;
      quantity: number;
      menuItemId?: string;
      unitPriceXof?: number;
    }> = [];
    for (const raw of rawItems) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        throw new AppError(400, 'Composant de formule invalide.');
      }
      const obj = raw as Record<string, unknown>;
      const label = typeof obj.label === 'string' ? obj.label.trim() : '';
      const quantity = obj.quantity === undefined ? 1 : Number(obj.quantity);
      if (!label || !Number.isFinite(quantity) || !Number.isInteger(quantity) || quantity < 1 || quantity > 20) {
        throw new AppError(400, 'Chaque composant doit avoir un libellé et une quantité entière comprise entre 1 et 20.');
      }
      let menuItemId: string | undefined;
      let unitPriceXof: number | undefined;
      if (obj.menuItemId !== undefined && obj.menuItemId !== null && obj.menuItemId !== '') {
        if (typeof obj.menuItemId !== 'string' || !obj.menuItemId.trim()) {
          throw new AppError(400, 'Article du menu invalide dans la formule.');
        }
        menuItemId = obj.menuItemId.trim();
        const menuItem = await restaurantRepository.findMenuItemById(menuItemId, rid, trx);
        if (!menuItem) {
          throw new AppError(404, 'Un article de cette formule est introuvable dans cet établissement.');
        }
        unitPriceXof = Math.max(0, Math.round(Number(menuItem.price_xof ?? 0)));
      } else if (
        obj.unitPriceXof !== undefined &&
        obj.unitPriceXof !== null &&
        Number.isFinite(Number(obj.unitPriceXof)) &&
        Number(obj.unitPriceXof) >= 0
      ) {
        unitPriceXof = Math.round(Number(obj.unitPriceXof));
      }
      items.push({
        label,
        quantity,
        ...(menuItemId ? { menuItemId } : {}),
        ...(unitPriceXof !== undefined ? { unitPriceXof } : {}),
      });
    }
    return items;
  }

  private parseDiscountPercent(raw: unknown): number | undefined {
    if (raw === undefined || raw === null || raw === '') return undefined;
    const val = Number(raw);
    if (!Number.isFinite(val) || !Number.isInteger(val) || val < 0 || val > 20) {
      throw new AppError(400, 'Le taux de réduction d’un combo doit être un entier compris entre 0 % et 20 %.');
    }
    return val;
  }

  async createCombo(auth: AuthContext, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const requestedDiscount = this.parseDiscountPercent(body?.discountPercent);
    const hasExplicitPrice =
      body?.priceXof !== undefined &&
      body?.priceXof !== null &&
      body?.priceXof !== '' &&
      Number.isFinite(Number(body.priceXof)) &&
      Number(body.priceXof) >= 0;
    if (name.length < 2) {
      throw new AppError(400, 'Nom de formule valide requis.');
    }
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    if (rawItems.length === 0) {
      throw new AppError(400, 'Ajoutez au moins un plat ou composant à la formule.');
    }

    const imageUrl = sanitizeComboImageUrl(body?.imageUrl);

    const { id, combo } = await withTransaction(async (trx) => {
      const items = await this.validateComboItems(rid, rawItems, trx);
      const realItemsTotal = items.reduce(
        (sum, item) => sum + Number(item.unitPriceXof || 0) * item.quantity,
        0,
      );
      const fallbackBase =
        body?.basePriceXof !== undefined &&
        Number.isFinite(Number(body.basePriceXof)) &&
        Number(body.basePriceXof) >= 0
          ? Math.round(Number(body.basePriceXof))
          : hasExplicitPrice
            ? Math.round(Number(body.priceXof))
            : 0;
      const basePriceXof = realItemsTotal > 0 ? Math.round(realItemsTotal) : fallbackBase;
      const discountPercent = requestedDiscount ?? 0;

      let priceXof: number;
      if (requestedDiscount !== undefined && basePriceXof > 0) {
        priceXof = Math.max(0, Math.round(basePriceXof * (1 - discountPercent / 100)));
      } else if (hasExplicitPrice) {
        priceXof = Math.round(Number(body.priceXof));
      } else if (basePriceXof > 0) {
        priceXof = Math.max(0, Math.round(basePriceXof * (1 - discountPercent / 100)));
      } else {
        throw new AppError(400, 'Prix ou articles valorisés requis pour la formule.');
      }

      const createdId = await operationsRepository.createCombo(
        {
          rid,
          name,
          description: String(body?.description || '').trim(),
          basePriceXof,
          discountPercent,
          priceXof,
          imageUrl,
          isDailySpecial: Boolean(body?.isDailySpecial),
          active: body?.active === undefined ? true : Boolean(body.active),
          items,
        },
        trx,
      );

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'MENU_COMBO_CREATED',
        targetType: 'MENU_COMBO',
        targetId: createdId,
        details: `${name} (${priceXof} FCFA${discountPercent > 0 ? ` · -${discountPercent}%` : ''})`,
      });

      const createdCombo = await operationsRepository.findComboById(createdId, rid, trx);
      return { id: createdId, combo: createdCombo };
    });

    broadcastRestaurantEvent(rid, 'menu:updated', { comboId: id });
    return combo;
  }

  async updateCombo(auth: AuthContext, id: string, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const existing = await operationsRepository.findComboById(id, rid);
    if (!existing) throw new AppError(404, 'Formule introuvable.');

    const requestedDiscount = this.parseDiscountPercent(body?.discountPercent);
    const updates: Parameters<typeof operationsRepository.updateCombo>[2] = {};
    if (typeof body?.name === 'string' && body.name.trim().length >= 2) {
      updates.name = body.name.trim();
    }
    if (typeof body?.description === 'string') {
      updates.description = body.description.trim();
    }
    if (body?.imageUrl !== undefined) {
      updates.imageUrl = sanitizeComboImageUrl(body.imageUrl);
    }
    if (typeof body?.isDailySpecial === 'boolean') {
      updates.isDailySpecial = body.isDailySpecial;
    }
    if (typeof body?.active === 'boolean') {
      updates.active = body.active;
    }
    if (Array.isArray(body?.items) && body.items.length === 0) {
      throw new AppError(400, 'Ajoutez au moins un plat ou composant à la formule.');
    }

    await withTransaction(async (trx) => {
      let effectiveItems = existing.items;
      if (Array.isArray(body?.items)) {
        effectiveItems = await this.validateComboItems(rid, body.items, trx);
        updates.items = effectiveItems;
      }

      const realItemsTotal = effectiveItems.reduce(
        (sum, item) => sum + Number(item.unitPriceXof || 0) * item.quantity,
        0,
      );
      const nextBasePrice =
        realItemsTotal > 0
          ? Math.round(realItemsTotal)
          : body?.basePriceXof !== undefined && Number.isFinite(Number(body.basePriceXof))
            ? Math.max(0, Math.round(Number(body.basePriceXof)))
            : Number(existing.basePriceXof ?? existing.priceXof);

      const nextDiscount = requestedDiscount ?? Number(existing.discountPercent ?? 0);

      if (requestedDiscount !== undefined || (Array.isArray(body?.items) && realItemsTotal > 0)) {
        updates.basePriceXof = nextBasePrice;
        updates.discountPercent = nextDiscount;
        if (nextBasePrice > 0) {
          updates.priceXof = Math.max(0, Math.round(nextBasePrice * (1 - nextDiscount / 100)));
        }
      }

      if (
        updates.priceXof === undefined &&
        body?.priceXof !== undefined &&
        Number.isFinite(Number(body.priceXof)) &&
        Number(body.priceXof) >= 0
      ) {
        updates.priceXof = Math.round(Number(body.priceXof));
      }

      await operationsRepository.updateCombo(id, rid, updates, trx);
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'MENU_COMBO_UPDATED',
        targetType: 'MENU_COMBO',
        targetId: id,
        details: updates.name || existing.name,
      });
    });
    broadcastRestaurantEvent(rid, 'menu:updated', { comboId: id });
    return operationsRepository.findComboById(id, rid);
  }

  async deleteCombo(auth: AuthContext, id: string) {
    const rid = auth.restaurantId!;
    await withTransaction(async (trx) => {
      const existing = await operationsRepository.findComboById(id, rid, trx);
      if (!existing) throw new AppError(404, 'Formule introuvable.');
      const changes = await operationsRepository.deleteCombo(id, rid, trx);
      if (!changes) throw new AppError(404, 'Formule introuvable.');
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'MENU_COMBO_DELETED',
        targetType: 'MENU_COMBO',
        targetId: id,
        details: existing.name,
      });
    });
    broadcastRestaurantEvent(rid, 'menu:updated', { comboId: id });
  }

  async listPromotions(rid: string) {
    this.ensureTenantId(rid);
    return operationsRepository.findPromotions(rid);
  }

  async createPromotion(auth: AuthContext, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const name = typeof body?.name === 'string' ? body.name.trim() : '';
    const promoType =
      body?.promoType === 'HAPPY_HOUR' ? 'HAPPY_HOUR' : 'PROMO_CODE';
    const discountType =
      body?.discountType === 'FIXED_XOF' ? 'FIXED_XOF' : 'PERCENT';
    const discountValue = Math.round(Number(body?.discountValue || 0));

    if (name.length < 2 || !Number.isFinite(discountValue) || discountValue <= 0) {
      throw new AppError(400, 'Libellé et valeur de remise valides requis.');
    }
    if (discountType === 'PERCENT' && discountValue > 90) {
      throw new AppError(400, 'La remise en pourcentage ne peut excéder 90 %.');
    }

    let code: string | null = null;
    if (promoType === 'PROMO_CODE') {
      const rawCode = String(body?.code || '').trim().toUpperCase();
      if (!/^[A-Z0-9_-]{3,24}$/.test(rawCode)) {
        throw new AppError(
          400,
          'Le code promo doit contenir 3 à 24 caractères alphanumériques.',
        );
      }
      code = rawCode;
    }

    const daysRaw = Array.isArray(body?.days)
      ? body.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      : [0, 1, 2, 3, 4, 5, 6];
    const days = daysRaw.length > 0 ? daysRaw : [0, 1, 2, 3, 4, 5, 6];

    const startTime = /^\d{2}:\d{2}$/.test(String(body?.startTime || ''))
      ? String(body.startTime)
      : promoType === 'HAPPY_HOUR'
        ? '17:00'
        : '00:00';
    const endTime = /^\d{2}:\d{2}$/.test(String(body?.endTime || ''))
      ? String(body.endTime)
      : promoType === 'HAPPY_HOUR'
        ? '20:00'
        : '23:59';

    const maxUses =
      body?.maxUses !== undefined &&
      body.maxUses !== null &&
      body.maxUses !== '' &&
      Number.isFinite(Number(body.maxUses))
        ? Math.max(1, Math.floor(Number(body.maxUses)))
        : null;

    const { id, promotion } = await withTransaction(async (trx) => {
      const createdId = await operationsRepository.createPromotion(
        {
          rid,
          name,
          code,
          promoType,
          discountType,
          discountValue,
          minOrderXof: Math.max(0, Math.round(Number(body?.minOrderXof || 0))),
          days,
          startTime,
          endTime,
          categoryId:
            typeof body?.categoryId === 'string' && body.categoryId.trim()
              ? body.categoryId.trim()
              : null,
          maxUses,
        },
        trx,
      );

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'PROMOTION_CREATED',
        targetType: 'PROMOTION',
        targetId: createdId,
        details: `${promoType} ${code || name} (-${discountValue}${discountType === 'PERCENT' ? '%' : ' FCFA'})`,
      });

      const promos = await operationsRepository.findPromotions(rid, trx);
      return { id: createdId, promotion: promos.find((p) => p.id === createdId) };
    });

    broadcastRestaurantEvent(rid, 'menu:updated', { promoId: id });
    return promotion;
  }

  async updatePromotion(auth: AuthContext, id: string, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const promos = await operationsRepository.findPromotions(rid);
    const existing = promos.find((p) => p.id === id);
    if (!existing) throw new AppError(404, 'Promotion introuvable.');

    const nextDiscountType =
      body?.discountType === 'PERCENT' || body?.discountType === 'FIXED_XOF'
        ? body.discountType
        : existing.discountType;

    let nextDiscountValue: number | undefined;
    if (body?.discountValue !== undefined) {
      const parsedVal = Math.round(Number(body.discountValue));
      if (!Number.isFinite(parsedVal) || parsedVal <= 0) {
        throw new AppError(400, 'La valeur de remise doit être un entier positif.');
      }
      if (nextDiscountType === 'PERCENT' && parsedVal > 90) {
        throw new AppError(400, 'La remise en pourcentage ne peut excéder 90 %.');
      }
      nextDiscountValue = parsedVal;
    } else if (nextDiscountType === 'PERCENT' && existing.discountValue > 90) {
      throw new AppError(400, 'La remise en pourcentage ne peut excéder 90 %.');
    }

    let nextCode: string | null | undefined;
    if (body?.code !== undefined) {
      const rawCode = String(body.code || '').trim().toUpperCase();
      if (existing.promoType === 'PROMO_CODE') {
        if (!/^[A-Z0-9_-]{3,24}$/.test(rawCode)) {
          throw new AppError(
            400,
            'Le code promo doit contenir 3 à 24 caractères alphanumériques.',
          );
        }
        nextCode = rawCode;
      } else {
        nextCode = null;
      }
    }

    const nextDays = Array.isArray(body?.days)
      ? body.days.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)
      : undefined;

    let nextMaxUses: number | null | undefined;
    if (body?.maxUses !== undefined) {
      if (body.maxUses === null || body.maxUses === '') {
        nextMaxUses = null;
      } else {
        const parsedMax = Number(body.maxUses);
        if (!Number.isFinite(parsedMax) || !Number.isInteger(parsedMax) || parsedMax < 1) {
          throw new AppError(400, 'La limite d’utilisations doit être un entier supérieur ou égal à 1.');
        }
        nextMaxUses = parsedMax;
      }
    }

    const cleanName =
      typeof body?.name === 'string' && body.name.trim().length >= 2
        ? body.name.trim()
        : undefined;

    await withTransaction(async (trx) => {
      await operationsRepository.updatePromotion(
        id,
        rid,
        {
          name: cleanName,
          code: nextCode,
          active: typeof body?.active === 'boolean' ? body.active : undefined,
          discountType: body?.discountType !== undefined ? nextDiscountType : undefined,
          discountValue: nextDiscountValue,
          minOrderXof:
            body?.minOrderXof !== undefined && Number.isFinite(Number(body.minOrderXof))
              ? Math.max(0, Math.round(Number(body.minOrderXof)))
              : undefined,
          days: nextDays && nextDays.length > 0 ? nextDays : undefined,
          startTime:
            typeof body?.startTime === 'string' && /^\d{2}:\d{2}$/.test(body.startTime)
              ? body.startTime
              : undefined,
          endTime:
            typeof body?.endTime === 'string' && /^\d{2}:\d{2}$/.test(body.endTime)
              ? body.endTime
              : undefined,
          categoryId:
            body?.categoryId !== undefined
              ? typeof body.categoryId === 'string' && body.categoryId.trim()
                ? body.categoryId.trim()
                : null
              : undefined,
          maxUses: nextMaxUses,
        },
        trx,
      );

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'PROMOTION_UPDATED',
        targetType: 'PROMOTION',
        targetId: id,
        details: cleanName || existing.name,
      });
    });
    broadcastRestaurantEvent(rid, 'menu:updated', { promoId: id });
  }

  async deletePromotion(auth: AuthContext, id: string) {
    const rid = auth.restaurantId!;
    await withTransaction(async (trx) => {
      const promos = await operationsRepository.findPromotions(rid, trx);
      const existing = promos.find((p) => p.id === id);
      if (!existing) throw new AppError(404, 'Promotion introuvable.');
      const changes = await operationsRepository.deletePromotion(id, rid, trx);
      if (!changes) throw new AppError(404, 'Promotion introuvable.');
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'PROMOTION_DELETED',
        targetType: 'PROMOTION',
        targetId: id,
        details: existing.name,
      });
    });
    broadcastRestaurantEvent(rid, 'menu:updated', { promoId: id });
  }
}
