import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  ShieldOff,
  User,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { apiFetch } from '../services/api';
import { useAuth } from '../app/providers/AuthProvider';
import { useToast } from '../components/Toast';

interface SuperAdminStatusResponse {
  eligible: boolean;
  locked: boolean;
  mode: 'LOCKED' | 'FIRST_BOOTSTRAP' | 'PENDING_INVITE' | 'DEV_INITIAL_CLAIM';
  bootstrapSecretRequired: boolean;
  lockedAt?: string | null;
  hasDemoAccount?: boolean;
  pendingSuperAdmin?: {
    fullName: string;
    email: string | null;
  } | null;
}

interface SuperAdminTokenValidation {
  valid: boolean;
  reason?: 'MISSING' | 'INVALID' | 'USED' | 'EXPIRED';
  expiresAt?: string;
  fullName?: string;
  email?: string | null;
}

export function ActivateFirstSuperAdminPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { bootstrapFirstSuperAdmin, activateSuperAdminByToken } = useAuth();
  const initialToken = (params.get('token') || '').trim();

  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<SuperAdminStatusResponse | null>(null);
  const [tokenValidation, setTokenValidation] =
    useState<SuperAdminTokenValidation | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [disableDemoSuperAdmin, setDisableDemoSuperAdmin] = useState(true);
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    const promises: [
      Promise<SuperAdminStatusResponse>,
      Promise<SuperAdminTokenValidation | null>,
    ] = [
      apiFetch<SuperAdminStatusResponse>(
        '/api/auth/superadmin-activation/status',
      ),
      initialToken
        ? apiFetch<SuperAdminTokenValidation>(
            `/api/auth/superadmin-activation/validate?token=${encodeURIComponent(initialToken)}`,
          )
        : Promise.resolve(null),
    ];

    Promise.all(promises)
      .then(([statusRes, tokenRes]) => {
        if (!active) return;
        setStatus(statusRes);
        setTokenValidation(tokenRes);
        if (tokenRes?.valid) {
          setFullName(tokenRes.fullName || '');
          setEmail(tokenRes.email || '');
        } else if (statusRes.pendingSuperAdmin) {
          setFullName(statusRes.pendingSuperAdmin.fullName || '');
          setEmail(statusRes.pendingSuperAdmin.email || '');
        }
      })
      .catch(() => {
        if (!active) return;
        setStatus(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [initialToken]);

  const isTokenMode = Boolean(initialToken);
  const hasMinLen = password.length >= 10;
  const hasStrongMix =
    /[a-z]/.test(password) && /[A-Z]/.test(password) && /\d/.test(password);
  const passwordsMatch = Boolean(password && password === confirmPassword);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasMinLen) {
      notify(
        'Le mot de passe Super-Admin doit contenir au moins 10 caractères.',
        'error',
      );
      return;
    }
    if (!passwordsMatch) {
      notify('Les mots de passe ne correspondent pas.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      if (isTokenMode) {
        await activateSuperAdminByToken({
          token: initialToken,
          newPassword: password,
          ...(fullName.trim().length >= 2 ? { fullName: fullName.trim() } : {}),
          ...(phone.trim() ? { phone: phone.trim() } : {}),
        });
      } else {
        await bootstrapFirstSuperAdmin({
          fullName: fullName.trim(),
          email: email.trim(),
          phone: phone.trim() || undefined,
          password,
          ...(status?.bootstrapSecretRequired && bootstrapSecret.trim()
            ? { bootstrapSecret: bootstrapSecret.trim() }
            : {}),
          ...(status?.hasDemoAccount ? { disableDemoSuperAdmin } : {}),
        });
      }
      setDone(true);
      notify(
        'Premier compte Super-Admin activé et verrouillé avec succès.',
        'success',
      );
      setTimeout(() => navigate('/superadmin'), 900);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : 'Impossible d’activer le compte Super-Admin.',
        'error',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const tokenInvalid =
    isTokenMode && tokenValidation && !tokenValidation.valid
      ? tokenValidation.reason
      : null;

  return (
    <div className="min-h-screen bg-[#F5F7FA] flex flex-col justify-center py-10 px-4 sm:px-6 lg:px-8">
      <div className="max-w-lg w-full mx-auto">
        <div className="flex items-center justify-between gap-4 mb-6">
          <Link
            to="/connexion"
            className="inline-flex items-center gap-2 text-xs font-medium text-[#64748B] hover:text-[#182333]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Retour à la connexion</span>
          </Link>
          <Link
            to="/activer-proprietaire"
            className="text-xs font-medium text-[#64748B] hover:text-[#182333]"
          >
            Activation propriétaire
          </Link>
        </div>

        <div
          className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm space-y-6"
          data-testid="activate-superadmin-page"
        >
          <div>
            <BrandLogo theme="light" />
            <h1 className="mt-4 text-2xl font-extrabold text-[#182333]">
              {isTokenMode
                ? 'Activation du compte Super-Admin'
                : 'Activation du premier Super-Admin'}
            </h1>
            <p className="mt-1 text-sm text-[#64748B]">
              Initialisation unique et sécurisée de l’administration globale de la plateforme Resto’MAX.
            </p>
          </div>

          {done ? (
            <div
              className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-3"
              data-testid="activate-superadmin-success"
            >
              <CheckCircle2 className="w-5 h-5 text-[#14B8A6] shrink-0" />
              <div>
                <p className="font-bold">Super-Administrateur activé</p>
                <p>
                  L’initialisation initiale est désormais verrouillée. Redirection vers le portail…
                </p>
              </div>
            </div>
          ) : loading ? (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-[#64748B]">
              Vérification de l’état d’initialisation de la plateforme…
            </div>
          ) : tokenInvalid ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">
                    {tokenInvalid === 'EXPIRED'
                      ? 'Ce lien d’activation Super-Admin a expiré.'
                      : tokenInvalid === 'USED'
                        ? 'Ce lien d’activation Super-Admin a déjà été utilisé.'
                        : 'Lien d’activation Super-Admin invalide.'}
                  </p>
                  <p className="text-rose-700">
                    Connectez-vous ou vérifiez l’état d’initialisation de votre environnement.
                  </p>
                </div>
              </div>
              <Link
                to="/connexion"
                className="block w-full text-center py-2.5 rounded-lg bg-[#182333] hover:bg-[#223044] text-white text-xs font-bold"
              >
                Aller à la page de connexion
              </Link>
            </div>
          ) : !isTokenMode && status?.locked ? (
            <div className="space-y-4" data-testid="activate-superadmin-locked">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-[#182333] flex items-start gap-3">
                <ShieldOff className="w-5 h-5 text-[#14B8A6] shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">
                    Initialisation Super-Admin déjà verrouillée
                  </p>
                  <p className="text-[#64748B]">
                    Le premier Super-Administrateur a déjà été activé sur cette plateforme. Pour des raisons de sécurité, la création publique d’un Super-Admin est définitivement désactivée.
                  </p>
                </div>
              </div>
              <Link
                to="/connexion"
                className="block w-full text-center py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-bold"
              >
                Se connecter au portail Super-Admin
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="p-3.5 rounded-xl bg-[#F5F7FA] border border-slate-200 text-xs text-[#182333] flex items-start gap-2.5">
                <ShieldCheck className="w-4 h-4 text-[#FF8738] shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-bold">
                    {isTokenMode
                      ? 'Invitation Super-Admin à usage unique'
                      : status?.mode === 'DEV_INITIAL_CLAIM'
                        ? 'Environnement de démonstration · Prise de contrôle administrateur'
                        : 'Première activation de la plateforme'}
                  </p>
                  <p className="text-[#64748B]">
                    {isTokenMode
                      ? `Compte associé : ${tokenValidation?.email || email}`
                      : 'Dès validation de ce formulaire, cette page sera automatiquement verrouillée pour toute nouvelle création.'}
                  </p>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#182333] mb-1">
                  Nom complet du Super-Administrateur
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    required
                    type="text"
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Ex : Kouamé Jean-Marc"
                    data-testid="superadmin-fullname-input"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                </div>
              </div>

              {!isTokenMode && (
                <div>
                  <label className="block text-xs font-semibold text-[#182333] mb-1">
                    Adresse e-mail administrateur
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      required
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@votre-domaine.ci"
                      data-testid="superadmin-email-input"
                      className="w-full pl-9 pr-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#182333] mb-1">
                  Téléphone (optionnel)
                </label>
                <div className="relative">
                  <Phone className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+225 07 00 00 00 00"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#182333] mb-1">
                  Mot de passe maître (minimum 10 caractères)
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    required
                    minLength={10}
                    type={showPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 10 caractères"
                    data-testid="superadmin-password-input"
                    className="w-full pl-9 pr-10 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    aria-label="Afficher le mot de passe"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#182333] cursor-pointer"
                  >
                    {showPwd ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#182333] mb-1">
                  Confirmer le mot de passe maître
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    required
                    minLength={10}
                    type={showConfirmPwd ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••••"
                    data-testid="superadmin-confirm-input"
                    className="w-full pl-9 pr-10 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPwd((v) => !v)}
                    aria-label="Afficher la confirmation"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#182333] cursor-pointer"
                  >
                    {showConfirmPwd ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              {!isTokenMode && status?.bootstrapSecretRequired && (
                <div>
                  <label className="block text-xs font-semibold text-[#182333] mb-1">
                    Clé d’initialisation serveur (SUPERADMIN_BOOTSTRAP_SECRET)
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      required
                      type="password"
                      value={bootstrapSecret}
                      onChange={(e) => setBootstrapSecret(e.target.value)}
                      placeholder="Saisissez la clé d’initialisation"
                      data-testid="superadmin-bootstrap-secret-input"
                      className="w-full pl-9 pr-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                    />
                  </div>
                </div>
              )}

              {!isTokenMode && status?.hasDemoAccount && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={disableDemoSuperAdmin}
                    onChange={(e) => setDisableDemoSuperAdmin(e.target.checked)}
                    className="mt-0.5 rounded border-amber-400 text-[#FF8738] focus:ring-[#FF8738]"
                  />
                  <span>
                    Suspendre automatiquement le compte Super-Admin de démonstration (
                    <span className="font-mono">superadmin@restomax.ci</span>) après activation de mon compte personnel.
                  </span>
                </label>
              )}

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] space-y-1">
                <p
                  className={
                    hasMinLen
                      ? 'text-emerald-700 font-semibold'
                      : 'text-slate-500'
                  }
                >
                  {hasMinLen ? '✓' : '•'} Au moins 10 caractères
                </p>
                <p
                  className={
                    hasStrongMix
                      ? 'text-emerald-700 font-semibold'
                      : 'text-slate-500'
                  }
                >
                  {hasStrongMix ? '✓' : '•'} Majuscule, minuscule et chiffre (recommandé)
                </p>
                <p
                  className={
                    passwordsMatch
                      ? 'text-emerald-700 font-semibold'
                      : 'text-slate-500'
                  }
                >
                  {passwordsMatch ? '✓' : '•'} Confirmation identique
                </p>
              </div>

              <button
                type="submit"
                disabled={submitting}
                data-testid="activate-superadmin-submit-btn"
                className="w-full py-2.5 rounded-lg bg-[#182333] hover:bg-[#223044] text-white font-semibold text-sm transition-colors cursor-pointer disabled:opacity-60"
              >
                {submitting
                  ? 'Activation sécurisée…'
                  : isTokenMode
                    ? 'Activer mon compte Super-Admin'
                    : 'Créer et activer le premier Super-Admin'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
