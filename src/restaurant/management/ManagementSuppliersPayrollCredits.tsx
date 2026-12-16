import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  Pencil,
  Plus,
  RefreshCw,
  Truck,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import {
  formatDateFr,
  formatFcfa,
  getPaymentMethodLabel,
  getRoleLabel,
  parseIntInput,
  parseSignedIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import type {
  CustomerCreditTransaction,
  CustomerProfile,
  PayrollEntry,
  Role,
  Supplier,
  SupplierPayment,
  TreasuryAccount,
} from '../../types';
import {
  PAYMENT_METHOD_OPTIONS,
  inferPaymentMethodFromWallet,
  type ManagementSectionKey,
} from './managementTypes';

export interface UnpaidPoRow {
  id: string;
  poNumber: string;
  supplierId: string | null;
  supplierName: string;
  totalCostXof: number;
  paidAmountXof: number;
  remainingXof: number;
  dueDate: string | null;
  receivedAt: string | null;
}

export interface StaffCompensationRow {
  id: string;
  userId: string;
  fullName: string;
  role: Role;
  status: string;
  employmentType: 'MONTHLY' | 'SALARIED' | 'HOURLY' | 'HYBRID';
  baseSalaryXof: number;
  hourlyRateXof: number;
  defaultBonusXof: number;
}

export function ManagementSuppliersSection({
  suppliers,
  supplierPayments,
  unpaidPurchaseOrders,
  totalPayablesXof,
  accounts,
  canWriteFinance,
  canWriteStocks,
  onReload,
  onNavigate,
}: {
  suppliers: Supplier[];
  supplierPayments: SupplierPayment[];
  unpaidPurchaseOrders: UnpaidPoRow[];
  totalPayablesXof: number;
  accounts: TreasuryAccount[];
  canWriteFinance: boolean;
  canWriteStocks: boolean;
  onReload: () => void;
  onNavigate: (sec: ManagementSectionKey) => void;
}) {
  const { notify } = useToast();
  const activeAccounts = useMemo(() => accounts.filter((a) => a.active), [accounts]);
  const activeSuppliers = useMemo(() => suppliers.filter((s) => s.active), [suppliers]);
  const [showArchivedSuppliers, setShowArchivedSuppliers] = useState(false);
  const displayedSuppliers = showArchivedSuppliers ? suppliers : activeSuppliers;

  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [supForm, setSupForm] = useState({
    name: '',
    contactName: '',
    phone: '',
    email: '',
    address: '',
    taxId: '',
    category: 'ALIMENTAIRE',
    paymentTermsDays: 15,
    notes: '',
  });
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [payTarget, setPayTarget] = useState<UnpaidPoRow | null>(null);
  const [payForm, setPayForm] = useState({
    amountXof: 0,
    treasuryAccountId: activeAccounts[0]?.id || '',
    paymentMethod: inferPaymentMethodFromWallet(activeAccounts[0]),
    reference: '',
    notes: '',
  });
  const [showDirectPay, setShowDirectPay] = useState(false);
  const [directPayForm, setDirectPayForm] = useState({
    supplierId: activeSuppliers[0]?.id || '',
    amountXof: 10000,
    treasuryAccountId: activeAccounts[0]?.id || '',
    paymentMethod: inferPaymentMethodFromWallet(activeAccounts[0]),
    reference: '',
    notes: '',
  });

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/management/suppliers', {
        method: 'POST',
        body: JSON.stringify(supForm),
      });
      notify('Fournisseur ajouté au répertoire.', 'success');
      setShowAddSupplier(false);
      setSupForm({
        name: '',
        contactName: '',
        phone: '',
        email: '',
        address: '',
        taxId: '',
        category: 'ALIMENTAIRE',
        paymentTermsDays: 15,
        notes: '',
      });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur création fournisseur.', 'error');
    }
  };

  const handleUpdateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSupplier) return;
    try {
      await apiFetch(`/api/restaurant/management/suppliers/${editingSupplier.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editingSupplier.name,
          contactName: editingSupplier.contactName,
          phone: editingSupplier.phone,
          email: editingSupplier.email,
          address: editingSupplier.address,
          taxId: editingSupplier.taxId,
          category: editingSupplier.category,
          paymentTermsDays: editingSupplier.paymentTermsDays,
          notes: editingSupplier.notes,
          active: editingSupplier.active,
        }),
      });
      notify('Fournisseur mis à jour.', 'success');
      setEditingSupplier(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur modification fournisseur.', 'error');
    }
  };

  const handlePayPo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    try {
      await apiFetch('/api/restaurant/management/suppliers/payments', {
        method: 'POST',
        body: JSON.stringify({
          purchaseOrderId: payTarget.id,
          supplierId: payTarget.supplierId,
          supplierName: payTarget.supplierName,
          treasuryAccountId: payForm.treasuryAccountId || activeAccounts[0]?.id || null,
          paymentMethod: payForm.paymentMethod,
          amountXof: payForm.amountXof,
          reference: payForm.reference,
          notes: payForm.notes,
        }),
      });
      notify('Règlement fournisseur enregistré, trésorerie débitée et compte 401 apuré.', 'success');
      setPayTarget(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur règlement fournisseur.', 'error');
    }
  };

  const handleDirectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/management/suppliers/payments', {
        method: 'POST',
        body: JSON.stringify({
          supplierId: directPayForm.supplierId || null,
          treasuryAccountId: directPayForm.treasuryAccountId || activeAccounts[0]?.id || null,
          paymentMethod: directPayForm.paymentMethod,
          amountXof: directPayForm.amountXof,
          reference: directPayForm.reference,
          notes: directPayForm.notes,
        }),
      });
      notify('Règlement fournisseur enregistré et comptabilisé.', 'success');
      setShowDirectPay(false);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur règlement fournisseur.', 'error');
    }
  };

  const canEditSuppliers = canWriteFinance || canWriteStocks;

  return (
    <div className="space-y-5" data-testid="mgmt-section-suppliers">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--rm-ink)]">
            Achats, fournisseurs & dettes (compte 401)
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            Les réceptions de bons de commande créent une dette fournisseur et alimentent les stocks ; chaque règlement débite la trésorerie.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigate('stocks')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer"
          >
            <Truck className="w-3.5 h-3.5 text-[#FF8738]" />
            <span>Bons de commande (Stocks)</span>
          </button>
          {canWriteFinance && activeSuppliers.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setDirectPayForm((p) => {
                  const wallet =
                    activeAccounts.find((a) => a.id === p.treasuryAccountId) || activeAccounts[0];
                  return {
                    ...p,
                    supplierId: activeSuppliers.some((s) => s.id === p.supplierId)
                      ? p.supplierId
                      : activeSuppliers[0]?.id || '',
                    treasuryAccountId: wallet?.id || '',
                    paymentMethod: p.treasuryAccountId
                      ? p.paymentMethod
                      : inferPaymentMethodFromWallet(wallet),
                  };
                });
                setShowDirectPay((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#182333] dark:bg-[#223044] text-white text-xs font-semibold cursor-pointer"
            >
              <Wallet className="w-3.5 h-3.5" />
              <span>Règlement direct</span>
            </button>
          )}
          {canEditSuppliers && (
            <button
              type="button"
              onClick={() => setShowAddSupplier((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nouveau fournisseur</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Fournisseurs actifs</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {activeSuppliers.length}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Bons réceptionnés à régler</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {unpaidPurchaseOrders.length}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Encours total à payer</p>
          <p className="mt-1 text-xl font-bold text-[#E05252] tabular-nums">
            {formatFcfa(totalPayablesXof)}
          </p>
        </div>
      </div>

      {showAddSupplier && canEditSuppliers && (
        <form
          onSubmit={(e) => void handleCreateSupplier(e)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Raison sociale
            <input
              required
              value={supForm.name}
              onChange={(e) => setSupForm({ ...supForm, name: e.target.value })}
              placeholder="Ex. Sodiprix / Marché Adjamé"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Contact
            <input
              value={supForm.contactName}
              onChange={(e) => setSupForm({ ...supForm, contactName: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Téléphone
            <input
              value={supForm.phone}
              onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Email
            <input
              type="email"
              value={supForm.email}
              onChange={(e) => setSupForm({ ...supForm, email: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Catégorie
            <input
              value={supForm.category}
              onChange={(e) => setSupForm({ ...supForm, category: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Délai (jours)
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              max={365}
              value={supForm.paymentTermsDays}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setSupForm({
                  ...supForm,
                  paymentTermsDays: parseIntInput(e.target.value, 0, 0, 365),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            NCC / ID fiscal
            <input
              value={supForm.taxId}
              onChange={(e) => setSupForm({ ...supForm, taxId: e.target.value })}
              placeholder="Optionnel"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Adresse
            <input
              value={supForm.address}
              onChange={(e) => setSupForm({ ...supForm, address: e.target.value })}
              placeholder="Zone / Ville"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="sm:col-span-2 lg:col-span-3 text-xs font-semibold text-[var(--rm-ink)]">
            Notes internes
            <input
              value={supForm.notes}
              onChange={(e) => setSupForm({ ...supForm, notes: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setShowAddSupplier(false)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
            >
              Créer fournisseur
            </button>
          </div>
        </form>
      )}

      {editingSupplier && canEditSuppliers && (
        <form
          onSubmit={(e) => void handleUpdateSupplier(e)}
          className="rounded-xl border border-[#FF8738]/60 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Raison sociale
            <input
              required
              minLength={2}
              value={editingSupplier.name}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, name: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Contact
            <input
              value={editingSupplier.contactName}
              onChange={(e) =>
                setEditingSupplier({ ...editingSupplier, contactName: e.target.value })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Téléphone
            <input
              value={editingSupplier.phone}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, phone: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Email
            <input
              type="email"
              value={editingSupplier.email}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, email: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Catégorie
            <input
              value={editingSupplier.category}
              onChange={(e) =>
                setEditingSupplier({ ...editingSupplier, category: e.target.value })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Délai (jours)
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              max={365}
              value={editingSupplier.paymentTermsDays}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setEditingSupplier({
                  ...editingSupplier,
                  paymentTermsDays: parseIntInput(e.target.value, 0, 0, 365),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Adresse
            <input
              value={editingSupplier.address}
              onChange={(e) =>
                setEditingSupplier({ ...editingSupplier, address: e.target.value })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            NCC / ID fiscal
            <input
              value={editingSupplier.taxId}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, taxId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="sm:col-span-2 text-xs font-semibold text-[var(--rm-ink)]">
            Notes
            <input
              value={editingSupplier.notes}
              onChange={(e) => setEditingSupplier({ ...editingSupplier, notes: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="flex items-center gap-2 text-xs font-semibold text-[var(--rm-ink)] pb-2">
            <input
              type="checkbox"
              checked={editingSupplier.active}
              onChange={(e) =>
                setEditingSupplier({ ...editingSupplier, active: e.target.checked })
              }
              className="w-4 h-4 accent-[#FF8738]"
            />
            <span>Fournisseur actif</span>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setEditingSupplier(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
            >
              Enregistrer
            </button>
          </div>
        </form>
      )}

      {showDirectPay && canWriteFinance && (
        <form
          onSubmit={(e) => void handleDirectPayment(e)}
          className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end"
        >
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Fournisseur
            <select
              required
              value={directPayForm.supplierId}
              onChange={(e) => setDirectPayForm({ ...directPayForm, supplierId: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {activeSuppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant (FCFA)
            <input
              required
              type="number"
              inputMode="numeric"
              step={1}
              min={1}
              value={directPayForm.amountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setDirectPayForm({
                  ...directPayForm,
                  amountXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Compte débité
            <select
              value={directPayForm.treasuryAccountId}
              onChange={(e) => {
                const nextId = e.target.value;
                const wallet = activeAccounts.find((a) => a.id === nextId);
                setDirectPayForm({
                  ...directPayForm,
                  treasuryAccountId: nextId,
                  paymentMethod: inferPaymentMethodFromWallet(wallet),
                });
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Mode de règlement
            <select
              value={directPayForm.paymentMethod}
              onChange={(e) =>
                setDirectPayForm({ ...directPayForm, paymentMethod: e.target.value })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {PAYMENT_METHOD_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Référence / Note
            <input
              value={directPayForm.notes}
              onChange={(e) => setDirectPayForm({ ...directPayForm, notes: e.target.value })}
              placeholder="Acompte ou solde"
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
          >
            Régler
          </button>
        </form>
      )}

      {payTarget && canWriteFinance && (
        <form
          onSubmit={(e) => void handlePayPo(e)}
          className="rounded-xl border border-[#14B8A6]/60 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-end"
        >
          <div>
            <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
              Règlement bon de commande
            </p>
            <p className="text-xs font-bold text-[var(--rm-ink)]">
              {payTarget.poNumber} · {payTarget.supplierName}
            </p>
            <p className="text-[11px] text-[#E05252] tabular-nums">
              Reste dû : {formatFcfa(payTarget.remainingXof)}
            </p>
          </div>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant versé (FCFA)
            <input
              required
              type="number"
              inputMode="numeric"
              step={1}
              min={1}
              max={payTarget.remainingXof}
              value={payForm.amountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setPayForm({
                  ...payForm,
                  amountXof: parseIntInput(
                    e.target.value,
                    0,
                    0,
                    payTarget.remainingXof,
                  ),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Compte trésorerie
            <select
              value={payForm.treasuryAccountId}
              onChange={(e) => {
                const nextId = e.target.value;
                const wallet = activeAccounts.find((a) => a.id === nextId);
                setPayForm({
                  ...payForm,
                  treasuryAccountId: nextId,
                  paymentMethod: inferPaymentMethodFromWallet(wallet),
                });
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Mode de règlement
            <select
              value={payForm.paymentMethod}
              onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {PAYMENT_METHOD_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Référence virement / reçu
            <input
              value={payForm.reference}
              onChange={(e) => setPayForm({ ...payForm, reference: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPayTarget(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
            >
              Valider
            </button>
          </div>
        </form>
      )}

      {/* Unpaid received POs */}
      {unpaidPurchaseOrders.length > 0 && (
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
          <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
            Réceptions de stock en attente de règlement ({unpaidPurchaseOrders.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">N° Bon</th>
                  <th className="px-4 py-2.5">Fournisseur</th>
                  <th className="px-4 py-2.5">Échéance</th>
                  <th className="px-4 py-2.5 text-right">Total</th>
                  <th className="px-4 py-2.5 text-right">Payé</th>
                  <th className="px-4 py-2.5 text-right">Reste dû</th>
                  {canWriteFinance && <th className="px-4 py-2.5 text-right">Action</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {unpaidPurchaseOrders.map((po) => (
                  <tr key={po.id}>
                    <td className="px-4 py-2.5 font-mono font-bold text-[var(--rm-ink)]">
                      {po.poNumber}
                    </td>
                    <td className="px-4 py-2.5 font-medium text-[var(--rm-ink)]">
                      {po.supplierName}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">
                      {po.dueDate ? formatDateFr(po.dueDate) : '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">{formatFcfa(po.totalCostXof)}</td>
                    <td className="px-4 py-2.5 text-right text-[#14B8A6]">
                      {formatFcfa(po.paidAmountXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-[#E05252]">
                      {formatFcfa(po.remainingXof)}
                    </td>
                    {canWriteFinance && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => {
                            const defaultWallet = activeAccounts[0];
                            setPayTarget(po);
                            setPayForm({
                              amountXof: po.remainingXof,
                              treasuryAccountId: defaultWallet?.id || '',
                              paymentMethod: inferPaymentMethodFromWallet(defaultWallet),
                              reference: '',
                              notes: '',
                            });
                          }}
                          className="px-3 py-1 rounded-md bg-[#14B8A6] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Régler
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Suppliers directory */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--rm-border)] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="font-bold text-[var(--rm-ink)]">
            Répertoire fournisseurs ({displayedSuppliers.length})
          </span>
          {suppliers.some((s) => !s.active) && (
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--rm-ink-muted)] cursor-pointer">
              <input
                type="checkbox"
                checked={showArchivedSuppliers}
                onChange={(e) => setShowArchivedSuppliers(e.target.checked)}
                className="w-3.5 h-3.5 accent-[#FF8738]"
              />
              <span>Afficher les archivés</span>
            </label>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Fournisseur</th>
                <th className="px-4 py-2.5">Catégorie</th>
                <th className="px-4 py-2.5">Contact</th>
                <th className="px-4 py-2.5 text-right">Délai</th>
                <th className="px-4 py-2.5 text-right">Facturé</th>
                <th className="px-4 py-2.5 text-right">Solde dû</th>
                {canEditSuppliers && <th className="px-4 py-2.5 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {displayedSuppliers.length === 0 ? (
                <tr>
                  <td colSpan={canEditSuppliers ? 7 : 6} className="px-4 py-6 text-center text-[var(--rm-ink-muted)]">
                    Aucun fournisseur enregistré.
                  </td>
                </tr>
              ) : (
                displayedSuppliers.map((s) => (
                  <tr key={s.id} className={!s.active ? 'opacity-60' : undefined}>
                    <td className="px-4 py-2.5 font-semibold text-[var(--rm-ink)]">
                      {s.name}
                      {!s.active && (
                        <span className="ml-2 text-[10px] font-mono text-[var(--rm-ink-muted)]">
                          (Archivé)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">{s.category}</td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">
                      {[s.contactName, s.phone].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="px-4 py-2.5 text-right">{s.paymentTermsDays} j</td>
                    <td className="px-4 py-2.5 text-right">{formatFcfa(s.totalBilledXof)}</td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold ${
                        s.balanceDueXof > 0 ? 'text-[#E05252]' : 'text-[#14B8A6]'
                      }`}
                    >
                      {formatFcfa(s.balanceDueXof)}
                    </td>
                    {canEditSuppliers && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          onClick={() => setEditingSupplier(s)}
                          className="inline-flex items-center text-[var(--rm-ink-muted)] hover:text-[#FF8738] cursor-pointer"
                          aria-label={`Modifier ${s.name}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Supplier payments history */}
      {supplierPayments.length > 0 && (
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
          <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
            Historique des règlements fournisseurs ({supplierPayments.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Fournisseur</th>
                  <th className="px-4 py-2.5">Bon lié</th>
                  <th className="px-4 py-2.5">Compte / Mode</th>
                  <th className="px-4 py-2.5 text-right">Montant</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {supplierPayments.slice(0, 20).map((sp) => (
                  <tr key={sp.id}>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">{formatDateFr(sp.paidAt)}</td>
                    <td className="px-4 py-2.5 font-semibold text-[var(--rm-ink)]">{sp.supplierName}</td>
                    <td className="px-4 py-2.5 font-mono text-[var(--rm-ink-muted)]">{sp.poNumber || 'Direct'}</td>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">
                      {sp.accountLabel
                        ? `${sp.accountLabel} (${getPaymentMethodLabel(sp.paymentMethod)})`
                        : getPaymentMethodLabel(sp.paymentMethod)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-[var(--rm-ink)]">{formatFcfa(sp.amountXof)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export function ManagementPayrollSection({
  periodMonth,
  onChangePeriodMonth,
  entries,
  staffCompensation,
  accounts,
  canManageStaff,
  canWriteFinance,
  onReload,
}: {
  periodMonth: string;
  onChangePeriodMonth: (m: string) => void;
  entries: PayrollEntry[];
  staffCompensation: StaffCompensationRow[];
  accounts: TreasuryAccount[];
  canManageStaff: boolean;
  canWriteFinance: boolean;
  onReload: () => void;
}) {
  const { notify } = useToast();
  const activeAccounts = useMemo(() => accounts.filter((a) => a.active), [accounts]);
  const [generating, setGenerating] = useState(false);
  const [compEdits, setCompEdits] = useState<Record<string, Partial<StaffCompensationRow>>>({});
  const [payingEntry, setPayingEntry] = useState<PayrollEntry | null>(null);
  const [payWalletId, setPayWalletId] = useState(activeAccounts[0]?.id || '');
  const [payMethod, setPayMethod] = useState(inferPaymentMethodFromWallet(activeAccounts[0]));
  const [editingSlip, setEditingSlip] = useState<PayrollEntry | null>(null);
  const [slipForm, setSlipForm] = useState({
    bonusXof: 0,
    advanceDeductionXof: 0,
    otherDeductionXof: 0,
    status: 'DRAFT' as 'DRAFT' | 'APPROVED',
    notes: '',
  });

  const handleGenerate = async () => {
    setGenerating(true);
    try {
      const res = await apiFetch<{ generatedCount: number }>(
        '/api/restaurant/management/payroll/generate',
        {
          method: 'POST',
          body: JSON.stringify({ periodMonth }),
        },
      );
      notify(`Paie calculée pour ${res.generatedCount} collaborateur(s) à partir des pointages PIN.`, 'success');
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur calcul paie.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSaveComp = async (m: StaffCompensationRow) => {
    const patch = compEdits[m.id] || {};
    const rawType = patch.employmentType ?? m.employmentType;
    const normalizedType = rawType === 'MONTHLY' ? 'SALARIED' : rawType;
    try {
      await apiFetch(`/api/restaurant/staff/${m.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          employmentType: normalizedType,
          baseSalaryXof: patch.baseSalaryXof ?? m.baseSalaryXof,
          hourlyRateXof: patch.hourlyRateXof ?? m.hourlyRateXof,
          defaultBonusXof: patch.defaultBonusXof ?? m.defaultBonusXof,
        }),
      });
      notify(`Barème salarial mis à jour pour ${m.fullName}.`, 'success');
      setCompEdits((prev) => {
        const next = { ...prev };
        delete next[m.id];
        return next;
      });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur sauvegarde barème.', 'error');
    }
  };

  const handleUpdateSlip = async (
    entry: PayrollEntry,
    patch: {
      bonusXof?: number;
      advanceDeductionXof?: number;
      otherDeductionXof?: number;
      status?: 'DRAFT' | 'APPROVED';
      notes?: string;
    },
  ) => {
    try {
      await apiFetch(`/api/restaurant/management/payroll/${entry.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      notify('Fiche de paie mise à jour.', 'success');
      setEditingSlip(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur modification fiche.', 'error');
    }
  };

  const handlePayEntry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingEntry) return;
    try {
      await apiFetch(`/api/restaurant/management/payroll/${payingEntry.id}/pay`, {
        method: 'POST',
        body: JSON.stringify({
          treasuryAccountId: payWalletId || activeAccounts[0]?.id || null,
          paymentMethod: payMethod || 'CASH',
        }),
      });
      notify(`Salaire versé à ${payingEntry.staffName}, débité en trésorerie et comptabilisé (661).`, 'success');
      setPayingEntry(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur versement salaire.', 'error');
    }
  };

  const totalNet = entries.reduce((s, e) => s + e.netAmountXof, 0);
  const totalPaid = entries.filter((e) => e.status === 'PAID').reduce((s, e) => s + e.netAmountXof, 0);
  const totalHours = entries.reduce((s, e) => s + e.workedHours, 0);
  const canEditSlips = canManageStaff || canWriteFinance;

  return (
    <div className="space-y-5" data-testid="mgmt-section-payroll">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[var(--rm-ink)]">
            Personnel, pointages & paie mensuelle
          </h2>
          <p className="text-xs text-[var(--rm-ink-muted)]">
            Calcule automatiquement les heures travaillées depuis les pointages PIN, applique les barèmes et verse les salaires depuis la trésorerie.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={periodMonth}
            onChange={(e) => onChangePeriodMonth(e.target.value)}
            className="px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)]"
          />
          {canEditSlips && (
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerate()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${generating ? 'animate-spin' : ''}`} />
              <span>Calculer la paie du mois</span>
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Heures pointées ({periodMonth})</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {totalHours.toFixed(1)} h
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Masse salariale nette</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {formatFcfa(totalNet)}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Déjà versé</p>
          <p className="mt-1 text-xl font-bold text-[#14B8A6] tabular-nums">
            {formatFcfa(totalPaid)}
          </p>
        </div>
      </div>

      {editingSlip && canEditSlips && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleUpdateSlip(editingSlip, slipForm);
          }}
          className="rounded-xl border border-[#FF8738]/60 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
        >
          <div>
            <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">Ajuster fiche de paie</p>
            <p className="text-xs font-bold text-[var(--rm-ink)]">{editingSlip.staffName}</p>
            <p className="text-[11px] text-[var(--rm-ink-muted)] tabular-nums">
              Base + h : {formatFcfa(editingSlip.baseAmountXof + editingSlip.hoursAmountXof)}
            </p>
          </div>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Prime (FCFA)
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              value={slipForm.bonusXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setSlipForm({ ...slipForm, bonusXof: parseIntInput(e.target.value, 0, 0) })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Acompte retenu
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              value={slipForm.advanceDeductionXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setSlipForm({
                  ...slipForm,
                  advanceDeductionXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Autre retenue
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              value={slipForm.otherDeductionXof}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                setSlipForm({
                  ...slipForm,
                  otherDeductionXof: parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Statut
            <select
              value={slipForm.status}
              onChange={(e) =>
                setSlipForm({ ...slipForm, status: e.target.value as 'DRAFT' | 'APPROVED' })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="DRAFT">Brouillon</option>
              <option value="APPROVED">Validée</option>
            </select>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setEditingSlip(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
            >
              Enregistrer
            </button>
          </div>
          <label className="sm:col-span-2 lg:col-span-6 text-xs font-semibold text-[var(--rm-ink)]">
            Note / commentaire fiche
            <input
              value={slipForm.notes}
              onChange={(e) => setSlipForm({ ...slipForm, notes: e.target.value })}
              placeholder="Prime objectif, avance sur salaire..."
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
        </form>
      )}

      {payingEntry && canWriteFinance && (
        <form
          onSubmit={(e) => void handlePayEntry(e)}
          className="rounded-xl border border-[#14B8A6]/60 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end"
        >
          <div>
            <p className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">Versement salaire</p>
            <p className="text-sm font-bold text-[var(--rm-ink)]">{payingEntry.staffName}</p>
            <p className="text-xs font-bold text-[#14B8A6] tabular-nums">
              Net : {formatFcfa(payingEntry.netAmountXof)}
            </p>
          </div>
          <label className="sm:col-span-2 text-xs font-semibold text-[var(--rm-ink)]">
            Portefeuille débité
            <select
              value={payWalletId}
              onChange={(e) => {
                const nextId = e.target.value;
                const wallet = activeAccounts.find((a) => a.id === nextId);
                setPayWalletId(nextId);
                setPayMethod(inferPaymentMethodFromWallet(wallet));
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({formatFcfa(a.balanceXof)})
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Mode de règlement
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value)}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              {PAYMENT_METHOD_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setPayingEntry(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="flex-1 px-4 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
            >
              Verser
            </button>
          </div>
        </form>
      )}

      {/* Monthly payroll slips */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
          Fiches de paie ({periodMonth})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Collaborateur</th>
                <th className="px-4 py-2.5 text-right">Heures</th>
                <th className="px-4 py-2.5 text-right">Base + Heures</th>
                <th className="px-4 py-2.5 text-right">Prime</th>
                <th className="px-4 py-2.5 text-right">Retenues</th>
                <th className="px-4 py-2.5 text-right">Net à payer</th>
                <th className="px-4 py-2.5">Statut</th>
                <th className="px-4 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {entries.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-[var(--rm-ink-muted)]">
                    Aucune fiche générée pour {periodMonth}. Cliquez sur « Calculer la paie du mois ».
                  </td>
                </tr>
              ) : (
                entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-[var(--rm-ink)]">{entry.staffName}</span>
                      <span className="block text-[11px] text-[var(--rm-ink-muted)]">{getRoleLabel(entry.role)}</span>
                    </td>
                    <td className="px-4 py-2.5 text-right">{entry.workedHours.toFixed(1)} h</td>
                    <td className="px-4 py-2.5 text-right">
                      {formatFcfa(entry.baseAmountXof + entry.hoursAmountXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#14B8A6]">
                      +{formatFcfa(entry.bonusXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#E05252]">
                      -{formatFcfa(entry.advanceDeductionXof + entry.otherDeductionXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-bold text-[var(--rm-ink)]">
                      {formatFcfa(entry.netAmountXof)}
                    </td>
                    <td className="px-4 py-2.5">
                      {entry.status === 'PAID' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-[#14B8A6]">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Versé ({getPaymentMethodLabel(entry.paymentMethod)})</span>
                        </span>
                      ) : entry.status === 'APPROVED' ? (
                        <span className="font-semibold text-[#FF8738]">Validée</span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[var(--rm-ink-muted)]">
                          <Clock className="w-3.5 h-3.5" />
                          <span>Brouillon</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                      {entry.status !== 'PAID' && canEditSlips && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSlip(entry);
                            setSlipForm({
                              bonusXof: entry.bonusXof,
                              advanceDeductionXof: entry.advanceDeductionXof,
                              otherDeductionXof: entry.otherDeductionXof,
                              status: entry.status === 'APPROVED' ? 'APPROVED' : 'DRAFT',
                              notes: entry.notes || '',
                            });
                          }}
                          className="inline-flex items-center text-[var(--rm-ink-muted)] hover:text-[#FF8738] cursor-pointer"
                          aria-label={`Modifier fiche ${entry.staffName}`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      )}
                      {entry.status === 'DRAFT' && canEditSlips && (
                        <button
                          type="button"
                          onClick={() => void handleUpdateSlip(entry, { status: 'APPROVED' })}
                          className="px-2.5 py-1 rounded-md border border-[var(--rm-border)] text-[11px] font-semibold hover:border-[#FF8738] cursor-pointer"
                        >
                          Valider
                        </button>
                      )}
                      {entry.status !== 'PAID' && canWriteFinance && entry.netAmountXof > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const defaultWallet = activeAccounts[0];
                            setPayingEntry(entry);
                            setPayWalletId(defaultWallet?.id || '');
                            setPayMethod(inferPaymentMethodFromWallet(defaultWallet));
                          }}
                          className="px-2.5 py-1 rounded-md bg-[#14B8A6] text-white text-[11px] font-semibold cursor-pointer"
                        >
                          Payer
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Staff Compensation Matrix */}
      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
          Grille des rémunérations de l’équipe ({staffCompensation.length})
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Collaborateur</th>
                <th className="px-4 py-2.5">Régime</th>
                <th className="px-4 py-2.5 text-right">Salaire fixe (FCFA)</th>
                <th className="px-4 py-2.5 text-right">Taux horaire (FCFA)</th>
                <th className="px-4 py-2.5 text-right">Prime par défaut</th>
                {canManageStaff && <th className="px-4 py-2.5 text-right">Enregistrer</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {staffCompensation.map((m) => {
                const draft = compEdits[m.id] || {};
                const dirty = Boolean(compEdits[m.id]);
                const rawEmpType = draft.employmentType ?? m.employmentType;
                const displayEmpType = rawEmpType === 'MONTHLY' ? 'SALARIED' : rawEmpType;
                return (
                  <tr key={m.id}>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-[var(--rm-ink)]">{m.fullName}</span>
                      <span className="block text-[11px] text-[var(--rm-ink-muted)]">{getRoleLabel(m.role)}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      <select
                        disabled={!canManageStaff}
                        value={displayEmpType}
                        onChange={(e) =>
                          setCompEdits((p) => ({
                            ...p,
                            [m.id]: { ...p[m.id], employmentType: e.target.value as StaffCompensationRow['employmentType'] },
                          }))
                        }
                        className="px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                      >
                        <option value="SALARIED">Fixe mensuel</option>
                        <option value="HOURLY">Horaire (pointages)</option>
                        <option value="HYBRID">Hybride (fixe + heures)</option>
                      </select>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <input
                        disabled={!canManageStaff}
                        type="number"
                        inputMode="numeric"
                        step={1}
                        min={0}
                        value={draft.baseSalaryXof ?? m.baseSalaryXof}
                        onKeyDown={(e) => preventDecimalKeyDown(e)}
                        onChange={(e) =>
                          setCompEdits((p) => ({
                            ...p,
                            [m.id]: {
                              ...p[m.id],
                              baseSalaryXof: parseIntInput(e.target.value, 0, 0),
                            },
                          }))
                        }
                        className="w-28 text-right px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <input
                        disabled={!canManageStaff}
                        type="number"
                        inputMode="numeric"
                        step={1}
                        min={0}
                        value={draft.hourlyRateXof ?? m.hourlyRateXof}
                        onKeyDown={(e) => preventDecimalKeyDown(e)}
                        onChange={(e) =>
                          setCompEdits((p) => ({
                            ...p,
                            [m.id]: {
                              ...p[m.id],
                              hourlyRateXof: parseIntInput(e.target.value, 0, 0),
                            },
                          }))
                        }
                        className="w-24 text-right px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                      />
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <input
                        disabled={!canManageStaff}
                        type="number"
                        inputMode="numeric"
                        step={1}
                        min={0}
                        value={draft.defaultBonusXof ?? m.defaultBonusXof}
                        onKeyDown={(e) => preventDecimalKeyDown(e)}
                        onChange={(e) =>
                          setCompEdits((p) => ({
                            ...p,
                            [m.id]: {
                              ...p[m.id],
                              defaultBonusXof: parseIntInput(
                                e.target.value,
                                0,
                                0,
                              ),
                            },
                          }))
                        }
                        className="w-24 text-right px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                      />
                    </td>
                    {canManageStaff && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          type="button"
                          disabled={!dirty}
                          onClick={() => void handleSaveComp(m)}
                          className="px-3 py-1 rounded-md bg-[#FF8738] text-white text-[11px] font-semibold disabled:opacity-40 cursor-pointer"
                        >
                          Enregistrer
                        </button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function ManagementCustomersCreditsSection({
  customers,
  transactions,
  totalReceivablesXof,
  accounts,
  canWriteFinance,
  onReload,
}: {
  customers: CustomerProfile[];
  transactions: CustomerCreditTransaction[];
  totalReceivablesXof: number;
  accounts: TreasuryAccount[];
  canWriteFinance: boolean;
  onReload: () => void;
}) {
  const { notify } = useToast();
  const activeAccounts = useMemo(() => accounts.filter((a) => a.active), [accounts]);
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerProfile | null>(null);
  const [txForm, setTxForm] = useState({
    txType: 'REPAYMENT' as 'CHARGE' | 'REPAYMENT' | 'ADJUSTMENT',
    amountXof: 5000,
    treasuryAccountId: activeAccounts[0]?.id || '',
    paymentMethod: inferPaymentMethodFromWallet(activeAccounts[0]),
    reference: '',
    notes: '',
  });
  const [limitEdits, setLimitEdits] = useState<Record<string, number>>({});

  const handleTx = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    if (txForm.amountXof === 0) {
      notify('Veuillez saisir un montant non nul.', 'error');
      return;
    }
    try {
      await apiFetch(
        `/api/restaurant/management/customer-credits/${selectedCustomer.id}/transactions`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...txForm,
            treasuryAccountId:
              txForm.txType === 'REPAYMENT'
                ? txForm.treasuryAccountId || activeAccounts[0]?.id || null
                : null,
          }),
        },
      );
      notify(
        txForm.txType === 'REPAYMENT'
          ? 'Remboursement encaissé en trésorerie et crédit client apuré.'
          : 'Mouvement d’ardoise client enregistré.',
        'success',
      );
      setSelectedCustomer(null);
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur opération ardoise.', 'error');
    }
  };

  const handleSaveLimit = async (c: CustomerProfile) => {
    const val = limitEdits[c.id];
    if (val === undefined) return;
    try {
      await apiFetch(`/api/restaurant/management/customer-credits/${c.id}/limit`, {
        method: 'PATCH',
        body: JSON.stringify({ creditLimitXof: val }),
      });
      notify(`Plafond mis à jour pour ${c.fullName}.`, 'success');
      setLimitEdits((p) => {
        const n = { ...p };
        delete n[c.id];
        return n;
      });
      onReload();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Erreur mise à jour plafond.', 'error');
    }
  };

  return (
    <div className="space-y-5" data-testid="mgmt-section-customers">
      <div>
        <h2 className="text-base font-bold text-[var(--rm-ink)]">
          Clients, ardoises crédit & fidélité
        </h2>
        <p className="text-xs text-[var(--rm-ink-muted)]">
          Chaque remboursement d’ardoise client crédite automatiquement le compte de trésorerie choisi et solde le compte 411.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Clients suivis</p>
          <p className="mt-1 text-xl font-bold text-[var(--rm-ink)] tabular-nums">
            {customers.length}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Encours total d’ardoises (411)</p>
          <p className="mt-1 text-xl font-bold text-[#E05252] tabular-nums">
            {formatFcfa(totalReceivablesXof)}
          </p>
        </div>
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] p-4">
          <p className="text-xs text-[var(--rm-ink-muted)]">Points de fidélité cumulés</p>
          <p className="mt-1 text-xl font-bold text-[#14B8A6] tabular-nums">
            {customers.reduce((s, c) => s + Number(c.loyaltyPoints || 0), 0).toLocaleString('fr-FR')} pts
          </p>
        </div>
      </div>

      {selectedCustomer && canWriteFinance && (
        <form
          onSubmit={(e) => void handleTx(e)}
          className="rounded-xl border border-[#FF8738]/60 bg-[var(--rm-surface)] p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end"
        >
          <div>
            <p className="text-[11px] text-[var(--rm-ink-muted)]">Compte client</p>
            <p className="text-xs font-bold text-[var(--rm-ink)]">{selectedCustomer.fullName}</p>
            <p className="text-[11px] text-[#E05252] tabular-nums">
              Solde actuel : {formatFcfa(selectedCustomer.creditBalanceXof || 0)}
            </p>
          </div>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Opération
            <select
              value={txForm.txType}
              onChange={(e) => {
                const nextType = e.target.value as 'CHARGE' | 'REPAYMENT' | 'ADJUSTMENT';
                setTxForm((prev) => ({
                  ...prev,
                  txType: nextType,
                  amountXof:
                    nextType !== 'ADJUSTMENT' && prev.amountXof < 0
                      ? Math.abs(prev.amountXof)
                      : prev.amountXof,
                }));
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            >
              <option value="REPAYMENT">Encaisser remboursement (+ trésorerie)</option>
              <option value="CHARGE">Imputer nouvelle ardoise</option>
              <option value="ADJUSTMENT">Ajustement manuel (+/-)</option>
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Montant (FCFA)
            <input
              required
              type="number"
              inputMode={txForm.txType === 'ADJUSTMENT' ? 'text' : 'numeric'}
              step={1}
              min={txForm.txType === 'ADJUSTMENT' ? undefined : 1}
              value={txForm.amountXof}
              onKeyDown={(e) => preventDecimalKeyDown(e, txForm.txType === 'ADJUSTMENT')}
              onChange={(e) =>
                setTxForm({
                  ...txForm,
                  amountXof:
                    txForm.txType === 'ADJUSTMENT'
                      ? parseSignedIntInput(e.target.value, 0)
                      : parseIntInput(e.target.value, 0, 0),
                })
              }
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
            {txForm.txType === 'ADJUSTMENT' && (
              <span className="block mt-1 text-[10px] font-normal text-[var(--rm-ink-muted)]">
                Positif = augmente la dette · Négatif = réduit la dette
              </span>
            )}
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Portefeuille encaissement
            <select
              disabled={txForm.txType !== 'REPAYMENT'}
              value={txForm.treasuryAccountId}
              onChange={(e) => {
                const nextId = e.target.value;
                const wallet = activeAccounts.find((a) => a.id === nextId);
                setTxForm({
                  ...txForm,
                  treasuryAccountId: nextId,
                  paymentMethod: inferPaymentMethodFromWallet(wallet),
                });
              }}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm disabled:opacity-50"
            >
              {activeAccounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Mode de règlement
            <select
              disabled={txForm.txType !== 'REPAYMENT'}
              value={txForm.paymentMethod}
              onChange={(e) => setTxForm({ ...txForm, paymentMethod: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm disabled:opacity-50"
            >
              {PAYMENT_METHOD_OPTIONS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs font-semibold text-[var(--rm-ink)]">
            Motif / Réf.
            <input
              value={txForm.notes}
              onChange={(e) => setTxForm({ ...txForm, notes: e.target.value })}
              className="mt-1 w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-sm"
            />
          </label>
          <div className="sm:col-span-2 lg:col-span-6 flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setSelectedCustomer(null)}
              className="px-3 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold cursor-pointer"
            >
              Annuler
            </button>
            <button
              type="submit"
              className="px-5 py-2 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
            >
              Valider
            </button>
          </div>
        </form>
      )}

      <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
              <tr>
                <th className="px-4 py-2.5">Client</th>
                <th className="px-4 py-2.5 text-right">Dépenses totales</th>
                <th className="px-4 py-2.5 text-right">Fidélité</th>
                <th className="px-4 py-2.5 text-right">Plafond ardoise</th>
                <th className="px-4 py-2.5 text-right">Solde dû</th>
                {canWriteFinance && <th className="px-4 py-2.5 text-right">Actions</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
              {customers.length === 0 ? (
                <tr>
                  <td colSpan={canWriteFinance ? 6 : 5} className="px-4 py-6 text-center text-[var(--rm-ink-muted)]">
                    Aucun client enregistré.
                  </td>
                </tr>
              ) : (
                customers.map((c) => {
                  const bal = Number(c.creditBalanceXof || 0);
                  const lim = limitEdits[c.id] ?? Number(c.creditLimitXof ?? 50000);
                  const dirtyLimit = limitEdits[c.id] !== undefined;
                  return (
                    <tr key={c.id}>
                      <td className="px-4 py-2.5">
                        <span className="font-semibold text-[var(--rm-ink)] flex items-center gap-1.5">
                          <UserCheck className="w-3.5 h-3.5 text-[#FF8738]" />
                          {c.fullName}
                        </span>
                        <span className="text-[11px] text-[var(--rm-ink-muted)]">{c.phone}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right">{formatFcfa(c.totalSpentXof)}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-[#14B8A6]">
                        <span className="inline-flex items-center gap-1">
                          <Coins className="w-3 h-3" />
                          {c.loyaltyPoints} pts
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            inputMode="numeric"
                            step={1}
                            min={0}
                            disabled={!canWriteFinance}
                            value={lim}
                            onKeyDown={(e) => preventDecimalKeyDown(e)}
                            onChange={(e) =>
                              setLimitEdits((p) => ({
                                ...p,
                                [c.id]: parseIntInput(e.target.value, 0, 0),
                              }))
                            }
                            className="w-24 text-right px-2 py-1 rounded border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs"
                          />
                          {dirtyLimit && (
                            <button
                              type="button"
                              onClick={() => void handleSaveLimit(c)}
                              className="px-2 py-1 rounded bg-[#FF8738] text-white text-[11px] font-semibold cursor-pointer"
                            >
                              OK
                            </button>
                          )}
                        </div>
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-bold ${
                          bal > 0 ? 'text-[#E05252]' : 'text-[var(--rm-ink)]'
                        }`}
                      >
                        {formatFcfa(bal)}
                      </td>
                      {canWriteFinance && (
                        <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => {
                              const defaultWallet = activeAccounts[0];
                              setSelectedCustomer(c);
                              setTxForm({
                                txType: bal > 0 ? 'REPAYMENT' : 'CHARGE',
                                amountXof: bal > 0 ? bal : 5000,
                                treasuryAccountId: defaultWallet?.id || '',
                                paymentMethod: inferPaymentMethodFromWallet(defaultWallet),
                                reference: '',
                                notes: '',
                              });
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[var(--rm-border)] text-[11px] font-semibold hover:border-[#FF8738] cursor-pointer"
                          >
                            <CreditCard className="w-3 h-3" />
                            <span>{bal > 0 ? 'Encaisser / Ardoise' : 'Ouvrir ardoise'}</span>
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {transactions.length > 0 && (
        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] overflow-hidden">
          <div className="px-5 py-3 border-b border-[var(--rm-border)] text-xs font-bold text-[var(--rm-ink)]">
            Derniers mouvements d’ardoises ({transactions.length})
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[var(--rm-surface-muted)] text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Client</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5 text-right">Montant</th>
                  <th className="px-4 py-2.5 text-right">Solde après</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {transactions.slice(0, 20).map((t) => (
                  <tr key={t.id}>
                    <td className="px-4 py-2.5 text-[var(--rm-ink-muted)]">{formatDateFr(t.createdAt)}</td>
                    <td className="px-4 py-2.5 font-semibold text-[var(--rm-ink)]">{t.customerName || t.customerId}</td>
                    <td className="px-4 py-2.5">
                      {t.txType === 'REPAYMENT'
                        ? 'Remboursement'
                        : t.txType === 'CHARGE'
                        ? 'Imputation ardoise'
                        : 'Ajustement'}
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-bold ${
                        t.txType === 'REPAYMENT'
                          ? 'text-[#14B8A6]'
                          : t.txType === 'CHARGE'
                          ? 'text-[#E05252]'
                          : 'text-[var(--rm-ink)]'
                      }`}
                    >
                      {t.txType === 'REPAYMENT' ? '-' : t.txType === 'CHARGE' ? '+' : '±'}
                      {formatFcfa(t.amountXof)}
                    </td>
                    <td className="px-4 py-2.5 text-right">{formatFcfa(t.balanceAfterXof)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
