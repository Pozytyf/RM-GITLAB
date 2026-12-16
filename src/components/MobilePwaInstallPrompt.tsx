import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  ChefHat,
  Download,
  MoreVertical,
  Share,
  Smartphone,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useAuth } from '../app/providers/AuthProvider';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { getRoleLabel } from '../utils/format';
import { useToast } from './Toast';

const DISMISS_STORAGE_KEY = 'restomax_mobile_pwa_dismissed_v1';

interface MobilePwaContextMenuProps {
  appLabel?: string;
}

/**
 * Bouton explicite « Télécharger l’app » à intégrer dans les menus Serveur & Cuisine
 * (Web et Mobile/Tablette). Déclenche `beforeinstallprompt` dès qu'il est disponible,
 * ou ouvre le guide unifié Android / iOS présentant l'app unique multi-services.
 */
export function DownloadAppButton({
  appLabel = 'Resto’MAX Mobile',
  className = '',
  compact = false,
  testId = 'download-app-btn',
}: {
  appLabel?: string;
  className?: string;
  compact?: boolean;
  testId?: string;
}) {
  const { isInstallable, isInstalled, isAndroid, isIOS, install } =
    usePWAInstall();
  const { notify } = useToast();
  const [guideOpen, setGuideOpen] = useState(false);

  if (isInstalled) {
    return null;
  }

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        notify(`${appLabel} est en cours d’installation.`, 'success');
      }
      return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        data-testid={testId}
        title="Télécharger l’application Android / iOS (Serveur & Cuisine)"
        className={`inline-flex items-center gap-1.5 rounded-lg border border-[#14B8A6]/50 bg-[#14B8A6]/10 hover:bg-[#14B8A6] text-[#0D9488] dark:text-[#2DD4BF] hover:text-white px-3 py-1.5 min-h-[36px] text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${className}`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className={compact ? 'hidden sm:inline' : ''}>
          Télécharger l’app
        </span>
      </button>

      {guideOpen && (
        <PwaUnifiedInstallModal
          appLabel={appLabel}
          isAndroid={isAndroid}
          isIOS={isIOS}
          isInstallable={isInstallable}
          onNativeInstall={install}
          onClose={() => setGuideOpen(false)}
        />
      )}
    </>
  );
}

/**
 * Menu contextuel (⋮) dans l'en-tête mobile/tablette
 * permettant de déclencher l'installation PWA via beforeinstallprompt
 * ou de basculer de service selon le poste.
 */
