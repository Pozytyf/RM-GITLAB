import dns from 'node:dns/promises';
import net from 'node:net';
import nodemailer from 'nodemailer';
import {
  extractEmbeddedIpv4,
  isDisallowedInternalHost,
  isPrivateOrReservedIpv4,
  normalizeNetworkHost,
} from './printerRelay.ts';

export interface SmtpRuntimeConfig {
  host?: string;
  port?: number;
  secure?: boolean;
  user?: string;
  pass?: string;
  from?: string;
}

export interface CriticalStockEmailPayload {
  restaurantName: string;
  stockName: string;
  stockSection?: 'KITCHEN' | 'BEVERAGE';
  quantity: number;
  minThreshold: number;
  unit: string;
  supplierName: string;
  recipients: string[];
  smtpConfig?: SmtpRuntimeConfig;
}

export interface CriticalStockSummaryItem {
  name: string;
  stockSection: 'KITCHEN' | 'BEVERAGE';
  quantity: number;
  minThreshold: number;
  unit: string;
  unitCostXof: number;
  supplierName: string;
}

export interface CriticalStockSummaryEmailPayload {
  restaurantName: string;
  items: CriticalStockSummaryItem[];
  recipients: string[];
  smtpConfig?: SmtpRuntimeConfig;
}

export interface EmailDispatchResult {
  dispatched: boolean;
  status: 'SENT' | 'QUEUED_NO_SMTP' | 'SKIPPED' | 'FAILED';
  recipients: string[];
  errorMessage?: string;
}

