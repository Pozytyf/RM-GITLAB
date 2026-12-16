import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getKnex, withTransaction } from '../../db.ts';
import { type AuthContext, recordAudit } from '../../auth.ts';
import { ROLE_PERMISSION_CEILING } from '../../rbac.ts';
import { broadcastRestaurantEvent } from '../../ws.ts';
import { restaurantRepository } from '../../repositories/restaurantRepository.ts';
import { authRepository } from '../../repositories/authRepository.ts';
import { generateSecureTokenCode, hashAuthToken } from '../authService.ts';
import { AppError } from '../errors.ts';
import {
  isEnvSmtpConfigured,
  isSmtpAvailable,
  sendAuthTransactionalEmail,
} from '../mailer.ts';
import { sendWhatsappMessage } from '../whatsappService.ts';
import { enqueueFailedEmail } from '../emailQueueService.ts';
import type { Permission, Role } from '../../../types/index.ts';
import { assertTenantId } from './shared.ts';

export async function getStaff(rid: string) {
  const rows = await restaurantRepository.findStaffMembers(rid);
  const staff = rows.map((r) => ({
    ...r,
    customPermissions: JSON.parse(String(r.custom_permissions_json || '[]')),
  }));
  return { staff, roleCeilings: ROLE_PERMISSION_CEILING };
}

export async function getPinDirectory(rid: string) {
  assertTenantId(rid);
  return restaurantRepository.findPinDirectory(rid);
}

export async function getPosPinOperators(rid: string) {
  assertTenantId(rid);
  return restaurantRepository.findPosPinOperators(rid);
}

