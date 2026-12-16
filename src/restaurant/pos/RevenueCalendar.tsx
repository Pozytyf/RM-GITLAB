import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Receipt,
  RefreshCw,
  Smartphone,
  Wallet,
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import {
  formatFcfa,
  formatTimeFr,
  getPaymentMethodLabel,
} from '../../utils/format';
import type {
  RevenueCalendarDay,
  RevenueCalendarResponse,
} from '../../types';

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

function getAbidjanTodayIso(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Abidjan',
  }).format(new Date());
}

function shiftYearMonth(ym: string, deltaMonths: number): string {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  const d = new Date(Date.UTC(y, m + deltaMonths, 1));
  const nextY = d.getUTCFullYear();
  const nextM = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${nextY}-${nextM}`;
}

function formatMonthLabel(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, 1));
  const formatted = new Intl.DateTimeFormat('fr-FR', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function formatFullDayLabel(ymd: string): string {
  const [yStr, mStr, dStr] = ymd.split('-');
  const d = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr)));
  const formatted = new Intl.DateTimeFormat('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(d);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function formatCompactAmount(amount: number): string {
  if (amount >= 1_000_000) {
    return `${(amount / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (amount >= 1000) {
    return `${Math.round(amount / 1000)}k`;
  }
  return String(Math.round(amount));
}

export function RevenueCalendar({
  initialCalendar,
  refreshTrigger = 0,
}: {
  initialCalendar?: RevenueCalendarResponse | null;
  refreshTrigger?: number;
}) {
  const todayIso = useMemo(() => getAbidjanTodayIso(), []);
  const currentMonthIso = todayIso.slice(0, 7);

  const [month, setMonth] = useState<string>(
    initialCalendar?.month || currentMonthIso,
  );
  const [selectedDay, setSelectedDay] = useState<string>(
    initialCalendar?.selectedDay || todayIso,
  );
  const [calendar, setCalendar] = useState<RevenueCalendarResponse | null>(
    initialCalendar ?? null,
  );
  const [loading, setLoading] = useState(!initialCalendar);

  const fetchCalendar = useCallback(
    async (targetMonth: string, targetDay: string) => {
      setLoading(true);
      try {
        const params = new URLSearchParams({
          month: targetMonth,
          day: targetDay,
        });
        const res = await apiFetch<RevenueCalendarResponse>(
          `/api/restaurant/pos/register/calendar?${params.toString()}`,
        );
        setCalendar(res);
      } catch {
        // Non-blocking error; keep previous view
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void fetchCalendar(month, selectedDay);
  }, [fetchCalendar, month, selectedDay, refreshTrigger]);

  const handleChangeMonth = (delta: number) => {
    const nextMonth = shiftYearMonth(month, delta);
    setMonth(nextMonth);
    setSelectedDay(
      nextMonth === currentMonthIso ? todayIso : `${nextMonth}-01`,
    );
  };

  const handleJumpToday = () => {
    setMonth(currentMonthIso);
    setSelectedDay(todayIso);
  };

  const dayMap = useMemo(() => {
    const m = new Map<string, RevenueCalendarDay>();
    for (const d of calendar?.days || []) {
      m.set(d.date, d);
    }
    return m;
  }, [calendar]);

  const maxDayCollected = useMemo(() => {
    let maxVal = 0;
    for (const d of calendar?.days || []) {
      if (d.collectedXof > maxVal) maxVal = d.collectedXof;
    }
    return maxVal;
  }, [calendar]);

  const calendarCells = useMemo(() => {
    const [yStr, mStr] = month.split('-');
    const year = Number(yStr);
    const monthIdx = Number(mStr) - 1;
    const firstDayUtc = new Date(Date.UTC(year, monthIdx, 1));
    const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const leadingBlanks = (firstDayUtc.getUTCDay() + 6) % 7;

    const cells: Array<{
      key: string;
      date: string | null;
      dayNum: number | null;
    }> = [];
    for (let i = 0; i < leadingBlanks; i++) {
      cells.push({ key: `blank-${i}`, date: null, dayNum: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const dd = String(d).padStart(2, '0');
      const fullDate = `${month}-${dd}`;
      cells.push({ key: fullDate, date: fullDate, dayNum: d });
    }
    return cells;
  }, [month]);

  const selectedDaySummary = dayMap.get(selectedDay) || {
    date: selectedDay,
    collectedXof: 0,
    refundsXof: 0,
    netXof: 0,
    cashXof: 0,
    mobileXof: 0,
    cardXof: 0,
    ordersSalesXof: 0,
    ordersCount: 0,
    paymentsCount: 0,
  };

  const activeDaysCount = (calendar?.days || []).filter(
    (d) => d.collectedXof > 0 || d.ordersCount > 0,
  ).length;

  return (
    <div data-testid="revenue-calendar" className="space-y-4">
      {/* Month Navigator & Month Summary */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarDays className="w-4 h-4 text-[#FF8738]" />
            <h3 className="text-sm font-bold text-[var(--rm-ink)]">
              Calendrier des recettes — {formatMonthLabel(month)}
            </h3>
            {loading && (
              <RefreshCw className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] animate-spin" />
            )}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              data-testid="calendar-prev-month"
              onClick={() => handleChangeMonth(-1)}
              className="p-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-[var(--rm-ink)] cursor-pointer"
              aria-label="Mois précédent"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={handleJumpToday}
              className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#14B8A6] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
            >
              Aujourd’hui
            </button>
            <button
              type="button"
              data-testid="calendar-next-month"
              onClick={() => handleChangeMonth(1)}
              className="p-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-[var(--rm-ink)] cursor-pointer"
              aria-label="Mois suivant"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
          <div className="rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] p-2.5">
            <p className="text-[11px] text-[var(--rm-ink-muted)]">
              Recettes nettes du mois
            </p>
            <p className="text-sm font-extrabold text-[#14B8A6] tabular-nums mt-0.5">
              {formatFcfa(calendar?.monthNetXof ?? 0)}
            </p>
          </div>
          <div className="rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] p-2.5">
            <p className="text-[11px] text-[var(--rm-ink-muted)]">
              Encaissé brut
            </p>
            <p className="text-sm font-bold text-[var(--rm-ink)] tabular-nums mt-0.5">
              {formatFcfa(calendar?.monthTotalCollectedXof ?? 0)}
            </p>
          </div>
          <div className="rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] p-2.5">
            <p className="text-[11px] text-[var(--rm-ink-muted)]">
              Remboursements
            </p>
            <p className="text-sm font-bold text-[#E05252] tabular-nums mt-0.5">
              {formatFcfa(calendar?.monthTotalRefundsXof ?? 0)}
            </p>
          </div>
          <div className="rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] p-2.5">
            <p className="text-[11px] text-[var(--rm-ink-muted)]">
              Activité du mois
            </p>
            <p className="text-sm font-bold text-[var(--rm-ink)] tabular-nums mt-0.5">
              {activeDaysCount} j · {calendar?.monthOrdersCount ?? 0} cmd
            </p>
          </div>
        </div>
      </div>

      {/* Calendar Grid */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-3">
        <div className="grid grid-cols-7 gap-1.5 mb-1.5">
          {WEEKDAYS.map((wd) => (
            <div
              key={wd}
              className="text-center text-[11px] font-bold uppercase tracking-wider text-[var(--rm-ink-muted)] py-1"
            >
              {wd}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1.5">
          {calendarCells.map((cell) => {
            if (!cell.date || cell.dayNum === null) {
              return (
                <div
                  key={cell.key}
                  className="min-h-[66px] rounded-lg bg-[var(--rm-surface-muted)]/40"
                />
              );
            }
            const info = dayMap.get(cell.date);
            const collected = info?.collectedXof ?? 0;
            const ordersCount = info?.ordersCount ?? 0;
            const isToday = cell.date === todayIso;
            const isSelected = cell.date === selectedDay;
            const ratio =
              maxDayCollected > 0
                ? Math.min(100, Math.round((collected / maxDayCollected) * 100))
                : 0;

            return (
              <button
                key={cell.key}
                type="button"
                data-testid={`calendar-day-${cell.date}`}
                onClick={() => setSelectedDay(cell.date!)}
                className={`relative min-h-[66px] rounded-lg border p-1.5 text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-[#FF8738] bg-[#FF8738]/10 ring-1 ring-[#FF8738]'
                    : collected > 0
                      ? 'border-[#14B8A6]/40 bg-[#14B8A6]/5 hover:border-[#14B8A6]'
                      : 'border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[var(--rm-ink-muted)]/40'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span
                    className={`text-[11px] font-bold tabular-nums ${
                      isToday
                        ? 'px-1.5 py-0.5 rounded bg-[#FF8738] text-white'
                        : 'text-[var(--rm-ink)]'
                    }`}
                  >
                    {cell.dayNum}
                  </span>
                  {ordersCount > 0 && (
                    <span className="text-[9px] font-semibold text-[var(--rm-ink-muted)] tabular-nums">
                      {ordersCount}c
                    </span>
                  )}
                </div>

                {collected > 0 ? (
                  <div className="space-y-1">
                    <p
                      className="text-[11px] font-extrabold text-[#14B8A6] tabular-nums truncate"
                      title={formatFcfa(collected)}
                    >
                      {formatCompactAmount(collected)} F
                    </p>
                    <div className="h-1 w-full rounded-full bg-[var(--rm-border)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#14B8A6]"
                        style={{ width: `${Math.max(12, ratio)}%` }}
                      />
                    </div>
                  </div>
                ) : (
                  <span className="text-[10px] text-[var(--rm-ink-muted)]/50">
                    —
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Day Detail */}
      <div
        data-testid="calendar-day-detail"
        className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-bold text-[var(--rm-ink)]">
              Détail du {formatFullDayLabel(selectedDay)}
            </p>
            <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
              {selectedDaySummary.ordersCount} commande(s) ·{' '}
              {selectedDaySummary.paymentsCount} encaissement(s)
            </p>
          </div>
          <div className="text-right tabular-nums">
            <p className="text-[11px] text-[var(--rm-ink-muted)]">
              Recettes nettes du jour
            </p>
            <p className="text-base font-extrabold text-[#14B8A6]">
              {formatFcfa(selectedDaySummary.netXof)}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
          <div className="rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] p-2.5 flex items-center gap-2">
            <Wallet className="w-3.5 h-3.5 text-[#14B8A6] shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] text-[var(--rm-ink-muted)]">Espèces</p>
              <p className="font-bold tabular-nums truncate">
                {formatFcfa(selectedDaySummary.cashXof)}
              </p>
            </div>
          </div>
          <div className="rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] p-2.5 flex items-center gap-2">
            <Smartphone className="w-3.5 h-3.5 text-[#FF8738] shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] text-[var(--rm-ink-muted)]">
                Mobile Money
              </p>
              <p className="font-bold tabular-nums truncate">
                {formatFcfa(selectedDaySummary.mobileXof)}
              </p>
            </div>
          </div>
          <div className="rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] p-2.5 flex items-center gap-2">
            <CreditCard className="w-3.5 h-3.5 text-sky-500 shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] text-[var(--rm-ink-muted)]">Carte</p>
              <p className="font-bold tabular-nums truncate">
                {formatFcfa(selectedDaySummary.cardXof)}
              </p>
            </div>
          </div>
          <div className="rounded-lg bg-[var(--rm-surface)] border border-[var(--rm-border)] p-2.5 flex items-center gap-2">
            <Receipt className="w-3.5 h-3.5 text-[#E05252] shrink-0" />
            <div className="min-w-0">
              <p className="text-[10px] text-[var(--rm-ink-muted)]">
                Remboursements
              </p>
              <p className="font-bold text-[#E05252] tabular-nums truncate">
                {formatFcfa(selectedDaySummary.refundsXof)}
              </p>
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--rm-ink-muted)]">
            Encaissements du jour ({calendar?.selectedDay === selectedDay ? calendar.dayPayments.length : 0})
          </p>
          {calendar?.selectedDay === selectedDay &&
          calendar.dayPayments.length > 0 ? (
            <div className="max-h-48 overflow-y-auto divide-y divide-[var(--rm-border-subtle)] rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)]">
              {calendar.dayPayments.map((pay) => (
                <div
                  key={pay.id}
                  className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--rm-ink)]">
                      <span className="font-mono font-bold mr-1.5">
                        {pay.orderNumber}
                      </span>
                      · {pay.customerName}
                      {pay.tableLabel ? ` (${pay.tableLabel})` : ''}
                    </p>
                    <p className="text-[11px] text-[var(--rm-ink-muted)]">
                      {formatTimeFr(pay.createdAt)} ·{' '}
                      {getPaymentMethodLabel(pay.method)} · {pay.reference}
                    </p>
                  </div>
                  <span
                    className={`font-bold tabular-nums ${
                      pay.status === 'REFUNDED'
                        ? 'text-[#E05252] line-through'
                        : 'text-[#14B8A6]'
                    }`}
                  >
                    {pay.status === 'REFUNDED' ? '-' : '+'}
                    {formatFcfa(pay.amountXof)}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-xs text-[var(--rm-ink-muted)] py-2">
              Aucun encaissement enregistré pour cette journée.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
