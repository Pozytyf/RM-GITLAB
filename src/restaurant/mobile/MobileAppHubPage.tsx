import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChefHat,
  KeyRound,
  Moon,
  Smartphone,
  Sun,
  UtensilsCrossed,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../app/providers/AuthProvider';
import { useRestaurantTheme } from '../../app/hooks/useRestaurantTheme';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import {
  DownloadAppButton,
  MobilePwaContextMenu,
} from '../../components/MobilePwaInstallPrompt';
import { PosPinEntryModal } from '../pos/PosPinEntryModal';
import { getRoleLabel } from '../../utils/format';
import type { AuthUser } from '../../types';

/**
 * Hub unifié de l'application mobile (Android & iOS) regroupant
 * les deux services (Serveur + Cuisine/Bar) sélectionnés automatiquement
 * selon le titre / rôle de l'employé connecté.
 */
export function MobileAppHubPage() {
  const { t } = useTranslation();
  const { user, can } = useAuth();
  const { theme, toggleTheme } = useRestaurantTheme();
  const navigate = useNavigate();
  const [pinModalOpen, setPinModalOpen] = useState(false);

  const canWaiter = can('pos:use');
  const canKitchen = can('kitchen:read');

  const recommendedService: 'WAITER' | 'KITCHEN' | 'BOTH' =
    user?.role === 'KITCHEN_BAR'
      ? 'KITCHEN'
      : user?.role === 'WAITER' || user?.role === 'CASHIER'
        ? 'WAITER'
        : 'BOTH';

  const handlePinSwitched = (nextUser: AuthUser) => {
    if (nextUser.role === 'KITCHEN_BAR') {
      navigate('/app/mobile/kitchen');
      return;
    }
    if (nextUser.role === 'WAITER' || nextUser.role === 'CASHIER') {
      navigate('/app/mobile/waiter');
    }
  };

  return (
    <div
      data-testid="mobile-app-hub-page"
      className="min-h-[100dvh] bg-[var(--rm-canvas)] text-[var(--rm-ink)] flex flex-col"
    >
      <header className="sticky top-0 z-30 h-[56px] bg-[var(--rm-surface)]/95 backdrop-blur-md border-b border-[var(--rm-border)] px-3 sm:px-5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#182333] dark:bg-[#FF8738] text-white flex items-center justify-center shrink-0">
            <Smartphone className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-extrabold truncate">
              {user?.restaurantName || 'Resto’MAX Mobile'}
            </h1>
            <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
              {user?.fullName || t('uiMenus.mobileHub.teamFallback')} ·{' '}
              {user
                ? getRoleLabel(user.role)
                : t('uiMenus.mobileHub.employeeFallback')}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <LanguageSwitcher variant="app" />
          <DownloadAppButton compact testId="mobile-hub-download-btn" />
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={t('uiMenus.mobileHub.toggleTheme')}
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-muted)] cursor-pointer"
          >
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-[#FF8738]" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
          <MobilePwaContextMenu appLabel="Resto’MAX Mobile" />
        </div>
      </header>

      <main className="flex-1 w-full max-w-4xl mx-auto px-4 py-6 space-y-6 pb-24">
        {/* Role-aware Greeting & PIN Shift Handover */}
        <section className="rounded-3xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <p className="text-xs font-extrabold uppercase tracking-wider text-[#14B8A6]">
              {t('uiMenus.mobileHub.eyebrow')}
            </p>
            <h2 className="text-xl font-extrabold tracking-tight">
              {t('uiMenus.mobileHub.title')}
            </h2>
            <p className="text-xs text-[var(--rm-ink-muted)]">
              {t('uiMenus.mobileHub.subtitle', {
                role: user
                  ? getRoleLabel(user.role)
                  : t('uiMenus.mobileHub.teamFallback'),
              })}
            </p>
          </div>

          <button
            type="button"
            onClick={() => setPinModalOpen(true)}
            data-testid="mobile-hub-pin-switch-btn"
            className="min-h-[48px] px-4 rounded-2xl border border-[#14B8A6]/50 bg-[#14B8A6]/10 hover:bg-[#14B8A6]/20 text-[#0D9488] dark:text-[#2DD4BF] text-xs font-extrabold inline-flex items-center justify-center gap-2 shrink-0 cursor-pointer"
          >
            <KeyRound className="w-4 h-4" />
            <span>{t('uiMenus.mobileHub.pinSwitchBtn')}</span>
          </button>
        </section>

        {/* Dual-Service Cards Selected by Job Title */}
        <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {canWaiter && (
            <Link
              to="/app/mobile/waiter"
              data-testid="mobile-hub-select-waiter"
              className={`group rounded-3xl border-2 p-5 flex flex-col justify-between gap-4 transition-all active:scale-[0.99] ${
                recommendedService === 'WAITER' || recommendedService === 'BOTH'
                  ? 'border-[#FF8738] bg-[var(--rm-surface)] shadow-md'
                  : 'border-[var(--rm-border)] bg-[var(--rm-surface)] opacity-85 hover:opacity-100'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-[#FF8738] text-white flex items-center justify-center shrink-0">
                    <UtensilsCrossed className="w-6 h-6" />
                  </div>
                  {(recommendedService === 'WAITER' ||
                    recommendedService === 'BOTH') && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#E6661D] dark:text-[#FF8738]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {recommendedService === 'WAITER'
                          ? t('uiMenus.mobileHub.selectedForRole')
                          : t('uiMenus.mobileHub.available')}
                      </span>
                    </span>
                  )}
                </div>

                <div>
                  <h3 className="text-lg font-extrabold">
                    {t('uiMenus.mobileHub.waiterTitle')}
                  </h3>
                  <p className="text-xs text-[var(--rm-ink-muted)] mt-1">
                    {t('uiMenus.mobileHub.waiterDesc')}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[var(--rm-border-subtle)] text-xs font-extrabold text-[#FF8738]">
                <span>{t('uiMenus.mobileHub.waiterCta')}</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
              </div>
            </Link>
          )}

          {canKitchen && (
            <Link
              to="/app/mobile/kitchen"
              data-testid="mobile-hub-select-kitchen"
              className={`group rounded-3xl border-2 p-5 flex flex-col justify-between gap-4 transition-all active:scale-[0.99] ${
                recommendedService === 'KITCHEN' ||
                recommendedService === 'BOTH'
                  ? 'border-[#14B8A6] bg-[var(--rm-surface)] shadow-md'
                  : 'border-[var(--rm-border)] bg-[var(--rm-surface)] opacity-85 hover:opacity-100'
              }`}
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-[#14B8A6] text-white flex items-center justify-center shrink-0">
                    <ChefHat className="w-6 h-6" />
                  </div>
                  {(recommendedService === 'KITCHEN' ||
                    recommendedService === 'BOTH') && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#0D9488] dark:text-[#2DD4BF]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>
                        {recommendedService === 'KITCHEN'
                          ? t('uiMenus.mobileHub.selectedForRole')
                          : t('uiMenus.mobileHub.available')}
                      </span>
                    </span>
                  )}
                </div>

                <div>
                  <h3 className="text-lg font-extrabold">
                    {t('uiMenus.mobileHub.kitchenTitle')}
                  </h3>
                  <p className="text-xs text-[var(--rm-ink-muted)] mt-1">
                    {t('uiMenus.mobileHub.kitchenDesc')}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-[var(--rm-border-subtle)] text-xs font-extrabold text-[#14B8A6]">
                <span>{t('uiMenus.mobileHub.kitchenCta')}</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-0.5 transition-transform" />
              </div>
            </Link>
          )}
        </section>

        {/* Link back to full web panel */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <Link
            to={
              user?.role === 'KITCHEN_BAR'
                ? '/app/kitchen'
                : user?.role === 'WAITER'
                  ? '/app/floor'
                  : user?.role === 'CASHIER'
                    ? '/app/pos'
                    : '/app'
            }
            className="min-h-[44px] px-4 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-bold inline-flex items-center gap-2 hover:border-[#FF8738]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>{t('uiMenus.mobileHub.backToWeb')}</span>
          </Link>
        </div>
      </main>

      <PosPinEntryModal
        open={pinModalOpen}
        onClose={() => setPinModalOpen(false)}
        onSwitched={handlePinSwitched}
      />
    </div>
  );
}