export async function createStaff(
  auth: AuthContext,
  body: Record<string, unknown>,
  baseUrl = '',
) {
  const rid = auth.restaurantId!;
  const {
    fullName,
    email,
    username,
    phone,
    role,
    password,
    pin,
    customPermissions,
    employmentType,
    baseSalaryXof,
    hourlyRateXof,
    defaultBonusXof,
  } = body || {};
  const allowedRoles: Role[] = ['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_BAR'];
  if (
    typeof fullName !== 'string' ||
    fullName.trim().length < 2 ||
    !allowedRoles.includes(role as Role)
  ) {
    throw new AppError(400, 'Informations employé ou rôle invalide.');
  }

  if (role === 'MANAGER' && auth.role === 'MANAGER') {
    throw new AppError(400, 'Un gérant ne peut pas créer un autre gérant.');
  }

  const rawEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const rawUsername =
    typeof username === 'string' ? username.trim().toLowerCase() : '';

  if (rawEmail && !rawEmail.includes('@')) {
    throw new AppError(400, 'Adresse e-mail invalide.');
  }
  if (rawUsername && !/^[a-z0-9._-]{3,40}$/.test(rawUsername)) {
    throw new AppError(
      400,
      'Identifiant invalide (3 à 40 caractères : lettres, chiffres, . _ -).',
    );
  }

  const cleanEmail = rawEmail || null;
  const cleanUsername = rawUsername || null;

  if (pin !== undefined && pin !== '' && !/^\d{4,6}$/.test(String(pin).trim())) {
    throw new AppError(400, 'Le code PIN caisse doit contenir 4 à 6 chiffres.');
  }

  const pinHash =
    pin !== undefined && String(pin).trim().length >= 4
      ? bcrypt.hashSync(String(pin).trim(), 10)
      : null;

  if (!cleanEmail && !cleanUsername && !pinHash) {
    throw new AppError(
      400,
      'Fournissez un identifiant de connexion, une adresse e-mail ou un code PIN.',
    );
  }

  const rawPassword = typeof password === 'string' ? password.trim() : '';
  if (rawPassword === 'RestoMax2026!') {
    throw new AppError(
      400,
      'Ce mot de passe générique est interdit pour les nouveaux employés. Choisissez un mot de passe unique ou envoyez une invitation.',
    );
  }
  if (rawPassword.length > 0 && rawPassword.length < 8) {
    throw new AppError(
      400,
      'Le mot de passe employé doit contenir au moins 8 caractères.',
    );
  }
  if (cleanUsername && !cleanEmail && rawPassword.length === 0) {
    throw new AppError(
      400,
      'Un mot de passe (min. 8 caractères) est requis lorsque l’employé utilise un identifiant sans adresse e-mail.',
    );
  }

  const usesInviteFlow = Boolean(cleanEmail) && rawPassword.length === 0;
  const ceiling = ROLE_PERMISSION_CEILING[role as Role];
  let safeCustom: Permission[] = [];
  if (customPermissions !== undefined) {
    if (!Array.isArray(customPermissions) || customPermissions.length === 0) {
      throw new AppError(400, 'Sélectionnez au moins une permission valide pour ce profil.');
    }
    const invalidPerm = customPermissions.find((p) => !ceiling.includes(p as Permission));
    if (invalidPerm !== undefined) {
      throw new AppError(400, `Permission invalide ou non autorisée pour ce rôle : ${String(invalidPerm)}.`);
    }
    safeCustom = Array.from(new Set(customPermissions)) as Permission[];
  }

  const initialSecret =
    usesInviteFlow || (!cleanEmail && !cleanUsername && pinHash)
      ? crypto.randomBytes(32).toString('hex')
      : rawPassword;
  const passwordHash = bcrypt.hashSync(initialSecret, 10);

  const { memberId, userId, restaurantName } = await withTransaction(async (trx) => {
    if (cleanEmail) {
      const existingEmail = await restaurantRepository.findUserByEmail(cleanEmail, trx);
      if (existingEmail) {
        throw new AppError(
          409,
          'Un compte utilisateur existe déjà avec cet email.',
        );
      }
    }

    if (cleanUsername) {
      const existingUsername = await restaurantRepository.findUserByUsername(
        cleanUsername,
        trx,
      );
      if (existingUsername) {
        throw new AppError(
          409,
          'Cet identifiant de connexion est déjà utilisé par un autre compte.',
        );
      }
    }

    const created = await restaurantRepository.createStaffUserAndMember(
      {
        rid,
        email: cleanEmail,
        username: cleanUsername,
        passwordHash,
        fullName: fullName.trim(),
        phone: String(phone || '').trim() || null,
        role: role as Role,
        customPermissions: safeCustom,
        pinHash,
        activationPending: usesInviteFlow,
        employmentType:
          employmentType === 'HOURLY' ||
          employmentType === 'MONTHLY' ||
          employmentType === 'SALARIED' ||
          employmentType === 'HYBRID'
            ? employmentType === 'MONTHLY'
              ? 'SALARIED'
              : employmentType
            : 'SALARIED',
        baseSalaryXof: Number.isFinite(Number(baseSalaryXof)) ? Math.max(0, Math.round(Number(baseSalaryXof))) : 0,
        hourlyRateXof: Number.isFinite(Number(hourlyRateXof)) ? Math.max(0, Math.round(Number(hourlyRateXof))) : 0,
        defaultBonusXof: Number.isFinite(Number(defaultBonusXof)) ? Math.max(0, Math.round(Number(defaultBonusXof))) : 0,
      },
      trx,
    );

    const restName = await restaurantRepository.findRestaurantNameById(rid, trx);

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: usesInviteFlow ? 'STAFF_INVITED' : 'STAFF_CREATED',
      targetType: 'USER',
      targetId: created.userId,
      details: `${fullName.trim()} (${role})${cleanUsername ? ` @${cleanUsername}` : ''}`,
    });

    return { ...created, restaurantName: restName };
  });

  if (!usesInviteFlow || !cleanEmail) {
    return {
      id: memberId,
      userId,
      username: cleanUsername,
      activationRequired: false,
    };
  }

  const rawInviteToken = generateSecureTokenCode();
  const inviteExpiresAt = new Date(Date.now() + 72 * 3600000).toISOString();
  await authRepository.createAuthToken({
    userId,
    email: cleanEmail,
    tokenHash: hashAuthToken(rawInviteToken),
    tokenType: 'STAFF_INVITE',
    expiresAt: inviteExpiresAt,
  });

  const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(
    /\/+$/,
    '',
  );
  const activationPath = `/activer-compte?token=${encodeURIComponent(rawInviteToken)}`;
  const roleLabels: Record<string, string> = {
    MANAGER: 'Manager',
    CASHIER: 'Caissier',
    WAITER: 'Serveur',
    KITCHEN_BAR: 'Cuisine / Bar',
  };
  const smtpConfig = await authRepository.resolveTransactionalSmtpConfig(auth.userId);
  const emailPayload = {
    to: cleanEmail,
    fullName: fullName.trim(),
    type: 'STAFF_INVITE' as const,
    actionUrl: `${cleanBase}${activationPath}`,
    tokenCode: rawInviteToken,
    restaurantName,
    roleLabel: roleLabels[String(role)] || String(role),
    smtpConfig,
  };
  const emailResult = await sendAuthTransactionalEmail(emailPayload);
  if (emailResult.status === 'FAILED') {
    await enqueueFailedEmail({
      restaurantId: rid,
      jobType: 'AUTH_TRANSACTIONAL',
      recipientEmail: cleanEmail,
      subject: `[Resto’MAX] Invitation à activer votre accès — ${restaurantName}`,
      payload: emailPayload,
      errorMessage: emailResult.errorMessage,
    });
  }

  return {
    id: memberId,
    userId,
    username: cleanUsername,
    activationRequired: true,
    inviteExpiresAt,
    emailStatus: emailResult.status,
    ...(process.env.NODE_ENV !== 'production' &&
    !isEnvSmtpConfigured() &&
    !isSmtpAvailable(smtpConfig)
      ? { previewInviteToken: rawInviteToken, activationPath }
      : {}),
  };
}