export function MobilePwaContextMenu({
  appLabel = 'Resto’MAX',
}: MobilePwaContextMenuProps) {
  const { isInstallable, isInstalled, isAndroid, isIOS, install } =
    usePWAInstall();
  const { notify } = useToast();
  const [menuOpen, setMenuOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [menuOpen]);

  const handleTriggerInstall = async () => {
    setMenuOpen(false);
    if (isInstalled) {
      notify('L’application est déjà installée sur cet appareil.', 'info');
      return;
    }
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        notify(`${appLabel} est en cours d’installation.`, 'success');
      }
      return;
    }
    setGuideOpen(true);
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        onClick={() => setMenuOpen((v) => !v)}
        data-testid="mobile-pwa-context-menu-btn"
        aria-label="Menu contextuel et téléchargement app"
        aria-expanded={menuOpen}
        className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-muted)] cursor-pointer relative"
      >
        <MoreVertical className="w-4 h-4" />
        {isInstallable && !isInstalled && (
          <span
            aria-hidden="true"
            className="absolute top-2 right-2 w-2 h-2 rounded-full bg-[#14B8A6]"
          />
        )}
      </button>

      {menuOpen && (
        <div
          role="menu"
          data-testid="mobile-pwa-context-menu"
          className="absolute right-0 mt-1.5 w-72 rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] shadow-2xl p-1.5 z-50 space-y-1"
        >
          <button
            type="button"
            role="menuitem"
            data-testid="mobile-pwa-context-install-item"
            onClick={() => void handleTriggerInstall()}
            className="w-full min-h-[44px] px-3 py-2 rounded-xl text-left flex items-center gap-3 hover:bg-[var(--rm-surface-muted)] transition-colors cursor-pointer"
          >
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                isInstalled
                  ? 'bg-[#14B8A6]/15 text-[#14B8A6]'
                  : 'bg-[#FF8738]/15 text-[#FF8738]'
              }`}
            >
              {isInstalled ? (
                <CheckCircle2 className="w-4 h-4" />
              ) : (
                <Download className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-[var(--rm-ink)] truncate">
                {isInstalled ? 'Application installée' : 'Télécharger l’app'}
              </p>
              <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
                {isInstalled
                  ? 'Android / iOS autonome actif'
                  : isInstallable
                    ? 'Installation directe Android / PWA'
                    : 'Version Android & iOS (2 services)'}
              </p>
            </div>
          </button>

          <Link
            to="/app/mobile"
            role="menuitem"
            onClick={() => setMenuOpen(false)}
            data-testid="mobile-context-switch-service-link"
            className="w-full min-h-[44px] px-3 py-2 rounded-xl text-left flex items-center gap-3 hover:bg-[var(--rm-surface-muted)] transition-colors"
          >
            <div className="w-8 h-8 rounded-lg bg-[#182333] dark:bg-[#223044] text-white flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-[var(--rm-ink)] truncate">
                Accueil des services
              </p>
              <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
                Serveur & Cuisine selon le poste
              </p>
            </div>
          </Link>
        </div>
      )}

      {guideOpen && (
        <PwaUnifiedInstallModal
          appLabel={appLabel}
          isAndroid={isAndroid}
          isIOS={isIOS}
          isInstallable={isInstallable}
          onNativeInstall={install}
          onClose={() => setGuideOpen(false)}
        />
      )}
    </div>
  );
}

interface MobilePwaFloatingButtonProps {
  appLabel?: string;
  /** Décalage vertical CSS (ex: pour éviter les barres flottantes panier) */
  bottomClassName?: string;
  /** Forcer l'affichage même si beforeinstallprompt vient d'être émis ailleurs */
  alwaysAllowGuideOnMobile?: boolean;
}

/**
 * Bouton flottant PWA personnalisé dans l'interface mobile
 * déclenchant l'installation directe via `beforeinstallprompt` (Android/Chrome)
 * ou ouvrant le guide Android/iOS unifié.
 */
export function MobilePwaFloatingButton({
  appLabel = 'Resto’MAX',
  bottomClassName = 'bottom-5 right-4',
}: MobilePwaFloatingButtonProps) {
  const { isInstallable, isInstalled, isAndroid, isIOS, install } =
    usePWAInstall();
  const { notify } = useToast();
  const [guideOpen, setGuideOpen] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return sessionStorage.getItem(DISMISS_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  if (isInstalled || dismissed) {
    return null;
  }

  // Visible dès que beforeinstallprompt est détecté OU sur appareil Android/iOS
  if (!isInstallable && !isIOS && !isAndroid) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    try {
      sessionStorage.setItem(DISMISS_STORAGE_KEY, 'true');
    } catch {
      // ignore storage errors
    }
  };

  const handleInstallClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        notify(`${appLabel} est en cours d’installation.`, 'success');
      }
      return;
    }
    setGuideOpen(true);
  };

  return (
    <>
      <div
        data-testid="mobile-pwa-floating-install"
        className={`fixed ${bottomClassName} z-30 flex items-center rounded-2xl bg-[#182333] dark:bg-[#FF8738] text-white shadow-xl border border-white/15 overflow-hidden no-print`}
      >
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          data-testid="mobile-pwa-floating-install-btn"
          className="min-h-[44px] pl-3.5 pr-2.5 flex items-center gap-2 text-xs font-extrabold cursor-pointer active:scale-[0.98] transition-transform"
        >
          <Download className="w-4 h-4 text-[#14B8A6] dark:text-white shrink-0" />
          <span className="whitespace-nowrap">Télécharger l’app</span>
        </button>
        <button
          type="button"
          onClick={handleDismiss}
          data-testid="mobile-pwa-floating-dismiss-btn"
          aria-label="Masquer le bouton d’installation"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center border-l border-white/15 hover:bg-white/10 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {guideOpen && (
        <PwaUnifiedInstallModal
          appLabel={appLabel}
          isAndroid={isAndroid}
          isIOS={isIOS}
          isInstallable={isInstallable}
          onNativeInstall={install}
          onClose={() => setGuideOpen(false)}
        />
      )}
    </>
  );
}

