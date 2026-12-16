import { BellRing, CreditCard, UtensilsCrossed, X } from 'lucide-react';
import { formatFcfa } from '../../utils/format';
import type { DiningTable } from '../../types';

interface WaiterTablesTabProps {
  tables: DiningTable[];
  filteredTables: DiningTable[];
  zones: string[];
  selectedZone: string;
  onSelectZone: (zone: string) => void;
  tableStats: { free: number; occupied: number; reserved: number };
  totalAlertsBadge: number;
  currentUserId?: string;
  canWriteFloor: boolean;
  selectedTableSheet: DiningTable | null;
  onOpenTableSheet: (table: DiningTable | null) => void;
  onGoToAlerts: () => void;
  onStartOrderForTable: (table: DiningTable) => void;
  onPayTableActiveOrder: (table: DiningTable) => void;
  onUpdateTableStatus: (table: DiningTable, status: DiningTable['status']) => void;
}

export function WaiterTablesTab({
  tables,
  filteredTables,
  zones,
  selectedZone,
  onSelectZone,
  tableStats,
  totalAlertsBadge,
  currentUserId,
  canWriteFloor,
  selectedTableSheet,
  onOpenTableSheet,
  onGoToAlerts,
  onStartOrderForTable,
  onPayTableActiveOrder,
  onUpdateTableStatus,
}: WaiterTablesTabProps) {
  return (
    <>
      <section data-testid="waiter-tab-tables" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-base font-extrabold">Plan de salle</h1>
            <p className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
              {tableStats.free} libres · {tableStats.occupied} occupées
              {tableStats.reserved > 0
                ? ` · ${tableStats.reserved} réservées`
                : ''}
            </p>
          </div>
          {totalAlertsBadge > 0 && (
            <button
              type="button"
              onClick={onGoToAlerts}
              className="min-h-[44px] px-3 rounded-xl bg-[#FF8738] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer tabular-nums"
            >
              <BellRing className="w-4 h-4" />
              <span>{totalAlertsBadge} alerte(s)</span>
            </button>
          )}
        </div>

        {zones.length > 1 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => onSelectZone('ALL')}
              className={`min-h-[44px] px-4 rounded-xl text-xs font-bold shrink-0 cursor-pointer border transition-colors ${
                selectedZone === 'ALL'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                  : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)]'
              }`}
            >
              Toutes ({tables.length})
            </button>
            {zones.map((zone) => (
              <button
                key={zone}
                type="button"
                onClick={() => onSelectZone(zone)}
                className={`min-h-[44px] px-4 rounded-xl text-xs font-bold shrink-0 cursor-pointer border transition-colors ${
                  selectedZone === zone
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                    : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)]'
                }`}
              >
                {zone}
              </button>
            ))}
          </div>
        )}

        {filteredTables.length === 0 ? (
          <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-8 text-center text-sm text-[var(--rm-ink-muted)]">
            Aucune table trouvée dans cette zone.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {filteredTables.map((tbl) => {
              const isOccupied = tbl.status === 'OCCUPIED';
              const isReserved = tbl.status === 'RESERVED';
              const isMine =
                tbl.assignedWaiterUserId &&
                tbl.assignedWaiterUserId === currentUserId;

              return (
                <button
                  key={tbl.id}
                  type="button"
                  data-testid={`mobile-table-card-${tbl.id}`}
                  onClick={() => onOpenTableSheet(tbl)}
                  className={`min-h-[112px] p-3.5 rounded-2xl border text-left flex flex-col justify-between transition-all active:scale-[0.98] cursor-pointer ${
                    isOccupied
                      ? 'border-[#FF8738]/60 bg-orange-50/50 dark:bg-orange-950/20'
                      : isReserved
                        ? 'border-[#E5A32A]/60 bg-amber-50/40 dark:bg-amber-950/20'
                        : 'border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#14B8A6]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 w-full">
                    <div className="min-w-0">
                      <p className="text-base font-extrabold truncate">
                        {tbl.label}
                      </p>
                      <p className="text-[11px] text-[var(--rm-ink-muted)] truncate tabular-nums">
                        {tbl.zone} · {tbl.capacity}p
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-extrabold uppercase tracking-wide px-1.5 py-0.5 rounded-md shrink-0 ${
                        isOccupied
                          ? 'bg-[#FF8738]/15 text-[#E6661D] dark:text-[#FF8738]'
                          : isReserved
                            ? 'bg-[#E5A32A]/15 text-[#B45309] dark:text-[#FBBF24]'
                            : 'bg-[#14B8A6]/15 text-[#0D9488] dark:text-[#2DD4BF]'
                      }`}
                    >
                      {isOccupied
                        ? 'Occupée'
                        : isReserved
                          ? 'Réservée'
                          : 'Libre'}
                    </span>
                  </div>

                  <div className="pt-2 flex items-end justify-between gap-1 w-full">
                    <span
                      className={`text-[11px] truncate ${
                        isMine
                          ? 'font-bold text-[#14B8A6]'
                          : 'text-[var(--rm-ink-muted)]'
                      }`}
                    >
                      {isMine
                        ? 'Votre table'
                        : tbl.assignedWaiterName || 'Non assignée'}
                    </span>
                    {tbl.activeOrderTotalXof ? (
                      <span className="text-xs font-extrabold text-[var(--rm-ink)] tabular-nums shrink-0">
                        {formatFcfa(tbl.activeOrderTotalXof)}
                      </span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {selectedTableSheet && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center"
          onClick={() => onOpenTableSheet(null)}
        >
          <div
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-[var(--rm-surface)] border-t sm:border border-[var(--rm-border)] p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 bg-[var(--rm-border)] rounded-full mx-auto sm:hidden" />
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold">
                  {selectedTableSheet.label}
                </h2>
                <p className="text-xs text-[var(--rm-ink-muted)] tabular-nums">
                  {selectedTableSheet.zone} · {selectedTableSheet.capacity}{' '}
                  couvert(s)
                  {selectedTableSheet.assignedWaiterName
                    ? ` · ${selectedTableSheet.assignedWaiterName}`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenTableSheet(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[var(--rm-ink-muted)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => onStartOrderForTable(selectedTableSheet)}
                className="w-full min-h-[48px] rounded-2xl bg-[#FF8738] hover:bg-[#F07322] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer"
              >
                <UtensilsCrossed className="w-4 h-4" />
                <span>Prendre une commande</span>
              </button>

              {selectedTableSheet.activeOrderTotalXof ? (
                <button
                  type="button"
                  onClick={() => onPayTableActiveOrder(selectedTableSheet)}
                  className="w-full min-h-[48px] rounded-2xl bg-[#182333] dark:bg-[#223044] text-white text-sm font-bold flex items-center justify-center gap-2 cursor-pointer tabular-nums"
                >
                  <CreditCard className="w-4 h-4" />
                  <span>
                    Encaisser (
                    {formatFcfa(selectedTableSheet.activeOrderTotalXof)})
                  </span>
                </button>
              ) : null}

              {canWriteFloor && (
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[var(--rm-border-subtle)]">
                  {(
                    [
                      { status: 'AVAILABLE', label: 'Libre' },
                      { status: 'OCCUPIED', label: 'Occupée' },
                      { status: 'RESERVED', label: 'Réservée' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.status}
                      type="button"
                      onClick={() =>
                        onUpdateTableStatus(selectedTableSheet, opt.status)
                      }
                      className={`min-h-[44px] rounded-xl border text-xs font-bold cursor-pointer ${
                        selectedTableSheet.status === opt.status
                          ? 'border-[#14B8A6] bg-[#14B8A6]/15 text-[#0D9488] dark:text-[#2DD4BF]'
                          : 'border-[var(--rm-border)] text-[var(--rm-ink-muted)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