export async function resendStaffInvite(
  auth: AuthContext,
  memberId: string,
  baseUrl = '',
) {
  const rid = auth.restaurantId!;
  const member = await restaurantRepository.findMemberById(memberId, rid);
  if (!member) {
    throw new AppError(404, 'Membre introuvable.');
  }
  if (auth.role === 'MANAGER' && (member.role === 'OWNER' || member.role === 'MANAGER')) {
    throw new AppError(
      403,
      'Un gérant ne peut pas gérer le propriétaire ou un autre gérant.',
    );
  }
  if (!member.activationPending) {
    throw new AppError(400, 'Ce compte employé est déjà activé.');
  }
  if (!member.currentEmail) {
    throw new AppError(
      400,
      'Cet employé utilise un identifiant simple sans adresse e-mail. Définissez son mot de passe depuis sa fiche.',
    );
  }

  await authRepository.invalidateUnusedAuthTokens(member.user_id, 'STAFF_INVITE');
  const rawInviteToken = generateSecureTokenCode();
  const inviteExpiresAt = new Date(Date.now() + 72 * 3600000).toISOString();
  await authRepository.createAuthToken({
    userId: member.user_id,
    email: member.currentEmail.toLowerCase(),
    tokenHash: hashAuthToken(rawInviteToken),
    tokenType: 'STAFF_INVITE',
    expiresAt: inviteExpiresAt,
  });

  const cleanBase = (baseUrl || process.env.APP_URL || 'http://localhost:3000').replace(
    /\/+$/,
    '',
  );
  const activationPath = `/activer-compte?token=${encodeURIComponent(rawInviteToken)}`;
  const roleLabels: Record<string, string> = {
    MANAGER: 'Manager',
    CASHIER: 'Caissier',
    WAITER: 'Serveur',
    KITCHEN_BAR: 'Cuisine / Bar',
  };
  const smtpConfig = await authRepository.resolveTransactionalSmtpConfig(auth.userId);
  const emailPayload = {
    to: member.currentEmail,
    fullName: member.fullName,
    type: 'STAFF_INVITE' as const,
    actionUrl: `${cleanBase}${activationPath}`,
    tokenCode: rawInviteToken,
    restaurantName: member.restaurantName,
    roleLabel: roleLabels[String(member.role)] || String(member.role),
    smtpConfig,
  };
  const emailResult = await sendAuthTransactionalEmail(emailPayload);
  if (emailResult.status === 'FAILED') {
    await enqueueFailedEmail({
      restaurantId: rid,
      jobType: 'AUTH_TRANSACTIONAL',
      recipientEmail: member.currentEmail,
      subject: `[Resto’MAX] Invitation à activer votre accès — ${member.restaurantName}`,
      payload: emailPayload,
      errorMessage: emailResult.errorMessage,
    });
  }

  await recordAudit(getKnex(), {
    actorUserId: auth.userId,
    actorEmail: auth.email,
    actorRole: auth.role,
    restaurantId: rid,
    action: 'STAFF_INVITE_RESENT',
    targetType: 'USER',
    targetId: member.user_id,
    details: `${member.currentEmail} (email=${emailResult.status})`,
  });

  return {
    ok: true,
    inviteExpiresAt,
    emailStatus: emailResult.status,
    ...(process.env.NODE_ENV !== 'production' &&
    !isEnvSmtpConfigured() &&
    !isSmtpAvailable(smtpConfig)
      ? { previewInviteToken: rawInviteToken, activationPath }
      : {}),
  };
}

