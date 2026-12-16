import { AlertTriangle, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function LoadErrorBanner({
  message,
  onRetry,
  className = '',
  testId = 'load-error-banner',
}: {
  message: string;
  onRetry?: () => void;
  className?: string;
  testId?: string;
}) {
  const { t } = useTranslation();

  return (
    <div
      role="alert"
      data-testid={testId}
      className={`rounded-xl border border-[#E05252]/40 bg-[#E05252]/10 p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 text-sm ${className}`}
    >
      <div className="flex items-start gap-3">
        <AlertTriangle className="w-5 h-5 text-[#E05252] shrink-0 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-bold text-[var(--rm-ink)]">
            {t('common.loadErrorTitle', {
              defaultValue: 'Impossible de charger les données',
            })}
          </p>
          <p className="text-xs text-[var(--rm-ink-muted)]">{message}</p>
        </div>
      </div>

      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          data-testid={`${testId}-retry`}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E05252] hover:opacity-90 text-white text-xs font-semibold transition-opacity cursor-pointer shrink-0"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>
            {t('common.retry', { defaultValue: 'Réessayer' })}
          </span>
        </button>
      )}
    </div>
  );
}
