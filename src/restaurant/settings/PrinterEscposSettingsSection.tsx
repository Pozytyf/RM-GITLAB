import { useTranslation } from 'react-i18next';
import { Printer } from 'lucide-react';
import { parseIntInput, preventDecimalKeyDown } from '../../utils/format';
import type { PrinterSettings } from '../../types';

interface PrinterEscposSettingsSectionProps {
  printer: PrinterSettings;
  onChangePrinter: (next: PrinterSettings) => void;
  testingPrint: boolean;
  testPreview: string | null;
  onTestPrinter: () => void;
}

export function PrinterEscposSettingsSection({
  printer,
  onChangePrinter,
  testingPrint,
  testPreview,
  onTestPrinter,
}: PrinterEscposSettingsSectionProps) {
  const { t } = useTranslation();

  return (
    <div className="pt-4 border-t border-[var(--rm-border)] space-y-3">
      <div>
        <h3 className="text-sm font-bold text-[var(--rm-ink)]">
          {t('settings.printerSectionTitle')}
        </h3>
        <p className="text-xs text-[var(--rm-ink-muted)]">
          {t('settings.printerSectionDesc')}
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('settings.printerModeLabel')}
          </label>
          <select
            value={printer.connectionType}
            onChange={(e) =>
              onChangePrinter({
                ...printer,
                connectionType: e.target
                  .value as PrinterSettings['connectionType'],
              })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] text-xs bg-[var(--rm-surface)] text-[var(--rm-ink)]"
          >
            <option value="BROWSER">{t('settings.printerModeBrowser')}</option>
            <option value="NETWORK_ESCPOS">
              {t('settings.printerModeNetwork')}
            </option>
            <option value="WEB_SERIAL">{t('settings.printerModeUsb')}</option>
          </select>
        </div>

        <div>
          <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
            {t('settings.paperWidthLabel')}
          </label>
          <select
            value={printer.paperWidth}
            onChange={(e) =>
              onChangePrinter({
                ...printer,
                paperWidth: e.target.value as '58mm' | '80mm',
              })
            }
            className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] text-xs bg-[var(--rm-surface)] text-[var(--rm-ink)]"
          >
            <option value="80mm">80mm (42 col.)</option>
            <option value="58mm">58mm (32 col.)</option>
          </select>
        </div>

        {printer.connectionType === 'NETWORK_ESCPOS' && (
          <>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('settings.printerHostLabel')}
              </label>
              <input
                type="text"
                placeholder="192.168.1.100"
                value={printer.printerHost}
                onChange={(e) =>
                  onChangePrinter({
                    ...printer,
                    printerHost: e.target.value,
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                {t('settings.printerPortLabel')}
              </label>
              <input
                type="number"
                inputMode="numeric"
                step={1}
                min={1}
                max={65535}
                value={printer.printerPort}
                onKeyDown={(e) => preventDecimalKeyDown(e)}
                onChange={(e) =>
                  onChangePrinter({
                    ...printer,
                    printerPort: parseIntInput(e.target.value, 9100, 1, 65535),
                  })
                }
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-mono tabular-nums"
              />
            </div>
          </>
        )}
      </div>

      <div className="space-y-2 pt-1">
        <label className="flex items-center gap-2 text-xs text-[var(--rm-ink)] cursor-pointer">
          <input
            type="checkbox"
            checked={printer.autoPrintReceipt}
            onChange={(e) =>
              onChangePrinter({
                ...printer,
                autoPrintReceipt: e.target.checked,
              })
            }
          />
          <span>{t('settings.autoPrintReceiptLabel')}</span>
        </label>
        <label className="flex items-center gap-2 text-xs text-[var(--rm-ink)] cursor-pointer">
          <input
            type="checkbox"
            checked={printer.autoPrintKitchenTicket}
            onChange={(e) =>
              onChangePrinter({
                ...printer,
                autoPrintKitchenTicket: e.target.checked,
              })
            }
          />
          <span>{t('settings.autoPrintKitchenLabel')}</span>
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          disabled={testingPrint}
          onClick={onTestPrinter}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#FF8738] text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          <Printer className="w-3.5 h-3.5 text-[#FF8738]" />
          <span>
            {testingPrint
              ? t('settings.testingPrinterBtn')
              : t('settings.testPrinterBtn')}
          </span>
        </button>
      </div>

      {testPreview && (
        <div className="p-3.5 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] space-y-1.5">
          <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
            {t('settings.testPrinterPreviewTitle', {
              width: printer.paperWidth,
            })}
          </p>
          <pre className="text-[11px] font-mono text-[var(--rm-ink)] whitespace-pre-wrap leading-relaxed overflow-x-auto">
            {testPreview}
          </pre>
        </div>
      )}
    </div>
  );
}
