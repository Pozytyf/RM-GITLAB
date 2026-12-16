import React from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, BellRing, Mail, Send, Settings2 } from 'lucide-react';
import { PasswordInput } from '../../components/PasswordInput';
import { parseIntInput, preventDecimalKeyDown } from '../../utils/format';
import type { StockAlertSettings, StockItem } from '../../types';

interface StockAlertsSectionProps {
  alertSettings: StockAlertSettings | null;
  setAlertSettings: React.Dispatch<React.SetStateAction<StockAlertSettings | null>>;
  criticalItems: StockItem[];
  canWriteStocks: boolean;
  showAlertConfig: boolean;
  setShowAlertConfig: React.Dispatch<React.SetStateAction<boolean>>;
  smtpPassInput: string;
  setSmtpPassInput: (val: string) => void;
  savingAlerts: boolean;
  testingSmtp: boolean;
  dispatchingCritical: boolean;
  onSaveAlertConfig: (e: React.FormEvent) => void;
  onTestSmtpEmail: () => void;
  onDispatchCriticalSummary: () => void;
}

export function StockAlertsSection({
  alertSettings,
  setAlertSettings,
  criticalItems,
  canWriteStocks,
  showAlertConfig,
  setShowAlertConfig,
  smtpPassInput,
  setSmtpPassInput,
  savingAlerts,
  testingSmtp,
  dispatchingCritical,
  onSaveAlertConfig,
  onTestSmtpEmail,
  onDispatchCriticalSummary,
}: StockAlertsSectionProps) {
  const { t } = useTranslation();

  return (
    <>
      {alertSettings && (
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--rm-ink)]">
              <Mail className="w-3.5 h-3.5 text-[#14B8A6]" />
              <span>
                Alertes e-mail auto :{' '}
                <strong
                  className={
                    alertSettings.emailEnabled
                      ? 'text-[#14B8A6]'
                      : 'text-[var(--rm-ink-muted)]'
                  }
                >
                  {alertSettings.emailEnabled ? 'Actives' : 'Désactivées'}
                </strong>
              </span>
            </span>
            <span className="text-[var(--rm-ink-muted)]">
              ·{' '}
              {alertSettings.smtpHost
                ? `SMTP : ${alertSettings.smtpHost}:${alertSettings.smtpPort}`
                : alertSettings.envSmtpConfigured
                  ? 'SMTP global (.env) actif'
                  : 'SMTP non configuré'}
            </span>
            <span className="text-[var(--rm-ink-muted)]">
              · Destinataires :{' '}
              <strong className="text-[var(--rm-ink)]">
                {alertSettings.resolvedRecipients.length > 0
                  ? alertSettings.resolvedRecipients.join(', ')
                  : 'Aucun gestionnaire actif'}
              </strong>
            </span>
          </div>
          {canWriteStocks && (
            <button
              type="button"
              onClick={() => setShowAlertConfig((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] hover:border-[#FF8738] text-[var(--rm-ink)] font-semibold cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5 text-[#FF8738]" />
              <span>
                {showAlertConfig ? 'Masquer SMTP' : 'Configurer SMTP & Alertes'}
              </span>
            </button>
          )}
        </div>
      )}

      {criticalItems.length > 0 && (
        <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-[#E05252] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-bold text-[var(--rm-ink)]">
                {t('stocks.criticalBannerTitle', {
                  count: criticalItems.length,
                })}
              </p>
              <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
                {criticalItems
                  .map((c) => `${c.name} (${c.quantity} ${c.unit})`)
                  .join(' · ')}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--rm-ink)] shrink-0">
            {alertSettings && (
              <>
                <span className="inline-flex items-center gap-1 font-medium">
                  <BellRing className="w-3.5 h-3.5 text-[#FF8738]" />
                  {t('stocks.inAppStatus', {
                    state: alertSettings.inAppEnabled
                      ? t('stocks.activeState')
                      : t('stocks.inactiveState'),
                  })}
                </span>
                <span className="inline-flex items-center gap-1 font-medium">
                  <Mail className="w-3.5 h-3.5 text-[#14B8A6]" />
                  {t('stocks.emailStatus', {
                    state: alertSettings.emailEnabled
                      ? t('stocks.activeState')
                      : t('stocks.inactiveState'),
                  })}
                </span>
              </>
            )}
            {canWriteStocks && (
              <button
                type="button"
                data-testid="dispatch-critical-email-btn"
                disabled={dispatchingCritical}
                onClick={onDispatchCriticalSummary}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E05252] hover:bg-[#c84242] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {dispatchingCritical
                    ? 'Envoi en cours...'
                    : `Envoyer alerte e-mail (${criticalItems.length})`}
                </span>
              </button>
            )}
          </div>
        </div>
      )}

      {showAlertConfig && alertSettings && canWriteStocks && (
        <form
          onSubmit={onSaveAlertConfig}
          className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-5"
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-sm font-bold text-[var(--rm-ink)]">
                {t('stocks.configTitle')}
              </h2>
              <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5">
                {t('stocks.configSubtitle')}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-start">
            <label className="flex items-start gap-3 p-3.5 rounded-lg border border-[var(--rm-border)] cursor-pointer hover:bg-[var(--rm-surface-hover)] transition-colors">
              <input
                type="checkbox"
                checked={alertSettings.inAppEnabled}
                onChange={(e) =>
                  setAlertSettings({
                    ...alertSettings,
                    inAppEnabled: e.target.checked,
                  })
                }
                className="mt-0.5"
              />
              <div className="text-xs">
                <p className="font-bold text-[var(--rm-ink)]">
                  {t('stocks.inAppLabel')}
                </p>
                <p className="text-[var(--rm-ink-muted)] mt-0.5">
                  {t('stocks.inAppDesc')}
                </p>
              </div>
            </label>

            <label className="flex items-start gap-3 p-3.5 rounded-lg border border-[var(--rm-border)] cursor-pointer hover:bg-[var(--rm-surface-hover)] transition-colors">
              <input
                type="checkbox"
                checked={alertSettings.emailEnabled}
                onChange={(e) =>
                  setAlertSettings({
                    ...alertSettings,
                    emailEnabled: e.target.checked,
                  })
                }
                className="mt-0.5"
              />
              <div className="text-xs">
                <p className="font-bold text-[var(--rm-ink)]">
                  {t('stocks.emailLabel')}
                </p>
                <p className="text-[var(--rm-ink-muted)] mt-0.5">
                  {t('stocks.emailDesc')}
                </p>
              </div>
            </label>

            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('stocks.recipientsLabel')}
              </label>
              <input
                type="text"
                placeholder={
                  alertSettings.resolvedRecipients.join(', ') ||
                  'gestionnaire@restaurant.ci'
                }
                value={alertSettings.recipientEmails}
                onChange={(e) =>
                  setAlertSettings({
                    ...alertSettings,
                    recipientEmails: e.target.value,
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)] text-xs"
              />
              <p className="text-[11px] text-[var(--rm-ink-muted)] mt-1">
                {t('stocks.defaultRecipientsHint', {
                  list:
                    alertSettings.resolvedRecipients.length > 0
                      ? alertSettings.resolvedRecipients.join(', ')
                      : t('stocks.defaultManagersFallback'),
                })}
              </p>
            </div>
          </div>

          <div className="pt-4 border-t border-[var(--rm-border-subtle)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-[var(--rm-ink)]">
                {t('stocks.smtpSectionTitle')}
              </h3>
              <span
                className={`text-[11px] font-semibold ${
                  alertSettings.envSmtpConfigured
                    ? 'text-[#14B8A6]'
                    : 'text-[var(--rm-ink-muted)]'
                }`}
              >
                {alertSettings.envSmtpConfigured
                  ? t('stocks.smtpEnvActiveChip')
                  : t('stocks.smtpEnvMissingChip')}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
              <div className="lg:col-span-2">
                <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                  {t('stocks.smtpHostLabel')}
                </label>
                <input
                  type="text"
                  value={alertSettings.smtpHost || ''}
                  onChange={(e) =>
                    setAlertSettings({
                      ...alertSettings,
                      smtpHost: e.target.value,
                    })
                  }
                  placeholder="smtp.example.com"
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                  {t('stocks.smtpPortLabel')}
                </label>
                <input
                  type="number"
                  min={1}
                  max={65535}
                  step={1}
                  inputMode="numeric"
                  onKeyDown={(e) => preventDecimalKeyDown(e)}
                  value={alertSettings.smtpPort ?? 587}
                  onChange={(e) =>
                    setAlertSettings({
                      ...alertSettings,
                      smtpPort: parseIntInput(e.target.value, 587, 1, 65535),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                  {t('stocks.smtpUserLabel')}
                </label>
                <input
                  type="text"
                  value={alertSettings.smtpUser || ''}
                  onChange={(e) =>
                    setAlertSettings({
                      ...alertSettings,
                      smtpUser: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                  {t('stocks.smtpPassLabel')}
                </label>
                <PasswordInput
                  autoComplete="new-password"
                  value={smtpPassInput}
                  onChange={(e) => setSmtpPassInput(e.target.value)}
                  placeholder={
                    alertSettings.smtpPassConfigured
                      ? t('stocks.smtpPassConfiguredPlaceholder')
                      : '••••••••'
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                  {t('stocks.smtpFromLabel')}
                </label>
                <input
                  type="text"
                  value={alertSettings.smtpFrom || ''}
                  onChange={(e) =>
                    setAlertSettings({
                      ...alertSettings,
                      smtpFrom: e.target.value,
                    })
                  }
                  placeholder="Resto’MAX <alerts@restaurant.ci>"
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-[var(--rm-ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(alertSettings.smtpSecure)}
                onChange={(e) =>
                  setAlertSettings({
                    ...alertSettings,
                    smtpSecure: e.target.checked,
                  })
                }
              />
              <span>{t('stocks.smtpSecureLabel')}</span>
            </label>
          </div>

          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              disabled={testingSmtp}
              onClick={onTestSmtpEmail}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#FF8738] text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5 text-[#FF8738]" />
              <span>
                {testingSmtp
                  ? t('stocks.testingSmtpBtn')
                  : t('stocks.testSmtpBtn')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setShowAlertConfig(false)}
              className="px-4 py-2 rounded-lg border border-[var(--rm-border-input)] text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold cursor-pointer"
            >
              {t('common.close')}
            </button>
            <button
              type="submit"
              disabled={savingAlerts}
              className="px-4 py-2 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#223044] dark:hover:bg-[#2D4059] dark:border dark:border-[var(--rm-border)] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {t('stocks.saveConfigBtn')}
            </button>
          </div>
        </form>
      )}
    </>
  );
}
