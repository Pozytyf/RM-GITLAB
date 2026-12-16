import { Printer } from 'lucide-react';
import { formatDateTimeFr, formatFcfa } from '../../utils/format';
import type { CashRegisterSession } from '../../types';

interface FinanceZReportsTabProps {
  registerState: {
    activeSession: CashRegisterSession | null;
    zReports: CashRegisterSession[];
  } | null;
}

export function FinanceZReportsTab({ registerState }: FinanceZReportsTabProps) {
  return (
    <div className="space-y-5" data-testid="finance-z-reports-panel">
      <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-[var(--rm-ink-muted)]">
            État de la caisse en cours
          </p>
          {registerState?.activeSession ? (
            <p className="text-sm font-bold text-[#14B8A6] mt-0.5">
              Ouverte par {registerState.activeSession.openedByName} · Fond initial{' '}
              {formatFcfa(registerState.activeSession.openingFloatXof)} (depuis le{' '}
              {formatDateTimeFr(registerState.activeSession.openedAt)})
            </p>
          ) : (
            <p className="text-sm font-bold text-[var(--rm-ink)] mt-0.5">
              Aucune session ouverte actuellement (ouverture depuis le POS).
            </p>
          )}
        </div>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5" />
          <span>Imprimer l’archive Z</span>
        </button>
      </div>

      <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
        {!registerState || registerState.zReports.length === 0 ? (
          <p className="p-8 text-center text-xs text-[var(--rm-ink-muted)]">
            Aucune clôture Z archivée pour le moment.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-3 font-semibold">N° Clôture Z</th>
                  <th className="px-4 py-3 font-semibold">Clôturée par</th>
                  <th className="px-4 py-3 font-semibold text-right">Ventes</th>
                  <th className="px-4 py-3 font-semibold text-right">
                    Espèces comptées
                  </th>
                  <th className="px-4 py-3 font-semibold text-right">
                    Mobile Money
                  </th>
                  <th className="px-4 py-3 font-semibold text-right">Carte</th>
                  <th className="px-4 py-3 font-semibold text-right">Écart</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {registerState.zReports.map((z) => (
                  <tr key={z.id}>
                    <td className="px-4 py-3 font-mono font-bold text-[var(--rm-ink)]">
                      <div>{z.zNumber}</div>
                      <div className="text-[10px] font-sans font-normal text-[var(--rm-ink-muted)]">
                        {z.closedAt ? formatDateTimeFr(z.closedAt) : '—'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-[var(--rm-ink)]">
                      {z.closedByName || z.openedByName}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-[var(--rm-ink)]">
                      {formatFcfa(z.totalSalesXof)}
                    </td>
                    <td className="px-4 py-3 text-right text-[var(--rm-ink)]">
                      {formatFcfa(z.countedCashXof)}
                      <span className="block text-[10px] text-[var(--rm-ink-muted)]">
                        att. {formatFcfa(z.expectedCashXof)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right text-[var(--rm-ink)]">
                      {formatFcfa(z.countedMobileXof)}
                    </td>
                    <td className="px-4 py-3 text-right text-[var(--rm-ink)]">
                      {formatFcfa(z.countedCardXof)}
                    </td>
                    <td
                      className={`px-4 py-3 text-right font-bold ${
                        z.varianceXof < 0
                          ? 'text-[#E05252]'
                          : z.varianceXof > 0
                            ? 'text-[#14B8A6]'
                            : 'text-[var(--rm-ink)]'
                      }`}
                    >
                      {formatFcfa(z.varianceXof)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