export async function updateStaff(
  auth: AuthContext,
  memberId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const {
    status,
    role,
    customPermissions,
    fullName,
    email,
    username,
    phone,
    newPassword,
    pin,
    employmentType,
    baseSalaryXof,
    hourlyRateXof,
    defaultBonusXof,
  } = body || {};

  await withTransaction(async (trx) => {
    const member = await restaurantRepository.findMemberById(memberId, rid, trx);
    if (!member) {
      throw new AppError(404, 'Membre introuvable.');
    }

    if (
      auth.role === 'MANAGER' &&
      (member.role === 'OWNER' || member.role === 'MANAGER' || role === 'MANAGER')
    ) {
      throw new AppError(
        403,
        'Un gérant ne peut pas modifier le propriétaire, un autre gérant ni promouvoir à ce niveau.',
      );
    }

    if (member.role === 'OWNER' && (status !== undefined || role !== undefined)) {
      throw new AppError(
        400,
        'Impossible de suspendre ou rétrograder le propriétaire principal.',
      );
    }

    const validStatus =
      status && ['ACTIVE', 'SUSPENDED', 'REVOKED'].includes(String(status))
        ? String(status)
        : undefined;
    const validRole =
      role && ['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN_BAR'].includes(String(role))
        ? (String(role) as Role)
        : undefined;

    let nextEmailUpdate: string | null | undefined;
    if (email !== undefined) {
      const trimmedEmail =
        typeof email === 'string' ? email.trim().toLowerCase() : '';
      if (trimmedEmail === '') {
        if (member.role === 'OWNER') {
          throw new AppError(
            400,
            'Le propriétaire principal doit conserver une adresse e-mail.',
          );
        }
        nextEmailUpdate = null;
      } else {
        if (!trimmedEmail.includes('@')) {
          throw new AppError(400, 'Adresse e-mail invalide.');
        }
        if (trimmedEmail !== (member.currentEmail || '').toLowerCase()) {
          const dup = await restaurantRepository.findUserByEmail(trimmedEmail, trx);
          if (dup && dup.id !== member.user_id) {
            throw new AppError(
              409,
              'Cet e-mail est déjà utilisé par un autre compte.',
            );
          }
          nextEmailUpdate = trimmedEmail;
        }
      }
    }

    let nextUsernameUpdate: string | null | undefined;
    if (username !== undefined) {
      const trimmedUsername =
        typeof username === 'string' ? username.trim().toLowerCase() : '';
      if (trimmedUsername === '') {
        nextUsernameUpdate = null;
      } else {
        if (!/^[a-z0-9._-]{3,40}$/.test(trimmedUsername)) {
          throw new AppError(
            400,
            'Identifiant invalide (3 à 40 caractères : lettres, chiffres, . _ -).',
          );
        }
        if (trimmedUsername !== (member.currentUsername || '').toLowerCase()) {
          const dupUsername = await restaurantRepository.findUserByUsername(
            trimmedUsername,
            trx,
          );
          if (dupUsername && dupUsername.id !== member.user_id) {
            throw new AppError(
              409,
              'Cet identifiant de connexion est déjà utilisé par un autre compte.',
            );
          }
          nextUsernameUpdate = trimmedUsername;
        }
      }
    }

    const resultingEmail =
      nextEmailUpdate !== undefined ? nextEmailUpdate : member.currentEmail;
    const resultingUsername =
      nextUsernameUpdate !== undefined ? nextUsernameUpdate : member.currentUsername;
    const resultingHasPin =
      pin !== undefined ? String(pin || '').trim().length >= 4 : member.hasPin;
    const clearedBothIdentifiers =
      email !== undefined &&
      username !== undefined &&
      !resultingEmail &&
      !resultingUsername;
    if (clearedBothIdentifiers || (!resultingEmail && !resultingUsername && !resultingHasPin)) {
      throw new AppError(
        400,
        'Le compte doit conserver au moins un identifiant de connexion, une adresse e-mail ou un code PIN.',
      );
    }

    if (
      fullName !== undefined &&
      (typeof fullName !== 'string' || fullName.trim().length < 2)
    ) {
      throw new AppError(400, 'Nom complet invalide.');
    }

    let passwordHash: string | undefined;
    if (newPassword !== undefined && String(newPassword).trim().length > 0) {
      if (String(newPassword).trim() === 'RestoMax2026!') {
        throw new AppError(
          400,
          'Ce mot de passe générique est interdit par sécurité.',
        );
      }
      if (String(newPassword).length < 8) {
        throw new AppError(
          400,
          'Le nouveau mot de passe doit contenir au moins 8 caractères.',
        );
      }
      passwordHash = bcrypt.hashSync(String(newPassword), 10);
    }

    if (
      validStatus === 'ACTIVE' &&
      Boolean(member.activationPending) &&
      !passwordHash
    ) {
      throw new AppError(
        400,
        'Ce compte employé est en attente d’activation. Renvoyez l’invitation ou définissez un mot de passe personnel.',
      );
    }

    let pinHash: string | null | undefined;
    if (pin !== undefined) {
      const cleanPin = String(pin || '').trim();
      if (cleanPin === '') {
        pinHash = null;
      } else if (!/^\d{4,6}$/.test(cleanPin)) {
        throw new AppError(400, 'Le code PIN caisse doit contenir 4 à 6 chiffres.');
      } else {
        pinHash = bcrypt.hashSync(cleanPin, 10);
      }
    }

    let boundedPerms: Permission[] | undefined;
    if (customPermissions !== undefined) {
      if (!Array.isArray(customPermissions) || customPermissions.length === 0) {
        throw new AppError(400, 'Sélectionnez au moins une permission valide.');
      }
      const targetRole = (validRole || member.role) as Role;
      const ceiling = ROLE_PERMISSION_CEILING[targetRole] || [];
      const invalidPerm = customPermissions.find((p) => !ceiling.includes(p as Permission));
      if (invalidPerm !== undefined) {
        throw new AppError(
          400,
          `Permission invalide ou non autorisée pour ce rôle : ${String(invalidPerm)}.`,
        );
      }
      boundedPerms = Array.from(new Set(customPermissions)) as Permission[];
    }

    await restaurantRepository.updateStaffMember(
      member.id,
      rid,
      member.user_id,
      {
        status: validStatus,
        role: validRole,
        customPermissions: boundedPerms,
        fullName: typeof fullName === 'string' ? fullName.trim() : undefined,
        email: nextEmailUpdate,
        username: nextUsernameUpdate,
        phone: phone !== undefined ? String(phone || '').trim() || null : undefined,
        passwordHash,
        pinHash,
        employmentType:
          employmentType === 'HOURLY' ||
          employmentType === 'MONTHLY' ||
          employmentType === 'SALARIED' ||
          employmentType === 'HYBRID'
            ? (employmentType === 'MONTHLY' ? 'SALARIED' : employmentType)
            : undefined,
        baseSalaryXof:
          baseSalaryXof !== undefined && Number.isFinite(Number(baseSalaryXof))
            ? Math.max(0, Math.round(Number(baseSalaryXof)))
            : undefined,
        hourlyRateXof:
          hourlyRateXof !== undefined && Number.isFinite(Number(hourlyRateXof))
            ? Math.max(0, Math.round(Number(hourlyRateXof)))
            : undefined,
        defaultBonusXof:
          defaultBonusXof !== undefined && Number.isFinite(Number(defaultBonusXof))
            ? Math.max(0, Math.round(Number(defaultBonusXof)))
            : undefined,
      },
      trx,
    );

    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'STAFF_UPDATED',
      targetType: 'MEMBER',
      targetId: member.id,
      details: `status=${status || 'unchanged'} role=${role || 'unchanged'}`,
    });
  });
}

