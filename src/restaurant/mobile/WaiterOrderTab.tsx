import React from 'react';
import { Minus, Plus, Search, ShoppingBag, Trash2, X } from 'lucide-react';
import { formatFcfa } from '../../utils/format';
import type { MobileCartLine } from './waiterTypes';
import type {
  DiningTable,
  MenuCategory,
  MenuCombo,
  MenuItem,
} from '../../types';

interface WaiterOrderTabProps {
  orderType: 'DINE_IN' | 'TAKEAWAY';
  onChangeOrderType: (type: 'DINE_IN' | 'TAKEAWAY') => void;
  selectedTableId: string;
  onChangeSelectedTableId: (id: string) => void;
  tables: DiningTable[];
  customerName: string;
  onChangeCustomerName: (name: string) => void;
  menuSearch: string;
  onChangeMenuSearch: (q: string) => void;
  selectedCategory: string;
  onChangeSelectedCategory: (cat: string) => void;
  categories: MenuCategory[];
  combos: MenuCombo[];
  filteredCombos: MenuCombo[];
  filteredItems: MenuItem[];
  onAddComboToCart: (combo: MenuCombo) => void;
  onTapMenuItem: (item: MenuItem) => void;
  cart: MobileCartLine[];
  setCart: React.Dispatch<React.SetStateAction<MobileCartLine[]>>;
  cartCount: number;
  cartTotalXof: number;
  cartSheetOpen: boolean;
  onOpenCartSheet: (open: boolean) => void;
  orderNotes: string;
  onChangeOrderNotes: (notes: string) => void;
  submittingOrder: boolean;
  onSubmitOrder: (payImmediately: boolean) => void;
}

