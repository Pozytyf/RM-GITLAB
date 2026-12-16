import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  UserCheck,
} from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo';
import { apiFetch } from '../services/api';
import { useAuth } from '../app/providers/AuthProvider';
import { useToast } from '../components/Toast';
import { getRoleLabel } from '../utils/format';

interface InviteValidationResult {
  valid: boolean;
  reason?: 'MISSING' | 'INVALID' | 'USED' | 'EXPIRED';
  expiresAt?: string;
  employeeName?: string;
  email?: string;
  role?: string;
  restaurantName?: string;
}

export function ActivateStaffPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { notify } = useToast();
  const { activateStaffAccount } = useAuth();
  const initialToken = params.get('token') || '';

  const [token, setToken] = useState(initialToken);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pin, setPin] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [showConfirmPwd, setShowConfirmPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  const [inviteCheck, setInviteCheck] = useState<{
    checking: boolean;
    data: InviteValidationResult | null;
  }>({
    checking: Boolean(initialToken),
    data: null,
  });

  useEffect(() => {
    if (!initialToken.trim()) {
      setInviteCheck({ checking: false, data: null });
      return;
    }
    let active = true;
    setInviteCheck({ checking: true, data: null });
    apiFetch<InviteValidationResult>(
      `/api/auth/staff-invite/validate?token=${encodeURIComponent(initialToken.trim())}`,
    )
      .then((res) => {
        if (!active) return;
        setInviteCheck({ checking: false, data: res });
      })
      .catch(() => {
        if (!active) return;
        setInviteCheck({ checking: false, data: null });
      });
    return () => {
      active = false;
    };
  }, [initialToken]);

  const hasMinLen = newPassword.length >= 8;
  const hasLetterAndDigit = /[a-zA-Z]/.test(newPassword) && /\d/.test(newPassword);
  const passwordsMatch = Boolean(newPassword && newPassword === confirmPassword);
  const pinValid = pin.length === 0 || /^\d{4,6}$/.test(pin);

  const remainingHours =
    inviteCheck.data?.valid && inviteCheck.data.expiresAt
      ? Math.max(
          1,
          Math.ceil(
            (new Date(inviteCheck.data.expiresAt).getTime() - Date.now()) / 3600000,
          ),
        )
      : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasMinLen) {
      notify('Le mot de passe doit contenir au moins 8 caractères.', 'error');
      return;
    }
    if (!passwordsMatch) {
      notify('Les mots de passe ne correspondent pas.', 'error');
      return;
    }
    if (!pinValid) {
      notify('Le code PIN POS doit contenir entre 4 et 6 chiffres.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      await activateStaffAccount({
        token: token.trim(),
        newPassword,
        pin: pin.trim() || undefined,
      });
      setDone(true);
      notify('Compte activé ! Bienvenue dans votre espace Resto’MAX.', 'success');
      setTimeout(() => navigate('/app'), 1000);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Lien d’invitation invalide ou expiré.',
        'error',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const invalidReason = inviteCheck.data && !inviteCheck.data.valid
    ? inviteCheck.data.reason
    : null;

  return (
    <div className="min-h-screen bg-[#F5F7FA] flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full mx-auto">
        <div className="mb-6">
          <Link
            to="/connexion"
            className="inline-flex items-center gap-2 text-xs font-medium text-[#64748B] hover:text-[#182333]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Retour à la connexion</span>
          </Link>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm space-y-6">
          <div>
            <BrandLogo theme="light" />
            <h1 className="mt-4 text-2xl font-extrabold text-[#182333]">
              Activation de votre compte
            </h1>
            <p className="mt-1 text-sm text-[#64748B]">
              Définissez votre mot de passe personnel pour accéder à votre espace de service.
            </p>
          </div>

          {done ? (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              <div>
                <p className="font-bold">Compte activé avec succès !</p>
                <p>Ouverture de votre session en cours...</p>
              </div>
            </div>
          ) : inviteCheck.checking ? (
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-[#64748B]">
              Vérification de votre lien d’invitation sécurisé...
            </div>
          ) : invalidReason ? (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-900 flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="font-bold">
                    {invalidReason === 'EXPIRED'
                      ? 'Cette invitation a expiré.'
                      : invalidReason === 'USED'
                        ? 'Ce lien d’activation a déjà été utilisé.'
                        : 'Lien d’invitation invalide.'}
                  </p>
                  <p className="text-rose-700">
                    Demandez à votre manager ou au propriétaire de renvoyer une nouvelle invitation depuis l’onglet Équipe.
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
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {inviteCheck.data?.valid && (
                <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 space-y-1">
                  <div className="flex items-center gap-2 font-bold">
                    <UserCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      {inviteCheck.data.employeeName} ·{' '}
                      {getRoleLabel(inviteCheck.data.role || '')}
                    </span>
                  </div>
                  <p className="text-emerald-800">
                    Établissement : <strong>{inviteCheck.data.restaurantName}</strong>
                  </p>
                  {remainingHours && (
                    <p className="text-[11px] text-emerald-700 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 shrink-0" />
                      <span>Invitation à usage unique · Valable encore {remainingHours} h</span>
                    </p>
                  )}
                </div>
              )}

              {!initialToken && (
                <div>
                  <label className="block text-xs font-semibold text-[#182333] mb-1">
                    Code d’invitation
                  </label>
                  <input
                    required
                    type="text"
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                    placeholder="Collez le jeton d’activation reçu"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#182333] mb-1">
                  Mot de passe personnel
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    required
                    minLength={8}
                    type={showPwd ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 caractères"
                    className="w-full pl-9 pr-10 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    aria-label="Afficher le mot de passe"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#182333] cursor-pointer"
                  >
                    {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#182333] mb-1">
                  Confirmer le mot de passe
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    required
                    minLength={8}
                    type={showConfirmPwd ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full pl-9 pr-10 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPwd((v) => !v)}
                    aria-label="Afficher la confirmation"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-[#182333] cursor-pointer"
                  >
                    {showConfirmPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#182333] mb-1">
                  Code PIN rapide caisse / badgeuse (optionnel, 4 à 6 chiffres)
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/[^\d]/g, ''))}
                    placeholder="Ex : 2468"
                    className="w-full pl-9 pr-3.5 py-2.5 rounded-lg border border-slate-300 text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-[11px] space-y-1">
                <p className={hasMinLen ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                  {hasMinLen ? '✓' : '•'} Au moins 8 caractères
                </p>
                <p className={hasLetterAndDigit ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                  {hasLetterAndDigit ? '✓' : '•'} Contient lettres et chiffres (recommandé)
                </p>
                <p className={passwordsMatch ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                  {passwordsMatch ? '✓' : '•'} Confirmation identique
                </p>
              </div>

              <button
                type="submit"
                disabled={submitting}
                data-testid="activate-staff-submit-btn"
                className="w-full py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white font-semibold text-sm transition-colors cursor-pointer disabled:opacity-60"
              >
                {submitting ? 'Activation en cours...' : 'Activer mon compte et me connecter'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