export function normalizeEmailRecipients(recipients: unknown): string[] {
  if (!Array.isArray(recipients)) return [];
  return Array.from(
    new Set(
      recipients
        .filter((value): value is string => typeof value === 'string')
        .map((email) => email.trim().toLowerCase())
        .filter((email) => email.includes('@') && !/\s/.test(email) && !/[<>,"\r\n]/.test(email)),
    ),
  );
}


function isBlockedSmtpTarget(rawHost: string): boolean {
  const clean = normalizeNetworkHost(rawHost);
  if (!clean) return false;
  if (isDisallowedInternalHost(clean)) return true;
  if (
    clean.endsWith('.local') ||
    clean.endsWith('.internal') ||
    clean.endsWith('.arpa') ||
    clean.endsWith('.home')
  ) {
    return true;
  }
  const embeddedV4 = extractEmbeddedIpv4(clean);
  if (embeddedV4 && isPrivateOrReservedIpv4(embeddedV4)) {
    return true;
  }
  return false;
}

type ResolvedSmtpOutcome =
  | { status: 'OK'; from: string; transporter: ReturnType<typeof nodemailer.createTransport> }
  | { status: 'NO_SMTP' }
  | { status: 'BLOCKED'; errorMessage: string };

async function resolveValidatedSmtpTransport(
  override?: SmtpRuntimeConfig,
): Promise<ResolvedSmtpOutcome> {
  const overrideHost = (override?.host || '').trim();
  if (overrideHost && isBlockedSmtpTarget(overrideHost)) {
    return {
      status: 'BLOCKED',
      errorMessage: 'Hôte SMTP refusé pour des raisons de sécurité.',
    };
  }

  const host = (overrideHost || process.env.SMTP_HOST || '').trim();
  if (!host) return { status: 'NO_SMTP' };

  let connectHost = host;
  let tlsServername: string | undefined;

  if (overrideHost) {
    const cleanHost = normalizeNetworkHost(overrideHost);
    if (net.isIP(cleanHost) === 0) {
      try {
        const resolved = await dns.lookup(cleanHost, { all: true });
        if (resolved.length > 0) {
          if (resolved.some((entry) => isBlockedSmtpTarget(entry.address))) {
            return {
              status: 'BLOCKED',
              errorMessage:
                'Résolution DNS de l’hôte SMTP refusée pour des raisons de sécurité.',
            };
          }
          connectHost = resolved[0].address;
          tlsServername = cleanHost;
        }
      } catch {
        // Let nodemailer attempt and surface DNS failure naturally (e.g. .invalid in tests)
      }
    }
  }

  const port = Number(override?.port || process.env.SMTP_PORT || 587);
  const secure =
    typeof override?.secure === 'boolean'
      ? override.secure
      : process.env.SMTP_SECURE === 'true' || port === 465;
  const user = (override?.user || process.env.SMTP_USER || '').trim();
  const pass = override?.pass || process.env.SMTP_PASS || '';
  const from =
    (override?.from || process.env.SMTP_FROM || '')
      .replace(/[\r\n]+/g, ' ')
      .trim() || 'Resto’MAX Alertes <alertes@restomax.ci>';

  return {
    status: 'OK',
    from,
    transporter: nodemailer.createTransport({
      host: connectHost,
      port,
      secure,
      connectionTimeout: 6000,
      greetingTimeout: 6000,
      ...(tlsServername ? { tls: { servername: tlsServername } } : {}),
      auth: user && pass ? { user, pass } : undefined,
    }),
  };
}

export function isEnvSmtpConfigured(): boolean {
  return Boolean(process.env.SMTP_HOST?.trim());
}

export function isSmtpAvailable(override?: SmtpRuntimeConfig): boolean {
  return Boolean((override?.host || process.env.SMTP_HOST || '').trim());
}

export async function sendCriticalStockAlertEmail(
  payload: CriticalStockEmailPayload,
): Promise<EmailDispatchResult> {
  const cleanRecipients = normalizeEmailRecipients(payload.recipients);

  if (cleanRecipients.length === 0) {
    return {
      dispatched: false,
      status: 'SKIPPED',
      recipients: [],
    };
  }

  const resolved = await resolveValidatedSmtpTransport(payload.smtpConfig);
  if (resolved.status === 'BLOCKED') {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: cleanRecipients,
      errorMessage: resolved.errorMessage,
    };
  }
  if (resolved.status === 'NO_SMTP') {
    return {
      dispatched: false,
      status: 'QUEUED_NO_SMTP',
      recipients: cleanRecipients,
    };
  }

  try {
    const sectionLabel =
      payload.stockSection === 'BEVERAGE'
        ? 'Boissons & Bar'
        : payload.stockSection === 'KITCHEN'
          ? 'Cuisine'
          : '';
    const deficit = Math.max(0, Math.round((payload.minThreshold - payload.quantity) * 1000) / 1000);
    const subject = `[Resto’MAX] Alerte stock critique : ${payload.stockName} (${payload.restaurantName})`;
    const text = [
      `Bonjour,`,
      ``,
      `L'ingrédient "${payload.stockName}" de votre établissement "${payload.restaurantName}" a atteint son seuil critique de réapprovisionnement.`,
      sectionLabel ? `- Section : ${sectionLabel}` : '',
      `- Stock actuel : ${payload.quantity} ${payload.unit}`,
      `- Seuil minimal configuré : ${payload.minThreshold} ${payload.unit}`,
      deficit > 0 ? `- Manquant sous seuil : ${deficit} ${payload.unit}` : '',
      `- Fournisseur associé : ${payload.supplierName || 'Non renseigné'}`,
      ``,
      `Veuillez planifier un réapprovisionnement depuis votre module Stocks & Achats Resto’MAX.`,
    ]
      .filter(Boolean)
      .join('\n');

    const safeRestaurant = escapeHtmlText(payload.restaurantName || '');
    const safeStock = escapeHtmlText(payload.stockName || '');
    const safeSection = escapeHtmlText(sectionLabel);
    const safeUnit = escapeHtmlText(payload.unit || '');
    const safeSupplier = escapeHtmlText(payload.supplierName || 'Non renseigné');

    const html = `
      <div style="font-family: Inter, Arial, sans-serif; color: #182333; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
        <div style="background: #182333; color: #ffffff; padding: 18px 24px;">
          <p style="margin: 0; font-size: 12px; color: #FF8738; font-weight: 700;">RESTO’MAX · ALERTE STOCK CRITIQUE</p>
          <h2 style="margin: 6px 0 0; font-size: 18px;">${safeRestaurant}</h2>
        </div>
        <div style="padding: 24px; background: #ffffff;">
          <p style="margin-top: 0; font-size: 14px;">L’ingrédient <strong>${safeStock}</strong> a atteint son seuil critique de réapprovisionnement :</p>
          <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 13px;">
            ${
              sectionLabel
                ? `<tr>
              <td style="padding: 8px 0; color: #64748B;">Section</td>
              <td style="padding: 8px 0; text-align: right; font-weight: 600;">${safeSection}</td>
            </tr>`
                : ''
            }
            <tr>
              <td style="padding: 8px 0; color: #64748B; ${sectionLabel ? 'border-top: 1px solid #f1f5f9;' : ''}">Stock actuel</td>
              <td style="padding: 8px 0; text-align: right; font-weight: 700; color: #E05252; ${sectionLabel ? 'border-top: 1px solid #f1f5f9;' : ''}">${payload.quantity} ${safeUnit}</td>
            </tr>
            <tr>
              <td style="padding: 8px 0; color: #64748B; border-top: 1px solid #f1f5f9;">Seuil minimal</td>
              <td style="padding: 8px 0; text-align: right; font-weight: 600; border-top: 1px solid #f1f5f9;">${payload.minThreshold} ${safeUnit}</td>
            </tr>
            <tr>
              <td style="padding: 8px 0; color: #64748B; border-top: 1px solid #f1f5f9;">Fournisseur</td>
              <td style="padding: 8px 0; text-align: right; border-top: 1px solid #f1f5f9;">${safeSupplier}</td>
            </tr>
          </table>
          <p style="margin-bottom: 0; font-size: 12px; color: #64748B;">Connectez-vous à votre espace Stocks & Achats Resto’MAX pour enregistrer l’approvisionnement.</p>
        </div>
      </div>
    `;

    await resolved.transporter.sendMail({
      from: resolved.from,
      to: cleanRecipients.join(', '),
      subject,
      text,
      html,
    });

    return {
      dispatched: true,
      status: 'SENT',
      recipients: cleanRecipients,
    };
  } catch (err) {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: cleanRecipients,
      errorMessage: err instanceof Error ? err.message : 'SMTP error',
    };
  }
}