export async function deleteStaff(auth: AuthContext, memberId: string) {
  const rid = auth.restaurantId!;
  await withTransaction(async (trx) => {
    const member = await restaurantRepository.findMemberById(memberId, rid, trx);
    if (!member) {
      throw new AppError(404, 'Membre introuvable.');
    }
    if (auth.role === 'MANAGER' && (member.role === 'OWNER' || member.role === 'MANAGER')) {
      throw new AppError(
        403,
        'Un gérant ne peut pas supprimer le propriétaire ou un autre gérant.',
      );
    }
    if (member.role === 'OWNER') {
      throw new AppError(400, 'Impossible de supprimer le propriétaire principal.');
    }
    if (member.user_id === auth.userId) {
      throw new AppError(400, 'Vous ne pouvez pas supprimer votre propre compte actif.');
    }

    await restaurantRepository.deleteStaffMember(
      member.id,
      rid,
      member.user_id,
      trx,
    );
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'STAFF_DELETED',
      targetType: 'MEMBER',
      targetId: member.id,
      details: member.currentEmail || member.currentUsername || member.fullName,
    });
  });
}

export async function getCustomers(rid: string) {
  return restaurantRepository.findCustomers(rid);
}

export async function createCustomer(rid: string, body: Record<string, unknown>) {
  const { fullName, phone, email, preferences, creditLimitXof } = body || {};
  if (typeof fullName !== 'string' || typeof phone !== 'string') {
    throw new AppError(400, 'Nom et téléphone requis.');
  }
  return restaurantRepository.createCustomer({
    rid,
    fullName: fullName.trim(),
    phone: phone.trim(),
    email: String(email || '').trim(),
    preferences: String(preferences || '').trim(),
    creditLimitXof:
      creditLimitXof !== undefined && Number.isFinite(Number(creditLimitXof))
        ? Math.max(0, Math.round(Number(creditLimitXof)))
        : undefined,
  });
}

export async function updateCustomer(
  rid: string,
  customerId: string,
  body: Record<string, unknown>,
) {
  const existing = await restaurantRepository.findCustomerById(customerId, rid);
  if (!existing) {
    throw new AppError(404, 'Client introuvable.');
  }
  const { fullName, phone, email, preferences, creditLimitXof } = body || {};
  if (fullName !== undefined && (typeof fullName !== 'string' || fullName.trim().length < 2)) {
    throw new AppError(400, 'Nom du client invalide.');
  }
  if (phone !== undefined && (typeof phone !== 'string' || phone.trim().length < 4)) {
    throw new AppError(400, 'Téléphone invalide.');
  }
  await restaurantRepository.updateCustomer(customerId, rid, {
    fullName: typeof fullName === 'string' ? fullName.trim() : undefined,
    phone: typeof phone === 'string' ? phone.trim() : undefined,
    email: typeof email === 'string' ? email.trim() : undefined,
    preferences: typeof preferences === 'string' ? preferences.trim() : undefined,
    creditLimitXof:
      creditLimitXof !== undefined && Number.isFinite(Number(creditLimitXof))
        ? Math.max(0, Math.round(Number(creditLimitXof)))
        : undefined,
  });
}

export async function deleteCustomer(auth: AuthContext, customerId: string) {
  const rid = auth.restaurantId!;
  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findCustomerById(customerId, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Client introuvable.');
    }
    await restaurantRepository.deleteCustomer(customerId, rid, trx);
    await recordAudit(trx, {
      actorUserId: auth.userId,
      actorEmail: auth.email,
      actorRole: auth.role,
      restaurantId: rid,
      action: 'CUSTOMER_DELETED',
      targetType: 'CUSTOMER',
      targetId: customerId,
    });
  });
}

