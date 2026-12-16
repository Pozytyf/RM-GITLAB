import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ShieldCheck, UserCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BrandLogo } from '../components/BrandLogo';
import { LanguageSwitcher } from '../components/LanguageSwitcher';
import { PasswordInput } from '../components/PasswordInput';
import { useAuth } from '../app/providers/AuthProvider';
import { useToast } from '../components/Toast';
import { apiFetch } from '../services/api';

export function LoginPage() {
  const { t } = useTranslation();
  const { login } = useAuth();
  const { notify } = useToast();
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [superAdminBootstrapEligible, setSuperAdminBootstrapEligible] =
    useState(false);

  useEffect(() => {
    let active = true;
    apiFetch<{ eligible?: boolean }>('/api/auth/superadmin-activation/status')
      .then((res) => {
        if (active && res?.eligible) {
          setSuperAdminBootstrapEligible(true);
        }
      })
      .catch(() => {
        // Ignore if status check fails silently
      });
    return () => {
      active = false;
    };
  }, []);

  const performLogin = async (targetIdentifier: string, targetPass: string) => {
    setSubmitting(true);
    try {
      const user = await login(targetIdentifier, targetPass);
      if (
        user.role !== 'SUPER_ADMIN' &&
        Boolean(user.email) &&
        user.emailVerified === false
      ) {
        notify(
          'Veuillez valider votre adresse e-mail avant d’accéder à votre établissement.',
          'info',
        );
        navigate('/verifier-email');
        return;
      }
      const isStandalone =
        typeof window !== 'undefined' &&
        (window.matchMedia('(display-mode: standalone)').matches ||
          (window.navigator as unknown as { standalone?: boolean })
            .standalone === true);

      notify(t('auth.welcomeToast', { name: user.fullName }), 'success');
      if (user.role === 'SUPER_ADMIN') {
        navigate('/superadmin');
      } else if (user.role === 'KITCHEN_BAR') {
        navigate(isStandalone ? '/app/mobile/kitchen' : '/app/kitchen');
      } else if (user.role === 'CASHIER') {
        navigate(isStandalone ? '/app/mobile/waiter?tab=pay' : '/app/pos');
      } else if (user.role === 'WAITER') {
        navigate(isStandalone ? '/app/mobile/waiter' : '/app/floor');
      } else {
        navigate(isStandalone ? '/app/mobile' : '/app');
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('auth.loginFailed'),
        'error',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await performLogin(identifier, password);
  };

  return (
    <div className="min-h-screen bg-[#F5F7FA] flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="max-w-md w-full mx-auto">
        <div className="flex items-center justify-between gap-4 mb-6">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-xs font-medium text-[#64748B] hover:text-[#182333]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('auth.backToSite')}</span>
          </Link>
          <LanguageSwitcher variant="light" />
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-8 shadow-sm">
          <div className="mb-6">
            <BrandLogo theme="light" />
            <h1 className="mt-4 text-2xl font-extrabold text-[#182333]">
              {t('auth.loginTitle')}
            </h1>
            <p className="mt-1 text-sm text-[#64748B]">
              {t('auth.loginSubtitle')}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#182333] mb-1">
                {t('auth.identifierLabel')}
              </label>
              <input
                required
                type="text"
                autoComplete="username"
                data-testid="login-identifier-input"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={t('auth.identifierPlaceholder')}
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-[#182333]">
                  {t('auth.passwordLabel')}
                </label>
                <Link
                  to="/mot-de-passe-oublie"
                  className="text-xs font-semibold text-[#FF8738] hover:underline"
                >
                  Mot de passe oublié ?
                </Link>
              </div>
              <PasswordInput
                required
                autoComplete="current-password"
                toggleTestId="login-password-toggle"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full px-3.5 py-2.5 rounded-lg border border-slate-300 text-sm focus:outline-none focus:ring-2 focus:ring-[#FF8738]"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white font-semibold text-sm transition-colors cursor-pointer disabled:opacity-60"
            >
              {submitting ? t('auth.loggingIn') : t('auth.submitLogin')}
            </button>
          </form>

          <p className="mt-6 text-center text-xs text-[#64748B]">
            {t('auth.noAccountYet')}{' '}
            <Link
              to="/inscription"
              className="font-semibold text-[#FF8738] hover:underline"
            >
              {t('auth.createMyRestaurant')}
            </Link>
          </p>

          <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col gap-2 text-center">
            <Link
              to="/activer-proprietaire"
              className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[#182333] hover:text-[#FF8738]"
            >
              <UserCheck className="w-3.5 h-3.5 text-[#14B8A6]" />
              <span>Activer un accès propriétaire reçu</span>
            </Link>
            {superAdminBootstrapEligible && (
              <Link
                to="/activer-premier-super-admin"
                className="inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-[#FF8738] hover:underline"
                data-testid="login-superadmin-bootstrap-link"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Activer le premier Super-Admin</span>
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