export async function sendCriticalStockSummaryEmail(
  payload: CriticalStockSummaryEmailPayload,
): Promise<EmailDispatchResult> {
  const cleanRecipients = normalizeEmailRecipients(payload.recipients);

  if (cleanRecipients.length === 0 || payload.items.length === 0) {
    return {
      dispatched: false,
      status: 'SKIPPED',
      recipients: cleanRecipients,
    };
  }

  const resolved = await resolveValidatedSmtpTransport(payload.smtpConfig);
  if (resolved.status === 'BLOCKED') {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: cleanRecipients,
      errorMessage: resolved.errorMessage,
    };
  }
  if (resolved.status === 'NO_SMTP') {
    return {
      dispatched: false,
      status: 'QUEUED_NO_SMTP',
      recipients: cleanRecipients,
    };
  }

  try {
    const count = payload.items.length;
    const subject = `[Resto’MAX] Bilan stocks critiques : ${count} article(s) à réapprovisionner (${payload.restaurantName})`;
    const text = [
      `Bonjour,`,
      ``,
      `${count} article(s) de stock de "${payload.restaurantName}" ont atteint ou franchi leur seuil critique :`,
      ``,
      ...payload.items.map((it) => {
        const sec = it.stockSection === 'BEVERAGE' ? 'Boissons & Bar' : 'Cuisine';
        return `- [${sec}] ${it.name} : ${it.quantity} ${it.unit} (seuil : ${it.minThreshold} ${it.unit}) · Fournisseur : ${it.supplierName || 'Non renseigné'}`;
      }),
      ``,
      `Connectez-vous à Stocks & Achats Resto’MAX pour émettre vos bons de commande fournisseurs.`,
    ].join('\n');

    const safeRestaurant = escapeHtmlText(payload.restaurantName || '');
    const rowsHtml = payload.items
      .map((it) => {
        const sec = it.stockSection === 'BEVERAGE' ? 'Boissons' : 'Cuisine';
        return `
          <tr>
            <td style="padding: 8px 6px; border-top: 1px solid #f1f5f9; font-weight: 600;">${escapeHtmlText(it.name)}</td>
            <td style="padding: 8px 6px; border-top: 1px solid #f1f5f9; color: #64748B;">${sec}</td>
            <td style="padding: 8px 6px; border-top: 1px solid #f1f5f9; text-align: right; font-weight: 700; color: #E05252;">${it.quantity} ${escapeHtmlText(it.unit)}</td>
            <td style="padding: 8px 6px; border-top: 1px solid #f1f5f9; text-align: right;">${it.minThreshold} ${escapeHtmlText(it.unit)}</td>
            <td style="padding: 8px 6px; border-top: 1px solid #f1f5f9; color: #64748B;">${escapeHtmlText(it.supplierName || '—')}</td>
          </tr>`;
      })
      .join('');

    const html = `
      <div style="font-family: Inter, Arial, sans-serif; color: #182333; max-width: 640px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
        <div style="background: #182333; color: #ffffff; padding: 18px 24px;">
          <p style="margin: 0; font-size: 12px; color: #FF8738; font-weight: 700;">RESTO’MAX · BILAN STOCKS CRITIQUES</p>
          <h2 style="margin: 6px 0 0; font-size: 18px;">${safeRestaurant} — ${count} alerte(s)</h2>
        </div>
        <div style="padding: 20px 24px; background: #ffffff;">
          <p style="margin-top: 0; font-size: 14px;">Les articles suivants nécessitent un réapprovisionnement :</p>
          <table style="width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 12px;">
            <thead>
              <tr style="text-align: left; color: #64748B;">
                <th style="padding: 6px;">Ingrédient</th>
                <th style="padding: 6px;">Section</th>
                <th style="padding: 6px; text-align: right;">Actuel</th>
                <th style="padding: 6px; text-align: right;">Seuil</th>
                <th style="padding: 6px;">Fournisseur</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
          <p style="margin-bottom: 0; font-size: 12px; color: #64748B;">Ouvrez le module Stocks & Achats Resto’MAX pour générer vos bons de commande.</p>
        </div>
      </div>
    `;

    await resolved.transporter.sendMail({
      from: resolved.from,
      to: cleanRecipients.join(', '),
      subject,
      text,
      html,
    });

    return {
      dispatched: true,
      status: 'SENT',
      recipients: cleanRecipients,
    };
  } catch (err) {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: cleanRecipients,
      errorMessage: err instanceof Error ? err.message : 'SMTP error',
    };
  }
}