export async function getReservations(
  rid: string,
  filters?: { date?: unknown; status?: unknown },
) {
  const cleanDate =
    typeof filters?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(filters.date.trim())
      ? filters.date.trim()
      : undefined;
  const cleanStatus =
    typeof filters?.status === 'string' &&
    ['ALL', 'PENDING', 'CONFIRMED', 'SEATED', 'COMPLETED', 'CANCELLED', 'EXPIRED'].includes(
      filters.status.trim(),
    )
      ? filters.status.trim()
      : undefined;
  return restaurantRepository.findReservations(rid, {
    date: cleanDate,
    status: cleanStatus,
  });
}

async function sendReservationWhatsappInternal(
  rid: string,
  reservationId: string,
  options?: { customMessage?: string; confirmReservation?: boolean },
) {
  const reservation = await restaurantRepository.findReservationById(reservationId, rid);
  if (!reservation) {
    throw new AppError(404, 'Réservation introuvable.');
  }
  const { resto } = await restaurantRepository.findRestaurantSettings(rid);
  const dateText = new Date(reservation.reservedAt).toLocaleString('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const tableInfo = reservation.tableLabel ? ` (Table ${reservation.tableLabel})` : '';
  const statusLabel =
    reservation.status === 'CANCELLED'
      ? 'annulée'
      : reservation.status === 'SEATED'
        ? 'en cours'
        : 'confirmée';
  const defaultBody = [
    `Bonjour ${reservation.customerName},`,
    `Votre réservation chez *${String(resto.name || 'Resto’MAX')}* est *${statusLabel}*.`,
    `Date : ${dateText}`,
    `Personnes : ${reservation.partySize}${tableInfo}`,
    resto.address ? `Adresse : ${String(resto.address)}, ${String(resto.city || '')}` : '',
    `À très bientôt !`,
  ]
    .filter(Boolean)
    .join('\n');

  const messageBody =
    typeof options?.customMessage === 'string' && options.customMessage.trim().length > 0
      ? options.customMessage.trim().slice(0, 4096)
      : defaultBody;

  const result = await sendWhatsappMessage({
    restaurantId: rid,
    reservationId,
    recipientPhone: reservation.customerPhone,
    messageType: 'RESERVATION_CONFIRM',
    body: messageBody,
    config: {
      enabled: Boolean(resto.whatsappEnabled),
      phoneNumberId: String(resto.whatsappPhoneNumberId || ''),
      accessToken: String(resto.whatsappAccessToken || ''),
    },
    kx: getKnex(),
  });

  const nowIso = new Date().toISOString();
  const shouldMarkConfirmed =
    result.dispatched || options?.confirmReservation === true;

  await restaurantRepository.updateReservationWhatsappDispatch(
    reservationId,
    rid,
    {
      whatsappLastStatus: result.status,
      whatsappConfirmedAt: shouldMarkConfirmed ? nowIso : undefined,
      whatsappLastMessageId: result.externalMessageId,
      promoteToConfirmed: options?.confirmReservation !== false && reservation.status === 'PENDING',
    },
  );

  return {
    ...result,
    body: messageBody,
    whatsappConfirmedAt: shouldMarkConfirmed ? nowIso : reservation.whatsappConfirmedAt,
  };
}

const ACTIVE_RESERVATION_STATUSES = ['PENDING', 'CONFIRMED', 'SEATED'];

export async function createReservation(rid: string, body: Record<string, unknown>) {
  const {
    customerName,
    customerPhone,
    customerEmail,
    partySize,
    durationMinutes,
    reservedAt,
    tableId,
    notes,
    depositPaidXof,
    notifyWhatsapp,
  } = body || {};
  if (
    typeof customerName !== 'string' ||
    typeof customerPhone !== 'string' ||
    typeof reservedAt !== 'string'
  ) {
    throw new AppError(400, 'Champs de réservation incomplets.');
  }
  const parsedAtMs = Date.parse(reservedAt);
  if (!Number.isFinite(parsedAtMs)) {
    throw new AppError(400, 'Date/heure de réservation invalide.');
  }
  const cleanPartySize = Math.max(1, Math.min(100, Math.round(Number(partySize || 2))));
  const cleanDuration =
    durationMinutes !== undefined && Number.isFinite(Number(durationMinutes))
      ? Math.max(15, Math.min(720, Math.round(Number(durationMinutes))))
      : 120;
  const cleanTableId =
    typeof tableId === 'string' && tableId.trim() ? tableId.trim() : null;

  const id = await withTransaction(async (trx) => {
    if (cleanTableId) {
      await restaurantRepository.assertTableReservationSlotAvailable(
        {
          rid,
          tableId: cleanTableId,
          partySize: cleanPartySize,
          reservedAt,
          durationMinutes: cleanDuration,
        },
        trx,
      );
    }

    return restaurantRepository.createReservation(
      {
        rid,
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        customerEmail: typeof customerEmail === 'string' ? customerEmail.trim() : '',
        partySize: cleanPartySize,
        durationMinutes: cleanDuration,
        reservedAt,
        tableId: cleanTableId,
        notes: String(notes || '').trim(),
        depositPaidXof: Number.isFinite(Number(depositPaidXof))
          ? Math.max(0, Math.round(Number(depositPaidXof)))
          : 0,
      },
      trx,
    );
  });

  broadcastRestaurantEvent(rid, 'reservation:created', { reservationId: id });

  let whatsappResult = null;
  if (notifyWhatsapp === true) {
    whatsappResult = await sendReservationWhatsappInternal(rid, id);
  }
  return { id, whatsappResult };
}

function assertReservationTransitionAllowed(
  currentStatus: string,
  nextStatus: string,
) {
  if (currentStatus === nextStatus) return;
  if (
    currentStatus === 'CANCELLED' ||
    currentStatus === 'COMPLETED' ||
    currentStatus === 'EXPIRED'
  ) {
    throw new AppError(
      409,
      `Une réservation au statut ${currentStatus} est définitive et ne peut plus être modifiée.`,
    );
  }
  if (nextStatus === 'CANCELLED') return;
  const order: Record<string, number> = {
    PENDING: 0,
    CONFIRMED: 1,
    SEATED: 2,
    COMPLETED: 3,
  };
  if (
    order[currentStatus] === undefined ||
    order[nextStatus] === undefined ||
    order[nextStatus] < order[currentStatus]
  ) {
    throw new AppError(
      409,
      `Transition de réservation impossible (${currentStatus} -> ${nextStatus}).`,
    );
  }
}

export async function updateReservationStatus(
  rid: string,
  id: string,
  status: unknown,
) {
  const valid = ['PENDING', 'CONFIRMED', 'SEATED', 'COMPLETED', 'CANCELLED'];
  if (!valid.includes(String(status))) {
    throw new AppError(400, 'Statut invalide.');
  }
  const nextStatus = String(status);
  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findReservationById(id, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Réservation introuvable.');
    }
    assertReservationTransitionAllowed(String(existing.status), nextStatus);
    if (existing.tableId && ACTIVE_RESERVATION_STATUSES.includes(nextStatus)) {
      await restaurantRepository.assertTableReservationSlotAvailable(
        {
          rid,
          tableId: existing.tableId,
          partySize: Number(existing.partySize || 1),
          reservedAt: existing.reservedAt,
          durationMinutes: Number(existing.durationMinutes || 120),
          excludeReservationId: id,
        },
        trx,
      );
    }
    await restaurantRepository.updateReservationStatus(id, rid, nextStatus, trx);
  });
  broadcastRestaurantEvent(rid, 'reservation:updated', { reservationId: id, status });
}

