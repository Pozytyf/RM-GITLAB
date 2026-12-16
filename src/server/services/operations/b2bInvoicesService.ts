import type { Knex } from 'knex';
import { generateId, getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { operationsRepository, OperationsRepository } from '../../repositories/operationsRepository.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { sendB2bInvoiceEmail } from '../mailer.ts';
import { sendWhatsappMessage } from '../whatsappService.ts';
import { enqueueFailedEmail } from '../emailQueueService.ts';
import { BaseService } from '../BaseService.ts';
import { AppError } from '../errors.ts';
import { autoPostOperationalSourceInTx } from '../restaurant/accountingService.ts';
import { recordTreasuryMovementTx } from '../restaurant/managementService.ts';

export class B2bInvoicesService extends BaseService<OperationsRepository> {
  constructor(repo = operationsRepository) {
    super(repo);
  }

  async listB2bInvoices(rid: string) {
    this.ensureTenantId(rid);
    return operationsRepository.findB2bInvoices(rid);
  }

  async createB2bInvoice(auth: AuthContext, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const clientName =
      typeof body?.clientName === 'string' ? body.clientName.trim() : '';
    if (clientName.length < 2) {
      throw new AppError(400, 'Nom du contact ou client B2B requis.');
    }

    const rawItems = Array.isArray(body?.items) ? body.items : [];
    const items = rawItems
      .map((raw) => {
        const line = (raw || {}) as Record<string, unknown>;
        const description = String(line.description || '').trim();
        const rawQty = line.quantity === undefined ? 1 : Number(line.quantity);
        if (!Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty < 1) {
          throw new AppError(400, 'La quantité de prestation B2B doit être un nombre entier supérieur ou égal à 1.');
        }
        const quantity = rawQty;
        const unitPriceXof = Math.max(
          0,
          Math.round(Number(line.unitPriceXof || 0)),
        );
        if (!description) return null;
        return {
          description,
          quantity,
          unitPriceXof,
          lineTotalXof: quantity * unitPriceXof,
        };
      })
      .filter(
        (
          x,
        ): x is {
          description: string;
          quantity: number;
          unitPriceXof: number;
          lineTotalXof: number;
        } => x !== null,
      );

    if (items.length === 0) {
      throw new AppError(400, 'Ajoutez au moins une ligne de prestation.');
    }

    return withTransaction(async (trx) => {
      const resto = (await trx('restaurants')
        .select('tax_rate_percent')
        .where('id', rid)
        .first()) as { tax_rate_percent: number } | undefined;

      const docType = body?.docType === 'INVOICE' ? 'INVOICE' : 'PROFORMA';
      const taxRatePercent =
        body?.taxRatePercent !== undefined && Number.isFinite(Number(body.taxRatePercent))
          ? Math.max(0, Math.min(30, Number(body.taxRatePercent)))
          : Number(resto?.tax_rate_percent ?? 18);

      const subtotalHtXof = items.reduce((s, l) => s + l.lineTotalXof, 0);
      const taxXof = Math.round((subtotalHtXof * taxRatePercent) / 100);
      const totalTtcXof = subtotalHtXof + taxXof;

      const b2bSeq = await restaurantRepository.allocateNextSequence(rid, 'b2b', trx);
      const prefix = docType === 'INVOICE' ? 'FACT' : 'PROF';
      const year = new Date().getFullYear();
      const invoiceNumber = `${prefix}-${year}-${String(b2bSeq).padStart(3, '0')}`;
      const id = generateId('b2b');
      const now = new Date().toISOString();

      await trx('b2b_invoices').insert({
        id,
        restaurant_id: rid,
        invoice_number: invoiceNumber,
        doc_type: docType,
        client_name: clientName,
        client_company: String(body?.clientCompany || '').trim(),
        client_tax_id: String(body?.clientTaxId || '').trim(),
        client_email: String(body?.clientEmail || '').trim(),
        client_phone: String(body?.clientPhone || '').trim(),
        client_address: String(body?.clientAddress || '').trim(),
        items_json: JSON.stringify(items),
        subtotal_ht_xof: subtotalHtXof,
        tax_rate_percent: taxRatePercent,
        tax_xof: taxXof,
        total_ttc_xof: totalTtcXof,
        status: ['DRAFT', 'SENT', 'ACCEPTED', 'PAID'].includes(String(body?.status))
          ? String(body.status)
          : 'SENT',
        due_date: body?.dueDate ? String(body.dueDate) : null,
        notes: String(body?.notes || '').slice(0, 500),
        created_at: now,
      });

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'B2B_DOCUMENT_CREATED',
        targetType: 'B2B_INVOICE',
        targetId: id,
        details: `${invoiceNumber} · ${totalTtcXof} FCFA TTC`,
      });

      if (docType === 'INVOICE') {
        await autoPostOperationalSourceInTx(
          {
            rid,
            actorUserId: auth.userId,
            sourceType: 'B2B_INVOICE',
            sourceId: id,
          },
          trx,
        );
      }

      const list = await operationsRepository.findB2bInvoices(rid, trx);
      return list.find((d) => d.id === id);
    });
  }

  private async assertB2bNotCertifiedFne(
    trx: Knex | Knex.Transaction,
    rid: string,
    b2bId: string,
  ) {
    const fneRow = await trx('fne_invoices')
      .select('id', 'fne_reference')
      .where({
        restaurant_id: rid,
        source_type: 'B2B_INVOICE',
        source_id: b2bId,
        invoice_type: 'SALE',
      })
      .first();
    if (fneRow) {
      throw new AppError(
        409,
        `Document B2B déjà normalisé FNE (${String(fneRow.fne_reference)}) : utilisez un avoir FNE pour toute modification.`,
      );
    }
  }

  async updateB2bInvoiceStatus(auth: AuthContext, id: string, status: unknown) {
    const rid = auth.restaurantId!;
    const clean = String(status || '').toUpperCase();
    if (!['DRAFT', 'SENT', 'ACCEPTED', 'PAID', 'CANCELLED'].includes(clean)) {
      throw new AppError(400, 'Statut B2B invalide.');
    }
    await withTransaction(async (trx) => {
      const existing = await operationsRepository.findB2bInvoiceById(
        rid,
        id,
        trx,
        true,
      );
      if (!existing) throw new AppError(404, 'Document B2B introuvable.');
      if (existing.status === 'PAID' || existing.status === 'CANCELLED') {
        throw new AppError(
          409,
          'Un document déjà encaissé ou annulé ne peut plus changer de statut.',
        );
      }
      if (existing.convertedInvoiceId && clean === 'CANCELLED') {
        throw new AppError(
          409,
          'Ce devis proforma a déjà été converti en facture définitive et ne peut plus être annulé.',
        );
      }
      if (clean === 'CANCELLED' || clean === 'DRAFT') {
        await this.assertB2bNotCertifiedFne(trx, rid, id);
      }
      await trx('b2b_invoices')
        .where({ id, restaurant_id: rid })
        .update({ status: clean });

      if (existing.docType === 'INVOICE' && clean === 'PAID') {
        const amount = Math.max(0, Math.round(Number(existing.totalTtcXof || 0)));
        if (amount > 0) {
          await recordTreasuryMovementTx(
            {
              rid,
              paymentMethod: 'CARD',
              direction: 'IN',
              amountXof: amount,
              category: 'B2B_PAYMENT',
              label: `Règlement B2B ${existing.invoiceNumber} (${existing.clientCompany || existing.clientName})`,
              reference: existing.invoiceNumber,
              sourceType: 'B2B_PAYMENT',
              sourceId: id,
              createdByUserId: auth.userId,
            },
            trx,
          );
        }
        await autoPostOperationalSourceInTx(
          { rid, actorUserId: auth.userId, sourceType: 'B2B_INVOICE', sourceId: id },
          trx,
        );
        await autoPostOperationalSourceInTx(
          { rid, actorUserId: auth.userId, sourceType: 'B2B_PAYMENT', sourceId: id },
          trx,
        );
      }

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'B2B_DOCUMENT_STATUS_UPDATED',
        targetType: 'B2B_INVOICE',
        targetId: id,
        details: `${existing.invoiceNumber} : ${existing.status} -> ${clean}`,
      });
    });
  }

  async updateB2bInvoice(auth: AuthContext, id: string, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    return withTransaction(async (trx) => {
      const existing = await operationsRepository.findB2bInvoiceById(
        rid,
        id,
        trx,
        true,
      );
      if (!existing) throw new AppError(404, 'Document B2B introuvable.');
      if (existing.status === 'PAID' || existing.status === 'CANCELLED') {
        throw new AppError(
          409,
          'Un document déjà encaissé ou annulé ne peut plus être modifié.',
        );
      }
      if (existing.convertedInvoiceId) {
        throw new AppError(
          409,
          'Ce devis proforma a déjà été converti en facture définitive et ne peut plus être modifié.',
        );
      }
      await this.assertB2bNotCertifiedFne(trx, rid, id);

      const clientName =
        typeof body?.clientName === 'string' && body.clientName.trim().length >= 2
          ? body.clientName.trim()
          : existing.clientName;

      const rawItems = Array.isArray(body?.items) ? body.items : existing.items;
      const items = rawItems
        .map((raw) => {
          const line = (raw || {}) as Record<string, unknown>;
          const description = String(line.description || '').trim();
          const rawQty = line.quantity === undefined ? 1 : Number(line.quantity);
          if (!Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty < 1) {
            throw new AppError(400, 'La quantité de prestation B2B doit être un nombre entier supérieur ou égal à 1.');
          }
          const quantity = rawQty;
          const unitPriceXof = Math.max(
            0,
            Math.round(Number(line.unitPriceXof || 0)),
          );
          if (!description) return null;
          return {
            description,
            quantity,
            unitPriceXof,
            lineTotalXof: quantity * unitPriceXof,
          };
        })
        .filter(
          (
            x,
          ): x is {
            description: string;
            quantity: number;
            unitPriceXof: number;
            lineTotalXof: number;
          } => x !== null,
        );

      if (items.length === 0) {
        throw new AppError(400, 'Ajoutez au moins une ligne de prestation.');
      }

      const docType =
        body?.docType === 'INVOICE' || body?.docType === 'PROFORMA'
          ? body.docType
          : existing.docType;
      const taxRatePercent =
        body?.taxRatePercent !== undefined && Number.isFinite(Number(body.taxRatePercent))
          ? Math.max(0, Math.min(30, Number(body.taxRatePercent)))
          : existing.taxRatePercent;

      const subtotalHtXof = items.reduce((s, l) => s + l.lineTotalXof, 0);
      const taxXof = Math.round((subtotalHtXof * taxRatePercent) / 100);
      const totalTtcXof = subtotalHtXof + taxXof;

      const nextStatus =
        typeof body?.status === 'string' &&
        ['DRAFT', 'SENT', 'ACCEPTED', 'PAID', 'CANCELLED'].includes(body.status)
          ? body.status
          : existing.status;

      await trx('b2b_invoices')
        .where({ id, restaurant_id: rid })
        .update({
          doc_type: docType,
          client_name: clientName,
          client_company:
            typeof body?.clientCompany === 'string'
              ? body.clientCompany.trim()
              : existing.clientCompany,
          client_tax_id:
            typeof body?.clientTaxId === 'string'
              ? body.clientTaxId.trim()
              : existing.clientTaxId,
          client_email:
            typeof body?.clientEmail === 'string'
              ? body.clientEmail.trim()
              : existing.clientEmail,
          client_phone:
            typeof body?.clientPhone === 'string'
              ? body.clientPhone.trim()
              : existing.clientPhone,
          client_address:
            typeof body?.clientAddress === 'string'
              ? body.clientAddress.trim()
              : existing.clientAddress,
          items_json: JSON.stringify(items),
          subtotal_ht_xof: subtotalHtXof,
          tax_rate_percent: taxRatePercent,
          tax_xof: taxXof,
          total_ttc_xof: totalTtcXof,
          status: nextStatus,
          due_date:
            body?.dueDate !== undefined
              ? body.dueDate
                ? String(body.dueDate)
                : null
              : existing.dueDate,
          notes:
            typeof body?.notes === 'string'
              ? body.notes.slice(0, 500)
              : existing.notes,
        });

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'B2B_DOCUMENT_UPDATED',
        targetType: 'B2B_INVOICE',
        targetId: id,
        details: `${existing.invoiceNumber} · ${totalTtcXof} FCFA TTC`,
      });

      return operationsRepository.findB2bInvoiceById(rid, id, trx);
    });
  }

  async deleteB2bInvoice(auth: AuthContext, id: string) {
    const rid = auth.restaurantId!;
    await withTransaction(async (trx) => {
      const existing = await operationsRepository.findB2bInvoiceById(
        rid,
        id,
        trx,
        true,
      );
      if (!existing) throw new AppError(404, 'Document B2B introuvable.');
      if (existing.convertedInvoiceId) {
        throw new AppError(
          409,
          'Un devis proforma déjà converti en facture ne peut pas être supprimé.',
        );
      }
      await this.assertB2bNotCertifiedFne(trx, rid, id);
      if (existing.status !== 'DRAFT' && existing.status !== 'CANCELLED') {
        throw new AppError(
          409,
          'Seuls les devis ou factures en brouillon peuvent être supprimés.',
        );
      }
      await trx('b2b_invoices').where({ id, restaurant_id: rid }).del();
      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'B2B_DOCUMENT_DELETED',
        targetType: 'B2B_INVOICE',
        targetId: id,
        details: existing.invoiceNumber,
      });
    });
  }

  async sendB2bInvoice(auth: AuthContext, id: string, body: Record<string, unknown>) {
    const rid = auth.restaurantId!;
    const doc = await operationsRepository.findB2bInvoiceById(rid, id);
    if (!doc) throw new AppError(404, 'Document B2B introuvable.');

    const channel =
      body?.channel === 'EMAIL' || body?.channel === 'WHATSAPP' || body?.channel === 'BOTH'
        ? body.channel
        : 'EMAIL';
    const targetEmail =
      typeof body?.recipientEmail === 'string' && body.recipientEmail.trim()
        ? body.recipientEmail.trim()
        : doc.clientEmail;
    const targetPhone =
      typeof body?.recipientPhone === 'string' && body.recipientPhone.trim()
        ? body.recipientPhone.trim()
        : doc.clientPhone;

    const { resto } = await restaurantRepository.findRestaurantSettings(rid);
    const restaurantName = String(resto.name || 'Resto’MAX');
    const docLabel = doc.docType === 'INVOICE' ? 'Facture' : 'Devis Proforma';

    let emailResult: {
      dispatched: boolean;
      status: string;
      recipients: string[];
      errorMessage?: string;
    } | null = null;
    let whatsappResult: {
      status: string;
      waMeLink: string;
      recipientPhone: string;
      body: string;
    } | null = null;

    if (channel === 'EMAIL' || channel === 'BOTH') {
      if (!targetEmail || !targetEmail.includes('@')) {
        if (channel === 'EMAIL') {
          throw new AppError(400, 'Adresse e-mail client valide requise pour l’envoi.');
        }
      } else {
        const alertSettings = await restaurantRepository.findStockAlertSettings(rid);
        const smtpConfig = alertSettings.smtpHost
          ? {
              host: alertSettings.smtpHost,
              port: alertSettings.smtpPort,
              secure: alertSettings.smtpSecure,
              user: alertSettings.smtpUser,
              pass: alertSettings.smtpPass,
              from: alertSettings.smtpFrom,
            }
          : undefined;
        const b2bEmailPayload = {
          restaurantName,
          restaurantPhone: String(resto.phone || ''),
          invoiceNumber: doc.invoiceNumber,
          docType: doc.docType,
          clientName: doc.clientName,
          clientCompany: doc.clientCompany,
          items: doc.items,
          subtotalHtXof: doc.subtotalHtXof,
          taxRatePercent: doc.taxRatePercent,
          taxXof: doc.taxXof,
          totalTtcXof: doc.totalTtcXof,
          dueDate: doc.dueDate,
          notes: doc.notes,
          recipientEmail: targetEmail,
          smtpConfig,
        };
        emailResult = await sendB2bInvoiceEmail(b2bEmailPayload);
        if (emailResult.status === 'FAILED') {
          await enqueueFailedEmail({
            restaurantId: rid,
            jobType: 'B2B_INVOICE',
            recipientEmail: targetEmail,
            subject: `[${restaurantName}] ${docLabel} ${doc.invoiceNumber}`,
            payload: b2bEmailPayload,
            errorMessage: emailResult.errorMessage,
          });
        }
      }
    }

    if (channel === 'WHATSAPP' || channel === 'BOTH') {
      if (!targetPhone || targetPhone.replace(/[^\d]/g, '').length < 6) {
        if (channel === 'WHATSAPP') {
          throw new AppError(400, 'Numéro WhatsApp client valide requis.');
        }
      } else {
        const linesText = doc.items
          .map(
            (it) =>
              `- ${it.quantity}× ${it.description} : ${Number(it.lineTotalXof).toLocaleString('fr-FR')} FCFA HT`,
          )
          .join('\n');
        const waBody = [
          `*${docLabel} ${doc.invoiceNumber} · ${restaurantName}*`,
          `Client : ${doc.clientName}${doc.clientCompany ? ` (${doc.clientCompany})` : ''}`,
          `----------------`,
          linesText,
          `----------------`,
          `Total HT : ${Number(doc.subtotalHtXof).toLocaleString('fr-FR')} FCFA`,
          `TVA (${doc.taxRatePercent}%) : ${Number(doc.taxXof).toLocaleString('fr-FR')} FCFA`,
          `*Total TTC : ${Number(doc.totalTtcXof).toLocaleString('fr-FR')} FCFA*`,
          doc.dueDate ? `Échéance : ${doc.dueDate}` : '',
          doc.notes ? `Notes : ${doc.notes}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        const sent = await sendWhatsappMessage({
          restaurantId: rid,
          recipientPhone: targetPhone,
          messageType: 'CUSTOM',
          body: waBody,
          config: {
            enabled: Boolean(resto.whatsappEnabled),
            phoneNumberId: String(resto.whatsappPhoneNumberId || ''),
            accessToken: String(resto.whatsappAccessToken || ''),
          },
          kx: getKnex(),
        });
        const cleanDigits = targetPhone.replace(/[^\d]/g, '');
        const waMeLink = `https://wa.me/${cleanDigits}?text=${encodeURIComponent(waBody)}`;
        whatsappResult = {
          status: sent.status,
          waMeLink,
          recipientPhone: targetPhone,
          body: waBody,
        };
      }
    }

    const updatedDoc = await withTransaction(async (trx) => {
      const locked = await operationsRepository.findB2bInvoiceById(
        rid,
        id,
        trx,
        true,
      );
      if (
        locked &&
        locked.status === 'DRAFT' &&
        (emailResult?.dispatched || whatsappResult)
      ) {
        await trx('b2b_invoices')
          .where({ id, restaurant_id: rid, status: 'DRAFT' })
          .update({ status: 'SENT' });
      }

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'B2B_DOCUMENT_SENT',
        targetType: 'B2B_INVOICE',
        targetId: id,
        details: `${doc.invoiceNumber} · ${channel}`,
      });

      return operationsRepository.findB2bInvoiceById(rid, id, trx);
    });

    return {
      emailResult,
      whatsappResult,
      document: updatedDoc,
    };
  }

  async convertProformaToInvoice(auth: AuthContext, proformaId: string) {
    const rid = auth.restaurantId!;
    return withTransaction(async (trx) => {
      const existing = await operationsRepository.findB2bInvoiceById(
        rid,
        proformaId,
        trx,
        true,
      );
      if (!existing) throw new AppError(404, 'Devis proforma introuvable.');
      if (existing.docType === 'INVOICE') {
        throw new AppError(409, 'Ce document est déjà une facture définitive.');
      }
      if (existing.status === 'CANCELLED') {
        throw new AppError(
          409,
          'Un devis proforma annulé ne peut pas être converti en facture.',
        );
      }
      if (existing.convertedInvoiceId) {
        throw new AppError(
          409,
          'Ce devis proforma a déjà été converti en facture définitive.',
        );
      }

      const b2bSeq = await restaurantRepository.allocateNextSequence(rid, 'b2b', trx);
      const year = new Date().getFullYear();
      const invoiceNumber = `FACT-${year}-${String(b2bSeq).padStart(3, '0')}`;
      const newId = generateId('b2b');
      const now = new Date().toISOString();

      try {
        await trx('b2b_invoices').insert({
          id: newId,
          restaurant_id: rid,
          invoice_number: invoiceNumber,
          doc_type: 'INVOICE',
          client_name: existing.clientName,
          client_company: existing.clientCompany,
          client_tax_id: existing.clientTaxId,
          client_email: existing.clientEmail,
          client_phone: existing.clientPhone,
          client_address: existing.clientAddress,
          items_json: JSON.stringify(existing.items),
          subtotal_ht_xof: existing.subtotalHtXof,
          tax_rate_percent: existing.taxRatePercent,
          tax_xof: existing.taxXof,
          total_ttc_xof: existing.totalTtcXof,
          status: 'SENT',
          due_date: existing.dueDate,
          notes: `Convertie depuis ${existing.invoiceNumber}${existing.notes ? ` · ${existing.notes}` : ''}`,
          source_proforma_id: proformaId,
          created_at: now,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        if (
          code === '23505' ||
          code === 'SQLITE_CONSTRAINT' ||
          code === 'SQLITE_CONSTRAINT_UNIQUE' ||
          /unique|uq_b2b_invoices_source_proforma/i.test(msg)
        ) {
          throw new AppError(
            409,
            'Ce devis proforma a déjà été converti en facture définitive.',
          );
        }
        throw err;
      }

      await trx('b2b_invoices')
        .where({ id: proformaId, restaurant_id: rid })
        .update({ status: 'ACCEPTED', converted_invoice_id: newId });

      await recordAudit(trx, {
        actorUserId: auth.userId,
        actorEmail: auth.email,
        actorRole: auth.role,
        restaurantId: rid,
        action: 'B2B_PROFORMA_CONVERTED',
        targetType: 'B2B_INVOICE',
        targetId: newId,
        details: `${existing.invoiceNumber} -> ${invoiceNumber}`,
      });

      await autoPostOperationalSourceInTx(
        { rid, actorUserId: auth.userId, sourceType: 'B2B_INVOICE', sourceId: newId },
        trx,
      );

      const invoice = await operationsRepository.findB2bInvoiceById(rid, newId, trx);
      return {
        sourceProformaId: proformaId,
        invoice,
      };
    });
  }
}