export async function sendSmtpTestEmail(params: {
  restaurantName: string;
  recipients: string[];
  smtpConfig?: SmtpRuntimeConfig;
}): Promise<EmailDispatchResult> {
  const cleanRecipients = normalizeEmailRecipients(params.recipients);
  if (cleanRecipients.length === 0) {
    return { dispatched: false, status: 'SKIPPED', recipients: [] };
  }
  const resolved = await resolveValidatedSmtpTransport(params.smtpConfig);
  if (resolved.status === 'BLOCKED') {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: cleanRecipients,
      errorMessage: resolved.errorMessage,
    };
  }
  if (resolved.status === 'NO_SMTP') {
    return {
      dispatched: false,
      status: 'QUEUED_NO_SMTP',
      recipients: cleanRecipients,
    };
  }

  try {
    await resolved.transporter.sendMail({
      from: resolved.from,
      to: cleanRecipients.join(', '),
      subject: `[Resto’MAX] Test SMTP réussi — ${params.restaurantName}`,
      text: `Votre configuration SMTP de production pour "${params.restaurantName}" est opérationnelle.`,
    });
    return {
      dispatched: true,
      status: 'SENT',
      recipients: cleanRecipients,
    };
  } catch (err) {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: cleanRecipients,
      errorMessage: err instanceof Error ? err.message : 'SMTP error',
    };
  }
}

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function sendAuthTransactionalEmail(params: {
  to: string;
  fullName: string;
  type:
    | 'PASSWORD_RESET'
    | 'EMAIL_VERIFY'
    | 'STAFF_INVITE'
    | 'OWNER_INVITE'
    | 'SUPERADMIN_BOOTSTRAP';
  actionUrl: string;
  tokenCode: string;
  restaurantName?: string;
  roleLabel?: string;
  smtpConfig?: SmtpRuntimeConfig;
}): Promise<EmailDispatchResult> {
  const [recipient] = normalizeEmailRecipients([params.to]);
  if (!recipient) {
    return { dispatched: false, status: 'SKIPPED', recipients: [] };
  }

  const resolved = await resolveValidatedSmtpTransport(params.smtpConfig);
  if (resolved.status === 'BLOCKED') {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: [recipient],
      errorMessage: resolved.errorMessage,
    };
  }
  if (resolved.status === 'NO_SMTP') {
    return {
      dispatched: false,
      status: 'QUEUED_NO_SMTP',
      recipients: [recipient],
    };
  }

  const isReset = params.type === 'PASSWORD_RESET';
  const isStaffInvite = params.type === 'STAFF_INVITE';
  const isOwnerInvite = params.type === 'OWNER_INVITE';
  const isSuperAdminBootstrap = params.type === 'SUPERADMIN_BOOTSTRAP';
  const safeRestaurant = escapeHtmlText(params.restaurantName || 'Resto’MAX');
  const safeRole = escapeHtmlText(params.roleLabel || 'Membre d’équipe');

  const subject = isReset
    ? '[Resto’MAX] Réinitialisation de votre mot de passe'
    : isOwnerInvite
      ? `[Resto’MAX] Activez votre espace Propriétaire — ${params.restaurantName || 'Restaurant'}`
      : isSuperAdminBootstrap
        ? '[Resto’MAX] Activation de votre accès Super-Admin'
        : isStaffInvite
          ? `[Resto’MAX] Invitation à activer votre accès — ${params.restaurantName || 'Équipe'}`
          : '[Resto’MAX] Vérifiez votre adresse e-mail';
  const safeName = escapeHtmlText(params.fullName || 'Collaborateur');
  const validatedActionUrl = /^https?:\/\//i.test(params.actionUrl.trim())
    ? params.actionUrl.trim()
    : '#';
  const safeUrl = escapeHtmlText(validatedActionUrl);
  const safeCode = escapeHtmlText(params.tokenCode);
  const validityLabel = isReset
    ? '30 minutes'
    : isStaffInvite || isOwnerInvite || isSuperAdminBootstrap
      ? '72 heures'
      : '24 heures';

  const text = isReset
    ? `Bonjour ${params.fullName},\n\nVous avez demandé la réinitialisation de votre mot de passe Resto’MAX.\nLien sécurisé (valable ${validityLabel}, usage unique) : ${params.actionUrl}\nCode temporaire : ${params.tokenCode}\n\nSi vous n’êtes pas à l’origine de cette demande, ignorez simplement cet e-mail.`
    : isOwnerInvite
      ? `Bonjour ${params.fullName},\n\nVotre établissement ${params.restaurantName || 'Resto’MAX'} est prêt.\nActivez votre compte Propriétaire et définissez votre mot de passe personnel via ce lien (valable ${validityLabel}, usage unique) : ${params.actionUrl}\nCode d’activation : ${params.tokenCode}`
      : isSuperAdminBootstrap
        ? `Bonjour ${params.fullName},\n\nVotre accès Super-Admin Resto’MAX est en attente d’activation.\nFinalisez la configuration de votre mot de passe via ce lien (valable ${validityLabel}, usage unique) : ${params.actionUrl}\nCode d’activation : ${params.tokenCode}`
        : isStaffInvite
          ? `Bonjour ${params.fullName},\n\nVous avez été invité(e) à rejoindre l’établissement ${params.restaurantName || 'Resto’MAX'} en tant que ${params.roleLabel || 'Collaborateur'}.\nActivez votre compte et définissez votre mot de passe personnel via ce lien (valable ${validityLabel}, usage unique) : ${params.actionUrl}\nCode d’activation : ${params.tokenCode}`
          : `Bonjour ${params.fullName},\n\nConfirmez votre adresse e-mail Resto’MAX via ce lien (valable ${validityLabel}) : ${params.actionUrl}\nCode de vérification : ${params.tokenCode}`;

  const headerTitle = isReset
    ? 'Réinitialisation du mot de passe'
    : isOwnerInvite
      ? `Activation Propriétaire · ${safeRestaurant}`
      : isSuperAdminBootstrap
        ? 'Activation du premier Super-Admin'
        : isStaffInvite
          ? `Activation de votre accès · ${safeRestaurant}`
          : 'Vérification de votre adresse e-mail';
  const bodyLead = isReset
    ? `Vous avez demandé la réinitialisation de votre mot de passe. Cliquez sur le bouton ci-dessous pour définir un nouveau mot de passe (lien temporaire valable <strong>${validityLabel}</strong>, usage unique) :`
    : isOwnerInvite
      ? `Votre établissement <strong>${safeRestaurant}</strong> a été provisionné sur Resto’MAX. Cliquez ci-dessous pour activer votre compte Propriétaire, configurer votre mot de passe et accéder à votre espace de pilotage (valable <strong>${validityLabel}</strong>, usage unique) :`
      : isSuperAdminBootstrap
        ? `Votre compte <strong>Super-Admin</strong> de la plateforme Resto’MAX est prêt à être activé. Cliquez ci-dessous pour définir votre mot de passe maître (valable <strong>${validityLabel}</strong>, usage unique) :`
        : isStaffInvite
          ? `Votre compte employé pour <strong>${safeRestaurant}</strong> (poste : <strong>${safeRole}</strong>) a été créé. Cliquez ci-dessous pour définir votre mot de passe personnel et activer votre accès (valable <strong>${validityLabel}</strong>, usage unique) :`
          : `Merci de confirmer votre adresse e-mail pour sécuriser votre accès Resto’MAX (valable <strong>${validityLabel}</strong>) :`;
  const ctaLabel = isReset
    ? 'Réinitialiser mon mot de passe'
    : isOwnerInvite
      ? 'Activer mon espace Propriétaire'
      : isSuperAdminBootstrap
        ? 'Activer mon accès Super-Admin'
        : isStaffInvite
          ? 'Activer mon compte employé'
          : 'Vérifier mon e-mail';

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #182333; max-width: 560px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
      <div style="background: #182333; color: #ffffff; padding: 18px 24px;">
        <p style="margin: 0; font-size: 12px; color: #FF8738; font-weight: 700;">RESTO’MAX · SÉCURITÉ COMPTE</p>
        <h2 style="margin: 6px 0 0; font-size: 18px;">${headerTitle}</h2>
      </div>
      <div style="padding: 24px; background: #ffffff;">
        <p style="margin-top: 0; font-size: 14px;">Bonjour <strong>${safeName}</strong>,</p>
        <p style="font-size: 14px; color: #475569;">${bodyLead}</p>
        <p style="margin: 20px 0;">
          <a href="${safeUrl}" style="display: inline-block; background: #FF8738; color: #ffffff; text-decoration: none; font-weight: 700; padding: 12px 20px; border-radius: 8px; font-size: 14px;">
            ${ctaLabel}
          </a>
        </p>
        <p style="font-size: 12px; color: #64748B;">Si le bouton ne fonctionne pas, copiez ce lien dans votre navigateur :<br/><span style="word-break: break-all; color: #182333;">${safeUrl}</span></p>
        <p style="font-size: 12px; color: #64748B;">Jeton temporaire : <strong style="font-family: monospace;">${safeCode}</strong></p>
        ${
          isReset
            ? '<p style="font-size: 11px; color: #94A3B8; margin-top: 16px; border-top: 1px solid #f1f5f9; padding-top: 12px;">Si vous n’êtes pas à l’origine de cette demande, aucune modification n’a été effectuée.</p>'
            : ''
        }
      </div>
    </div>
  `;

  try {
    await resolved.transporter.sendMail({
      from: resolved.from,
      to: recipient,
      subject,
      text,
      html,
    });
    return { dispatched: true, status: 'SENT', recipients: [recipient] };
  } catch (err) {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: [recipient],
      errorMessage: err instanceof Error ? err.message : 'SMTP error',
    };
  }
}

export interface B2bInvoiceEmailPayload {
  restaurantName: string;
  restaurantPhone?: string;
  invoiceNumber: string;
  docType: 'PROFORMA' | 'INVOICE';
  clientName: string;
  clientCompany?: string;
  items: Array<{
    description: string;
    quantity: number;
    unitPriceXof: number;
    lineTotalXof: number;
  }>;
  subtotalHtXof: number;
  taxRatePercent: number;
  taxXof: number;
  totalTtcXof: number;
  dueDate?: string | null;
  notes?: string;
  recipientEmail: string;
  smtpConfig?: SmtpRuntimeConfig;
}

export async function sendB2bInvoiceEmail(
  payload: B2bInvoiceEmailPayload,
): Promise<EmailDispatchResult> {
  const [recipient] = normalizeEmailRecipients([payload.recipientEmail]);
  if (!recipient) {
    return { dispatched: false, status: 'SKIPPED', recipients: [] };
  }

  const resolved = await resolveValidatedSmtpTransport(payload.smtpConfig);
  if (resolved.status === 'BLOCKED') {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: [recipient],
      errorMessage: resolved.errorMessage,
    };
  }
  if (resolved.status === 'NO_SMTP') {
    return {
      dispatched: false,
      status: 'QUEUED_NO_SMTP',
      recipients: [recipient],
    };
  }

  const docLabel = payload.docType === 'INVOICE' ? 'Facture' : 'Devis Proforma';
  const subject = `[${payload.restaurantName}] ${docLabel} ${payload.invoiceNumber} — ${Number(payload.totalTtcXof).toLocaleString('fr-FR')} FCFA TTC`;
  const linesText = payload.items
    .map(
      (it) =>
        `- ${it.quantity} × ${it.description} : ${Number(it.lineTotalXof).toLocaleString('fr-FR')} FCFA HT`,
    )
    .join('\n');

  const text = [
    `Bonjour ${payload.clientName},`,
    ``,
    `Veuillez trouver ci-dessous le détail de votre ${docLabel.toLowerCase()} ${payload.invoiceNumber} émis par ${payload.restaurantName} :`,
    ``,
    linesText,
    ``,
    `Total HT : ${Number(payload.subtotalHtXof).toLocaleString('fr-FR')} FCFA`,
    `TVA (${payload.taxRatePercent}%) : ${Number(payload.taxXof).toLocaleString('fr-FR')} FCFA`,
    `Total TTC : ${Number(payload.totalTtcXof).toLocaleString('fr-FR')} FCFA`,
    payload.dueDate ? `Échéance : ${payload.dueDate}` : '',
    payload.notes ? `Notes : ${payload.notes}` : '',
    ``,
    payload.restaurantPhone ? `Contact : ${payload.restaurantPhone}` : '',
    `Cordialement,\n${payload.restaurantName}`,
  ]
    .filter(Boolean)
    .join('\n');

  const rowsHtml = payload.items
    .map(
      (it) => `
        <tr>
          <td style="padding: 8px 6px; border-top: 1px solid #f1f5f9;">${escapeHtmlText(it.description)}</td>
          <td style="padding: 8px 6px; border-top: 1px solid #f1f5f9; text-align: center;">${it.quantity}</td>
          <td style="padding: 8px 6px; border-top: 1px solid #f1f5f9; text-align: right;">${Number(it.unitPriceXof).toLocaleString('fr-FR')} FCFA</td>
          <td style="padding: 8px 6px; border-top: 1px solid #f1f5f9; text-align: right; font-weight: 600;">${Number(it.lineTotalXof).toLocaleString('fr-FR')} FCFA</td>
        </tr>`,
    )
    .join('');

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #182333; max-width: 640px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
      <div style="background: #182333; color: #ffffff; padding: 18px 24px;">
        <p style="margin: 0; font-size: 12px; color: #FF8738; font-weight: 700;">${escapeHtmlText(docLabel.toUpperCase())} · ${escapeHtmlText(payload.invoiceNumber)}</p>
        <h2 style="margin: 6px 0 0; font-size: 18px;">${escapeHtmlText(payload.restaurantName)}</h2>
      </div>
      <div style="padding: 20px 24px; background: #ffffff;">
        <p style="margin-top: 0; font-size: 14px;">Bonjour <strong>${escapeHtmlText(payload.clientName)}</strong>${payload.clientCompany ? ` (${escapeHtmlText(payload.clientCompany)})` : ''},</p>
        <p style="font-size: 13px; color: #475569;">Veuillez trouver le récapitulatif de votre ${escapeHtmlText(docLabel.toLowerCase())} :</p>
        <table style="width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 12px;">
          <thead>
            <tr style="text-align: left; color: #64748B;">
              <th style="padding: 6px;">Désignation</th>
              <th style="padding: 6px; text-align: center;">Qté</th>
              <th style="padding: 6px; text-align: right;">PU HT</th>
              <th style="padding: 6px; text-align: right;">Total HT</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div style="border-top: 1px solid #e2e8f0; padding-top: 12px; font-size: 13px; text-align: right;">
          <div>Total HT : <strong>${Number(payload.subtotalHtXof).toLocaleString('fr-FR')} FCFA</strong></div>
          <div>TVA (${payload.taxRatePercent}%) : <strong>${Number(payload.taxXof).toLocaleString('fr-FR')} FCFA</strong></div>
          <div style="font-size: 16px; margin-top: 6px; color: #FF8738;">Net à payer TTC : <strong>${Number(payload.totalTtcXof).toLocaleString('fr-FR')} FCFA</strong></div>
        </div>
        ${payload.dueDate ? `<p style="font-size: 12px; color: #64748B; margin-top: 12px;">Échéance : <strong>${escapeHtmlText(payload.dueDate)}</strong></p>` : ''}
        ${payload.notes ? `<p style="font-size: 12px; color: #64748B; background: #f8fafc; padding: 10px; border-radius: 8px;">${escapeHtmlText(payload.notes)}</p>` : ''}
      </div>
    </div>
  `;

  try {
    await resolved.transporter.sendMail({
      from: resolved.from,
      to: recipient,
      subject,
      text,
      html,
    });
    return { dispatched: true, status: 'SENT', recipients: [recipient] };
  } catch (err) {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: [recipient],
      errorMessage: err instanceof Error ? err.message : 'SMTP error',
    };
  }
}