export async function updateReservation(
  rid: string,
  id: string,
  body: Record<string, unknown>,
) {
  const {
    customerName,
    customerPhone,
    customerEmail,
    partySize,
    durationMinutes,
    reservedAt,
    tableId,
    status,
    notes,
    depositPaidXof,
  } = body || {};
  if (
    status !== undefined &&
    !['PENDING', 'CONFIRMED', 'SEATED', 'COMPLETED', 'CANCELLED'].includes(String(status))
  ) {
    throw new AppError(400, 'Statut de réservation invalide.');
  }

  await withTransaction(async (trx) => {
    const existing = await restaurantRepository.findReservationById(id, rid, trx);
    if (!existing) {
      throw new AppError(404, 'Réservation introuvable.');
    }
    if (status !== undefined) {
      assertReservationTransitionAllowed(String(existing.status), String(status));
    }

    let resolvedTableId: string | null | undefined = undefined;
    if (tableId !== undefined) {
      if (tableId === null || tableId === '') {
        resolvedTableId = null;
      } else if (typeof tableId === 'string') {
        resolvedTableId = tableId.trim();
      }
    }

    const effectiveTableId =
      resolvedTableId !== undefined ? resolvedTableId : existing.tableId;
    const effectivePartySize =
      partySize !== undefined && Number.isFinite(Number(partySize))
        ? Math.max(1, Math.min(100, Math.round(Number(partySize))))
        : Number(existing.partySize || 1);
    const effectiveDuration =
      durationMinutes !== undefined && Number.isFinite(Number(durationMinutes))
        ? Math.max(15, Math.min(720, Math.round(Number(durationMinutes))))
        : Number(existing.durationMinutes || 120);
    const effectiveReservedAt =
      typeof reservedAt === 'string' && reservedAt.trim()
        ? reservedAt.trim()
        : existing.reservedAt;
    const effectiveStatus = status !== undefined ? String(status) : existing.status;

    if (effectiveTableId && ACTIVE_RESERVATION_STATUSES.includes(effectiveStatus)) {
      await restaurantRepository.assertTableReservationSlotAvailable(
        {
          rid,
          tableId: effectiveTableId,
          partySize: effectivePartySize,
          reservedAt: effectiveReservedAt,
          durationMinutes: effectiveDuration,
          excludeReservationId: id,
        },
        trx,
      );
    }

    await restaurantRepository.updateReservation(
      id,
      rid,
      {
        customerName:
          typeof customerName === 'string' && customerName.trim().length >= 2
            ? customerName.trim()
            : undefined,
        customerPhone:
          typeof customerPhone === 'string' && customerPhone.trim().length >= 4
            ? customerPhone.trim()
            : undefined,
        customerEmail: typeof customerEmail === 'string' ? customerEmail.trim() : undefined,
        partySize:
          partySize !== undefined && Number.isFinite(Number(partySize))
            ? effectivePartySize
            : undefined,
        durationMinutes:
          durationMinutes !== undefined && Number.isFinite(Number(durationMinutes))
            ? effectiveDuration
            : undefined,
        reservedAt:
          typeof reservedAt === 'string' && reservedAt.trim()
            ? reservedAt.trim()
            : undefined,
        tableId: resolvedTableId,
        status: status !== undefined ? String(status) : undefined,
        notes: typeof notes === 'string' ? notes.trim() : undefined,
        depositPaidXof:
          depositPaidXof !== undefined && Number.isFinite(Number(depositPaidXof))
            ? Math.max(0, Math.round(Number(depositPaidXof)))
            : undefined,
      },
      trx,
    );
  });
  broadcastRestaurantEvent(rid, 'reservation:updated', { reservationId: id });
}