export function WaiterOrderTab({
  orderType,
  onChangeOrderType,
  selectedTableId,
  onChangeSelectedTableId,
  tables,
  customerName,
  onChangeCustomerName,
  menuSearch,
  onChangeMenuSearch,
  selectedCategory,
  onChangeSelectedCategory,
  categories,
  combos,
  filteredCombos,
  filteredItems,
  onAddComboToCart,
  onTapMenuItem,
  cart,
  setCart,
  cartCount,
  cartTotalXof,
  cartSheetOpen,
  onOpenCartSheet,
  orderNotes,
  onChangeOrderNotes,
  submittingOrder,
  onSubmitOrder,
}: WaiterOrderTabProps) {
  return (
    <>
      <section data-testid="waiter-tab-order" className="space-y-3">
        <div className="rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-3 space-y-2.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onChangeOrderType('DINE_IN')}
              className={`min-h-[44px] rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                orderType === 'DINE_IN'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]'
              }`}
            >
              Sur place (Table)
            </button>
            <button
              type="button"
              onClick={() => {
                onChangeOrderType('TAKEAWAY');
                onChangeSelectedTableId('');
              }}
              className={`min-h-[44px] rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                orderType === 'TAKEAWAY'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                  : 'bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]'
              }`}
            >
              À emporter
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {orderType === 'DINE_IN' && (
              <select
                value={selectedTableId}
                onChange={(e) => onChangeSelectedTableId(e.target.value)}
                data-testid="mobile-order-table-select"
                className="min-h-[44px] px-3 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface-muted)] text-xs font-semibold text-[var(--rm-ink)]"
              >
                <option value="">Choisir une table…</option>
                {tables.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label} ({t.zone} ·{' '}
                    {t.status === 'OCCUPIED' ? 'Occupée' : 'Libre'})
                  </option>
                ))}
              </select>
            )}
            <input
              type="text"
              value={customerName}
              onChange={(e) => onChangeCustomerName(e.target.value)}
              placeholder="Nom client (optionnel)"
              className="min-h-[44px] px-3 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface-muted)] text-xs text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)]"
            />
          </div>
        </div>

        <div className="space-y-2">
          <div className="relative">
            <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={menuSearch}
              onChange={(e) => onChangeMenuSearch(e.target.value)}
              placeholder="Rechercher un plat, boisson, formule…"
              className="w-full min-h-[44px] pl-10 pr-4 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] text-sm text-[var(--rm-ink)] placeholder:text-[var(--rm-ink-muted)]"
            />
          </div>

          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <button
              type="button"
              onClick={() => onChangeSelectedCategory('ALL')}
              className={`min-h-[44px] px-3.5 rounded-xl text-xs font-bold shrink-0 cursor-pointer border ${
                selectedCategory === 'ALL'
                  ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                  : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)]'
              }`}
            >
              Tout
            </button>
            {combos.length > 0 && (
              <button
                type="button"
                onClick={() => onChangeSelectedCategory('COMBOS')}
                className={`min-h-[44px] px-3.5 rounded-xl text-xs font-bold shrink-0 cursor-pointer border ${
                  selectedCategory === 'COMBOS'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                    : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)]'
                }`}
              >
                Formules ({combos.length})
              </button>
            )}
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => onChangeSelectedCategory(cat.id)}
                className={`min-h-[44px] px-3.5 rounded-xl text-xs font-bold shrink-0 cursor-pointer border ${
                  selectedCategory === cat.id
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                    : 'bg-[var(--rm-surface)] text-[var(--rm-ink-muted)] border-[var(--rm-border)]'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>

        {filteredCombos.length > 0 && (
          <div className="space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--rm-ink-muted)]">
              Formules & Menus
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {filteredCombos.map((combo) => {
                const hasDiscount =
                  Number(combo.basePriceXof ?? 0) > combo.priceXof &&
                  Number(combo.discountPercent ?? 0) > 0;
                return (
                  <button
                    key={combo.id}
                    type="button"
                    onClick={() => onAddComboToCart(combo)}
                    className="min-h-[68px] p-3.5 rounded-2xl border border-[#FF8738]/40 bg-[var(--rm-surface)] hover:border-[#FF8738] text-left flex items-center justify-between gap-3 cursor-pointer active:scale-[0.98]"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold truncate">
                        {combo.name}
                        {hasDiscount ? ` (-${combo.discountPercent}%)` : ''}
                      </p>
                      <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
                        {combo.items
                          .map((i) => `${i.quantity}× ${i.label}`)
                          .join(' · ')}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <div className="text-right">
                        <span className="block text-sm font-extrabold text-[#FF8738] tabular-nums">
                          {formatFcfa(combo.priceXof)}
                        </span>
                        {hasDiscount && (
                          <span className="block text-[11px] text-[var(--rm-ink-muted)] line-through tabular-nums">
                            {formatFcfa(Number(combo.basePriceXof))}
                          </span>
                        )}
                      </div>
                      <span className="w-9 h-9 rounded-xl bg-[#FF8738] text-white flex items-center justify-center">
                        <Plus className="w-4 h-4" />
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {selectedCategory !== 'COMBOS' && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {filteredItems.map((item) => {
              const activePortions = (item.portions || []).filter(
                (p) => p.active !== false,
              );
              const portionPrices = activePortions.map((p) =>
                Number(p.effectivePriceXof ?? p.priceXof),
              );
              const price =
                portionPrices.length > 0
                  ? Math.min(...portionPrices)
                  : Number(item.effectivePriceXof ?? item.priceXof);
              const maxPortionPrice =
                portionPrices.length > 0 ? Math.max(...portionPrices) : price;
              const hasPromo =
                activePortions.length === 0 &&
                item.effectivePriceXof !== undefined &&
                item.effectivePriceXof < item.priceXof;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`mobile-menu-item-${item.id}`}
                  onClick={() => onTapMenuItem(item)}
                  className="min-h-[68px] p-3.5 rounded-2xl border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-left flex items-center justify-between gap-3 cursor-pointer active:scale-[0.98]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold truncate">{item.name}</p>
                    <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
                      {item.categoryName || 'Carte'}
                      {activePortions.length > 0
                        ? ` · ${activePortions.map((p) => p.label).join(' / ')}`
                        : (item.optionGroups?.length || 0) > 0 ||
                            (item.options?.length || 0) > 0
                          ? ' · Options disponibles'
                          : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-right tabular-nums">
                      <p className="text-sm font-extrabold text-[var(--rm-ink)]">
                        {activePortions.length > 0 && price !== maxPortionPrice
                          ? `${formatFcfa(price)} – ${formatFcfa(maxPortionPrice)}`
                          : formatFcfa(price)}
                      </p>
                      {hasPromo && (
                        <p className="text-[10px] line-through text-[var(--rm-ink-muted)]">
                          {formatFcfa(item.priceXof)}
                        </p>
                      )}
                    </div>
                    <span className="w-9 h-9 rounded-xl bg-[#FF8738]/15 text-[#FF8738] flex items-center justify-center">
                      <Plus className="w-4 h-4" />
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {cart.length > 0 && !cartSheetOpen && (
          <div className="fixed bottom-[68px] left-0 right-0 z-30 px-3 sm:px-5 pointer-events-none">
            <div className="max-w-xl mx-auto pointer-events-auto">
              <button
                type="button"
                data-testid="mobile-open-cart-btn"
                onClick={() => onOpenCartSheet(true)}
                className="w-full min-h-[48px] px-4 rounded-2xl bg-[#FF8738] hover:bg-[#F07322] text-white shadow-xl flex items-center justify-between gap-3 cursor-pointer active:scale-[0.99]"
              >
                <span className="inline-flex items-center gap-2 text-xs font-extrabold tabular-nums">
                  <ShoppingBag className="w-4 h-4" />
                  <span>
                    Voir ticket ({cartCount} article
                    {cartCount > 1 ? 's' : ''})
                  </span>
                </span>
                <span className="text-sm font-extrabold tabular-nums">
                  {formatFcfa(cartTotalXof)}
                </span>
              </button>
            </div>
          </div>
        )}
      </section>

      {cartSheetOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center"
          onClick={() => onOpenCartSheet(false)}
        >
          <div
            className="w-full sm:max-w-lg max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[var(--rm-surface)] border-t sm:border border-[var(--rm-border)] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 pt-3 pb-3 border-b border-[var(--rm-border)] flex items-center justify-between gap-2">
              <div>
                <div className="w-10 h-1.5 bg-[var(--rm-border)] rounded-full mx-auto mb-2 sm:hidden" />
                <h2 className="text-base font-extrabold">
                  Ticket en cours ·{' '}
                  {orderType === 'DINE_IN'
                    ? tables.find((t) => t.id === selectedTableId)?.label ||
                      'Table non choisie'
                    : 'À emporter'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => onOpenCartSheet(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[var(--rm-ink-muted)] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {cart.map((line) => (
                <div
                  key={line.key}
                  className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-bold truncate">
                      {line.displayName}
                    </p>
                    {line.optionsLabel && (
                      <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
                        {line.optionsLabel}
                      </p>
                    )}
                    {line.notes && (
                      <p className="text-[11px] text-[#D97706] dark:text-[#FBBF24]">
                        Note : {line.notes}
                      </p>
                    )}
                    <p className="text-xs font-extrabold text-[#FF8738] tabular-nums mt-0.5">
                      {formatFcfa(
                        (line.unitPriceXof + line.optionsDeltaXof) *
                          line.quantity,
                      )}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) =>
                          prev
                            .map((c) =>
                              c.key === line.key
                                ? { ...c, quantity: c.quantity - 1 }
                                : c,
                            )
                            .filter((c) => c.quantity > 0),
                        )
                      }
                      className="min-w-[44px] min-h-[44px] rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] flex items-center justify-center cursor-pointer"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="w-7 text-center text-sm font-extrabold tabular-nums">
                      {line.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) =>
                          prev.map((c) =>
                            c.key === line.key
                              ? { ...c, quantity: c.quantity + 1 }
                              : c,
                          ),
                        )
                      }
                      className="min-w-[44px] min-h-[44px] rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] flex items-center justify-center cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCart((prev) =>
                          prev.filter((c) => c.key !== line.key),
                        )
                      }
                      aria-label="Retirer"
                      className="min-w-[44px] min-h-[44px] rounded-xl text-[#E05252] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}

              <input
                type="text"
                value={orderNotes}
                onChange={(e) => onChangeOrderNotes(e.target.value)}
                placeholder="Note globale cuisine / allergies…"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs text-[var(--rm-ink)]"
              />
            </div>

            <div className="p-4 border-t border-[var(--rm-border)] bg-[var(--rm-surface)] space-y-2.5">
              <div className="flex items-center justify-between text-sm font-extrabold tabular-nums">
                <span>Total ticket</span>
                <span className="text-lg text-[#FF8738]">
                  {formatFcfa(cartTotalXof)}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={submittingOrder || cart.length === 0}
                  data-testid="mobile-send-kitchen-btn"
                  onClick={() => onSubmitOrder(false)}
                  className="min-h-[48px] rounded-xl bg-[#182333] dark:bg-[#223044] text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  {submittingOrder ? 'Envoi…' : 'Envoyer en cuisine'}
                </button>
                <button
                  type="button"
                  disabled={submittingOrder || cart.length === 0}
                  onClick={() => onSubmitOrder(true)}
                  className="min-h-[48px] rounded-xl bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-extrabold cursor-pointer disabled:opacity-50"
                >
                  Envoyer & Encaisser
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