export interface ObservabilityAlertEmailPayload {
  severity: 'WARNING' | 'CRITICAL';
  title: string;
  summary: string;
  details?: Record<string, unknown>;
  recipients: string[];
  smtpConfig?: SmtpRuntimeConfig;
}

export async function sendObservabilityAlertEmail(
  payload: ObservabilityAlertEmailPayload,
): Promise<EmailDispatchResult> {
  const cleanRecipients = normalizeEmailRecipients(payload.recipients);
  if (cleanRecipients.length === 0) {
    return { dispatched: false, status: 'SKIPPED', recipients: [] };
  }
  const resolved = await resolveValidatedSmtpTransport(payload.smtpConfig);
  if (resolved.status === 'BLOCKED') {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: cleanRecipients,
      errorMessage: resolved.errorMessage,
    };
  }
  if (resolved.status === 'NO_SMTP') {
    return {
      dispatched: false,
      status: 'QUEUED_NO_SMTP',
      recipients: cleanRecipients,
    };
  }

  const badge = payload.severity === 'CRITICAL' ? 'CRITIQUE' : 'ALERTE';
  const subject = `[Resto’MAX ${badge}] ${payload.title}`.slice(0, 200);
  const detailsJson = payload.details ? JSON.stringify(payload.details, null, 2) : '';
  const text = [
    `[${badge}] ${payload.title}`,
    '',
    payload.summary,
    detailsJson ? `\nDétails :\n${detailsJson}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const html = `
    <div style="font-family: Inter, Arial, sans-serif; color: #182333; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
      <div style="background: ${payload.severity === 'CRITICAL' ? '#7f1d1d' : '#182333'}; color: #ffffff; padding: 16px 24px;">
        <p style="margin: 0; font-size: 12px; color: #FF8738; font-weight: 700;">RESTO’MAX OBSERVABILITÉ · ${badge}</p>
        <h2 style="margin: 6px 0 0; font-size: 17px;">${escapeHtmlText(payload.title)}</h2>
      </div>
      <div style="padding: 20px 24px; background: #ffffff;">
        <p style="margin-top: 0; font-size: 14px; color: #334155;">${escapeHtmlText(payload.summary)}</p>
        ${detailsJson ? `<pre style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 12px; font-size: 12px; overflow-x: auto;">${escapeHtmlText(detailsJson)}</pre>` : ''}
      </div>
    </div>
  `;

  try {
    await resolved.transporter.sendMail({
      from: resolved.from,
      to: cleanRecipients.join(', '),
      subject,
      text,
      html,
    });
    return { dispatched: true, status: 'SENT', recipients: cleanRecipients };
  } catch (err) {
    return {
      dispatched: false,
      status: 'FAILED',
      recipients: cleanRecipients,
      errorMessage: err instanceof Error ? err.message : 'SMTP error',
    };
  }
}
