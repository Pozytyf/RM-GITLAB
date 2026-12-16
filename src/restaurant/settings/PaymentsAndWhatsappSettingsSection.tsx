import { useTranslation } from 'react-i18next';
import { MessageCircle } from 'lucide-react';
import { PasswordInput } from '../../components/PasswordInput';
import type { Restaurant } from '../../types';
import type { PaymentGatewayKeysInput } from './settingsTypes';

interface PaymentsAndWhatsappSettingsSectionProps {
  resto: Restaurant;
  onChangeResto: (next: Restaurant) => void;
  paymentKeys: PaymentGatewayKeysInput;
  onChangePaymentKeys: (next: PaymentGatewayKeysInput) => void;
  whatsappTokenInput: string;
  onChangeWhatsappTokenInput: (value: string) => void;
}

export function PaymentsAndWhatsappSettingsSection({
  resto,
  onChangeResto,
  paymentKeys,
  onChangePaymentKeys,
  whatsappTokenInput,
  onChangeWhatsappTokenInput,
}: PaymentsAndWhatsappSettingsSectionProps) {
  const { t } = useTranslation();

  return (
    <>
      <div className="pt-4 border-t border-[var(--rm-border)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-sm font-bold text-[var(--rm-ink)]">
              {t('settings.paymentGatewayTitle')}
            </h3>
            <p className="text-xs text-[var(--rm-ink-muted)]">
              {t('settings.paymentGatewayDesc')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={resto.paymentProvider || 'UNIVERSAL_API'}
              onChange={(e) =>
                onChangeResto({
                  ...resto,
                  paymentProvider: e.target.value as Restaurant['paymentProvider'],
                })
              }
              className="px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold bg-[var(--rm-surface)] text-[var(--rm-ink)]"
            >
              <option value="UNIVERSAL_API">API Paiement Universelle</option>
              <option value="STRIPE">Stripe</option>
              <option value="CINETPAY">CinetPay</option>
              <option value="FEDAPAY">FedaPay</option>
              <option value="CUSTOM_HOSTED">Passerelle HTTPS personnalisée</option>
            </select>
            <select
              value={resto.paymentMode}
              onChange={(e) =>
                onChangeResto({
                  ...resto,
                  paymentMode: e.target.value as 'TEST' | 'LIVE',
                })
              }
              className="px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold bg-[var(--rm-surface)] text-[var(--rm-ink)]"
            >
              <option value="TEST">{t('settings.testMode')}</option>
              <option value="LIVE">{t('settings.liveMode')}</option>
            </select>
          </div>
        </div>
        <div>
          <input
            type="url"
            placeholder={t('settings.paymentGatewayUrlPlaceholder')}
            value={resto.paymentGatewayUrl || ''}
            onChange={(e) =>
              onChangeResto({
                ...resto,
                paymentGatewayUrl: e.target.value,
              })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs font-mono"
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <input
            type="text"
            placeholder={t('settings.paymentPublicPlaceholder')}
            value={paymentKeys.paymentPublicKey}
            onChange={(e) =>
              onChangePaymentKeys({
                ...paymentKeys,
                paymentPublicKey: e.target.value,
              })
            }
            className="px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
          />
          <PasswordInput
            autoComplete="new-password"
            placeholder={t('settings.paymentSecretPlaceholder')}
            value={paymentKeys.paymentSecretKey}
            onChange={(e) =>
              onChangePaymentKeys({
                ...paymentKeys,
                paymentSecretKey: e.target.value,
              })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
          />
          <PasswordInput
            autoComplete="new-password"
            placeholder={t('settings.paymentWebhookPlaceholder')}
            value={paymentKeys.paymentWebhookSecret}
            onChange={(e) =>
              onChangePaymentKeys({
                ...paymentKeys,
                paymentWebhookSecret: e.target.value,
              })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
          />
        </div>
      </div>

      {/* WhatsApp Cloud API Connector */}
      <div className="pt-4 border-t border-[var(--rm-border)] space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageCircle className="w-4 h-4 text-[#25D366]" />
            <div>
              <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                Connecteur WhatsApp Cloud API (Meta)
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                Confirmations de réservations et reçus digitaux clients. Sans clé API, un lien direct wa.me reste généré.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--rm-ink)] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(resto.whatsappEnabled)}
              onChange={(e) =>
                onChangeResto({ ...resto, whatsappEnabled: e.target.checked })
              }
            />
            <span>Actif</span>
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
              Phone Number ID (Meta)
            </label>
            <input
              type="text"
              placeholder="Ex: 109283746510293"
              value={resto.whatsappPhoneNumberId || ''}
              onChange={(e) =>
                onChangeResto({
                  ...resto,
                  whatsappPhoneNumberId: e.target.value,
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-mono"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
              Access Token Meta ({resto.whatsappConfigured ? 'Configuré' : 'Non configuré'})
            </label>
            <PasswordInput
              autoComplete="new-password"
              placeholder={
                resto.whatsappConfigured
                  ? '•••••••••••• (laisser vide pour conserver)'
                  : 'EAA...'
              }
              value={whatsappTokenInput}
              onChange={(e) => onChangeWhatsappTokenInput(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-mono"
            />
          </div>
        </div>
      </div>
    </>
  );
}
