import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarCheck, ImagePlus, Trash2 } from 'lucide-react';
import { RestaurantLogoAvatar } from '../../components/RestaurantLogoAvatar';
import { useToast } from '../../components/Toast';
import { optimizeImageFileToDataUrl } from '../menu/imageUpload';
import { parseIntInput, preventDecimalKeyDown } from '../../utils/format';
import type { Restaurant } from '../../types';

interface GeneralProfileSectionProps {
  resto: Restaurant;
  onChangeResto: (next: Restaurant) => void;
}

export function GeneralProfileSection({
  resto,
  onChangeResto,
}: GeneralProfileSectionProps) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingLogo, setUploadingLogo] = useState(false);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingLogo(true);
    try {
      const optimized = await optimizeImageFileToDataUrl(file, 360, 360, 0.85);
      onChangeResto({ ...resto, logoUrl: optimized });
      notify('Logo prêt — cliquez sur Enregistrer pour l’appliquer partout.', 'success');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Impossible d’importer ce logo.',
        'error',
      );
    } finally {
      setUploadingLogo(false);
    }
  };

  return (
    <>
      <h2 className="text-base font-bold text-[var(--rm-ink)]">
        {t('settings.profileSectionTitle')}
      </h2>

      <div
        className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-4 flex flex-col sm:flex-row sm:items-center gap-4"
        data-testid="restaurant-logo-settings"
      >
        <RestaurantLogoAvatar
          logoUrl={resto.logoUrl}
          name={resto.name}
          sizeClass="w-16 h-16"
          roundedClass="rounded-2xl"
          textClass="text-lg"
          testId="restaurant-logo-preview"
        />
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold text-[var(--rm-ink)]">
                Logo du restaurant
              </p>
              <p className="text-[11px] text-[var(--rm-ink-muted)]">
                Affiché dans votre espace, sur les tickets de caisse, les QR codes chevalets A6 et la vitrine client.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/gif"
                onChange={(e) => void handleFileChange(e)}
                data-testid="restaurant-logo-file-input"
                className="hidden"
              />
              <button
                type="button"
                disabled={uploadingLogo}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer disabled:opacity-60"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>{uploadingLogo ? 'Traitement…' : 'Importer un logo'}</span>
              </button>
              {resto.logoUrl && (
                <button
                  type="button"
                  data-testid="restaurant-logo-clear-btn"
                  onClick={() => onChangeResto({ ...resto, logoUrl: null })}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-[#E05252] text-xs font-semibold hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Retirer</span>
                </button>
              )}
            </div>
          </div>

          <div>
            <input
              type="text"
              data-testid="restaurant-logo-input"
              value={resto.logoUrl && !resto.logoUrl.startsWith('data:image/') ? resto.logoUrl : ''}
              onChange={(e) =>
                onChangeResto({
                  ...resto,
                  logoUrl: e.target.value ? e.target.value : null,
                })
              }
              placeholder={
                resto.logoUrl?.startsWith('data:image/')
                  ? 'Logo importé prêt (cliquez sur Retirer pour saisir une URL HTTPS)'
                  : 'Ou collez une URL HTTPS (ex. https://cdn.exemple.com/logo.png)'
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs placeholder:text-[var(--rm-ink-muted)]"
            />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('settings.nameLabel')}
          </label>
          <input
            type="text"
            value={resto.name}
            onChange={(e) => onChangeResto({ ...resto, name: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('settings.phoneLabel')}
          </label>
          <input
            type="text"
            value={resto.phone}
            onChange={(e) => onChangeResto({ ...resto, phone: e.target.value })}
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('settings.hoursLabel')}
          </label>
          <input
            type="text"
            value={resto.openingHours}
            onChange={(e) =>
              onChangeResto({ ...resto, openingHours: e.target.value })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('settings.vatRateLabel')}
          </label>
          <input
            type="number"
            step="0.5"
            value={resto.taxRatePercent}
            onChange={(e) =>
              onChangeResto({
                ...resto,
                taxRatePercent: Number(e.target.value) || 0,
              })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
          />
        </div>
      </div>
    </>
  );
}

interface ReservationAndStockPolicySectionProps {
  resto: Restaurant;
  onChangeResto: (next: Restaurant) => void;
}

export function ReservationAndStockPolicySection({
  resto,
  onChangeResto,
}: ReservationAndStockPolicySectionProps) {
  return (
    <>
      {/* Public Reservations & Base Deposit Section */}
      <div
        className="pt-4 border-t border-[var(--rm-border)] space-y-3"
        data-testid="settings-reservation-rules"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarCheck className="w-4 h-4 text-[#FF8738]" />
            <div>
              <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                Réservations publiques & Montant de base
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                Définissez l’acompte requis et vos conditions affichées sur l’écran d’accueil.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--rm-ink)] cursor-pointer">
            <input
              type="checkbox"
              checked={resto.reservationEnabled ?? true}
              onChange={(e) =>
                onChangeResto({ ...resto, reservationEnabled: e.target.checked })
              }
            />
            <span>Actif</span>
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
              Montant de base requis (FCFA)
            </label>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={1000000}
              step={1}
              value={resto.reservationDepositXof ?? 5000}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                onChangeResto({
                  ...resto,
                  reservationDepositXof: parseIntInput(
                    e.target.value,
                    0,
                    0,
                    1000000,
                  ),
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
              Conditions de réservation du restaurant
            </label>
            <textarea
              rows={2}
              value={resto.reservationConditions ?? ''}
              onChange={(e) =>
                onChangeResto({
                  ...resto,
                  reservationConditions: e.target.value,
                })
              }
              placeholder="Ex: Acompte déduit de votre addition finale. Annulation gratuite jusqu'à 2h avant."
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
            />
          </div>
        </div>
      </div>

      {/* Stock Out Policy */}
      <div
        className="pt-4 border-t border-[var(--rm-border)] space-y-2"
        data-testid="settings-stock-policy"
      >
        <label className="block text-sm font-bold text-[var(--rm-ink)]">
          Politique en cas de rupture de stock
        </label>
        <p className="text-xs text-[var(--rm-ink-muted)]">
          Choisissez si les commandes et sorties doivent être bloquées lorsque le stock atteint zéro ou autoriser un solde négatif traçable.
        </p>
        <select
          data-testid="stock-out-policy-select"
          value={resto.stockOutPolicy || 'ALLOW_NEGATIVE'}
          onChange={(e) =>
            onChangeResto({
              ...resto,
              stockOutPolicy:
                e.target.value === 'BLOCK_ON_INSUFFICIENT'
                  ? 'BLOCK_ON_INSUFFICIENT'
                  : 'ALLOW_NEGATIVE',
            })
          }
          className="w-full sm:w-96 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-medium"
        >
          <option value="ALLOW_NEGATIVE">
            Autoriser la vente (solde négatif exact tracé au journal)
          </option>
          <option value="BLOCK_ON_INSUFFICIENT">
            Bloquer la commande / sortie si stock insuffisant (409)
          </option>
        </select>
      </div>
    </>
  );
}