export async function sendReservationWhatsapp(
  auth: AuthContext,
  reservationId: string,
  body?: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const customMessage =
    typeof body?.customMessage === 'string' ? body.customMessage : undefined;
  const confirmReservation =
    typeof body?.confirmReservation === 'boolean' ? body.confirmReservation : true;
  const result = await sendReservationWhatsappInternal(rid, reservationId, {
    customMessage,
    confirmReservation,
  });
  await recordAudit(getKnex(), {
    actorUserId: auth.userId,
    actorEmail: auth.email,
    actorRole: auth.role,
    restaurantId: rid,
    action: 'WHATSAPP_RESERVATION_SENT',
    targetType: 'RESERVATION',
    targetId: reservationId,
    details: `${result.recipientPhone} -> ${result.status}`,
  });
  broadcastRestaurantEvent(rid, 'reservation:updated', {
    reservationId,
    whatsappStatus: result.status,
  });
  return result;
}

export async function sendOrderWhatsappReceipt(
  auth: AuthContext,
  orderId: string,
  body: Record<string, unknown>,
) {
  const rid = auth.restaurantId!;
  const phoneNumber =
    typeof body?.phoneNumber === 'string' ? body.phoneNumber.trim() : '';
  if (!phoneNumber || phoneNumber.replace(/[^\d]/g, '').length < 6) {
    throw new AppError(400, 'Numéro WhatsApp client valide requis.');
  }
  const found = await restaurantRepository.findOrderForReceipt(orderId, rid);
  if (!found) {
    throw new AppError(404, 'Commande introuvable.');
  }
  const { resto } = await restaurantRepository.findRestaurantSettings(rid);
  const itemLines = found.items.map(
    (it) =>
      `- ${it.quantity}x ${it.name}${it.optionsSummary ? ` (${it.optionsSummary})` : ''} : ${Number(it.lineTotalXof).toLocaleString('fr-FR')} FCFA`,
  );
  const receiptBody = [
    `*Reçu digital · ${String(resto.name || 'Resto’MAX')}*`,
    `Commande : ${found.order.orderNumber}${found.order.tableLabel ? ` · Table ${found.order.tableLabel}` : ''}`,
    `Client : ${found.order.customerName}`,
    `----------------`,
    ...itemLines,
    `----------------`,
    `Total : *${Number(found.order.totalXof).toLocaleString('fr-FR')} FCFA*`,
    `Payé : ${Number(found.order.paidXof).toLocaleString('fr-FR')} FCFA`,
    `Merci de votre visite !`,
  ].join('\n');

  const result = await sendWhatsappMessage({
    restaurantId: rid,
    recipientPhone: phoneNumber,
    messageType: 'RECEIPT',
    body: receiptBody,
    config: {
      enabled: Boolean(resto.whatsappEnabled),
      phoneNumberId: String(resto.whatsappPhoneNumberId || ''),
      accessToken: String(resto.whatsappAccessToken || ''),
    },
    kx: getKnex(),
  });

  await recordAudit(getKnex(), {
    actorUserId: auth.userId,
    actorEmail: auth.email,
    actorRole: auth.role,
    restaurantId: rid,
    action: 'WHATSAPP_RECEIPT_SENT',
    targetType: 'ORDER',
    targetId: orderId,
    details: `${result.recipientPhone} -> ${result.status}`,
  });

  return { ...result, body: receiptBody };
}

export async function getWhatsappLogs(rid: string) {
  assertTenantId(rid);
  return restaurantRepository.findWhatsappLogs(rid);
}