export function PwaUnifiedInstallModal({
  appLabel,
  isAndroid,
  isIOS,
  isInstallable,
  onNativeInstall,
  onClose,
}: {
  appLabel: string;
  isAndroid: boolean;
  isIOS: boolean;
  isInstallable: boolean;
  onNativeInstall: () => Promise<boolean>;
  onClose: () => void;
}) {
  const { user } = useAuth();
  const { notify } = useToast();
  const [platformTab, setPlatformTab] = useState<'android' | 'ios'>(() =>
    isIOS && !isAndroid ? 'ios' : 'android',
  );

  const handleDirectInstall = async () => {
    const ok = await onNativeInstall();
    if (ok) {
      notify(`${appLabel} est en cours d’installation.`, 'success');
      onClose();
    }
  };

  const activeServiceLabel =
    user?.role === 'KITCHEN_BAR'
      ? 'Cuisine & Bar KDS'
      : user?.role === 'WAITER' || user?.role === 'CASHIER'
        ? 'Service Serveur'
        : 'Serveur & Cuisine au choix';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        data-testid="mobile-pwa-guide-modal"
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-[var(--rm-surface)] border border-[var(--rm-border)] p-5 space-y-4 shadow-2xl text-[var(--rm-ink)] max-h-[90dvh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="w-10 h-1.5 bg-[var(--rm-border)] rounded-full mx-auto sm:hidden" />

        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-xl bg-[#FF8738]/15 text-[#FF8738] flex items-center justify-center shrink-0">
              <Download className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold">
                Télécharger {appLabel}
              </h3>
              <p className="text-[11px] text-[var(--rm-ink-muted)]">
                Version Android & iOS identique · 1 app pour 2 services
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="min-h-[44px] min-w-[44px] -mr-2 -mt-2 flex items-center justify-center rounded-xl text-[var(--rm-ink-muted)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Unified Dual-Service Role Awareness Banner */}
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-bold text-[var(--rm-ink)]">
              2 services inclus selon le poste
            </span>
            {user && (
              <span className="text-[11px] font-bold text-[#14B8A6]">
                {getRoleLabel(user.role)} → {activeServiceLabel}
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div className="rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] p-2 flex items-center gap-2">
              <UtensilsCrossed className="w-4 h-4 text-[#FF8738] shrink-0" />
              <div className="min-w-0">
                <p className="font-bold truncate">Serveur</p>
                <p className="text-[10px] text-[var(--rm-ink-muted)] truncate">
                  Tables, commandes, POS
                </p>
              </div>
            </div>
            <div className="rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] p-2 flex items-center gap-2">
              <ChefHat className="w-4 h-4 text-[#14B8A6] shrink-0" />
              <div className="min-w-0">
                <p className="font-bold truncate">Cuisine & Bar</p>
                <p className="text-[10px] text-[var(--rm-ink-muted)] truncate">
                  KDS plein écran temps réel
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Platform Tabs: Android vs iOS */}
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)]">
          <button
            type="button"
            onClick={() => setPlatformTab('android')}
            className={`min-h-[44px] rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
              platformTab === 'android'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            Android
          </button>
          <button
            type="button"
            onClick={() => setPlatformTab('ios')}
            className={`min-h-[44px] rounded-lg text-xs font-extrabold cursor-pointer transition-colors ${
              platformTab === 'ios'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            iPhone / iPad (iOS)
          </button>
        </div>

        {platformTab === 'android' ? (
          <div className="space-y-3">
            {isInstallable ? (
              <button
                type="button"
                onClick={() => void handleDirectInstall()}
                data-testid="pwa-modal-android-install-btn"
                className="w-full min-h-[48px] rounded-xl bg-[#14B8A6] hover:bg-[#0D9488] text-white text-sm font-extrabold flex items-center justify-center gap-2 cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Installer maintenant sur Android</span>
              </button>
            ) : (
              <ol className="text-xs text-[var(--rm-ink-muted)] space-y-2 list-decimal pl-4">
                <li>
                  Ouvrez le menu{' '}
                  <strong className="text-[var(--rm-ink)]">⋮</strong> de Chrome,
                  Edge ou Samsung Internet sur Android.
                </li>
                <li>
                  Touchez{' '}
                  <strong className="text-[var(--rm-ink)]">
                    Installer l’application
                  </strong>{' '}
                  ou{' '}
                  <strong className="text-[var(--rm-ink)]">
                    Ajouter à l’écran d’accueil
                  </strong>{' '}
                  puis confirmez.
                </li>
              </ol>
            )}
          </div>
        ) : (
          <ol className="text-xs text-[var(--rm-ink-muted)] space-y-2 list-decimal pl-4">
            <li className="flex items-start gap-1.5">
              <span>
                Touchez le bouton{' '}
                <strong className="text-[var(--rm-ink)] inline-flex items-center gap-1">
                  Partager <Share className="w-3 h-3 inline" />
                </strong>{' '}
                dans la barre Safari sur iPhone ou iPad.
              </span>
            </li>
            <li>
              Sélectionnez{' '}
              <strong className="text-[var(--rm-ink)]">
                Sur l’écran d’accueil
              </strong>{' '}
              puis touchez{' '}
              <strong className="text-[var(--rm-ink)]">Ajouter</strong>.
            </li>
          </ol>
        )}

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[44px] rounded-xl border border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)] hover:bg-[var(--rm-surface-muted)] cursor-pointer"
        >
          Fermer
        </button>
      </div>
    </div>
  );
}
