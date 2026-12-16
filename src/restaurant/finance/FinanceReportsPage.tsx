import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  BookOpen,
  CalendarDays,
  Download,
  FileText,
  Plus,
  QrCode,
  Receipt,
  TrendingUp,
} from 'lucide-react';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { RevenueCalendar } from '../pos/RevenueCalendar';
import { apiFetch, getStoredToken } from '../../services/api';
import { useToast } from '../../components/Toast';
import {
  CardsGridSkeleton,
  TableSkeleton,
} from '../../components/LoadingSkeletons';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { FinanceOverviewTab } from './FinanceOverviewTab';
import { FinanceB2bTab } from './FinanceB2bTab';
import { FinanceFneTab } from './FinanceFneTab';
import { FinanceAccountingTab } from './FinanceAccountingTab';
import { FinanceZReportsTab } from './FinanceZReportsTab';
import { ManagementFinanceSwitchBar } from '../management/ManagementFinanceSwitchBar';
import {
  formatDateIso,
  type B2bFormState,
  type B2bLineInput,
  type ExpenseRow,
  type FinanceData,
  type FinanceTab,
} from './financeTypes';
import type {
  B2bInvoice,
  CashRegisterSession,
  PaymentRecord,
} from '../../types';

const DEFAULT_B2B_FORM: B2bFormState = {
  docType: 'PROFORMA',
  clientName: '',
  clientCompany: '',
  clientTaxId: '',
  clientEmail: '',
  clientPhone: '',
  clientAddress: '',
  taxRatePercent: 18,
  dueDate: '',
  notes: '',
};

const DEFAULT_B2B_LINES: B2bLineInput[] = [
  {
    description: 'Forfait cocktail / buffet entreprise',
    quantity: 1,
    unitPriceXof: 150000,
  },
];

export function FinanceReportsPage() {
  const { can } = useAuth();
  const canWriteFinance = can('finance:write');
  const canRefundPayments = can('pos:refund');
  const canExportReports = can('reports:read');
  const { t } = useTranslation();
  const { notify } = useToast();
  const [activeTab, setActiveTab] = useState<FinanceTab>('overview');
  const [preselectedFneB2bId, setPreselectedFneB2bId] = useState<string | null>(null);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [data, setData] = useState<FinanceData | null>(null);
  const refundIdempotencyKeys = useRef(new Map<string, string>());
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [b2bDocs, setB2bDocs] = useState<B2bInvoice[]>([]);
  const [registerState, setRegisterState] = useState<{
    activeSession: CashRegisterSession | null;
    zReports: CashRegisterSession[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showExp, setShowExp] = useState(false);
  const [expForm, setExpForm] = useState({
    category: t('finance.defaultCategory'),
    description: '',
    amountXof: 10000,
    expenseDate: formatDateIso(new Date()),
  });

  const [showB2bForm, setShowB2bForm] = useState(false);
  const [savingB2b, setSavingB2b] = useState(false);
  const [b2bForm, setB2bForm] = useState<B2bFormState>(DEFAULT_B2B_FORM);
  const [b2bLines, setB2bLines] = useState<B2bLineInput[]>(DEFAULT_B2B_LINES);
  const [previewB2b, setPreviewB2b] = useState<B2bInvoice | null>(null);
  const [editingB2b, setEditingB2b] = useState<B2bInvoice | null>(null);
  const [editB2bForm, setEditB2bForm] = useState<B2bFormState>(DEFAULT_B2B_FORM);
  const [editB2bLines, setEditB2bLines] = useState<B2bLineInput[]>([]);
  const [confirmDeleteB2bId, setConfirmDeleteB2bId] = useState<string | null>(
    null,
  );
  const [sendB2bTarget, setSendB2bTarget] = useState<B2bInvoice | null>(null);
  const [sendB2bChannel, setSendB2bChannel] = useState<
    'EMAIL' | 'WHATSAPP' | 'BOTH'
  >('EMAIL');
  const [sendB2bEmail, setSendB2bEmail] = useState('');
  const [sendB2bPhone, setSendB2bPhone] = useState('');
  const [sendingB2b, setSendingB2b] = useState(false);
  const [sentWaLink, setSentWaLink] = useState<string | null>(null);

  const [editingExp, setEditingExp] = useState<ExpenseRow | null>(null);
  const [editExpForm, setEditExpForm] = useState({
    category: '',
    description: '',
    amountXof: 0,
    expenseDate: '',
  });
  const [confirmDeleteExpId, setConfirmDeleteExpId] = useState<string | null>(
    null,
  );

  const applyDatePreset = (preset: 'ALL' | 'TODAY' | '7D' | '30D' | 'MONTH') => {
    const today = new Date();
    const todayStr = formatDateIso(today);
    if (preset === 'ALL') {
      setStartDate('');
      setEndDate('');
    } else if (preset === 'TODAY') {
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (preset === '7D') {
      const from = new Date(today);
      from.setDate(today.getDate() - 6);
      setStartDate(formatDateIso(from));
      setEndDate(todayStr);
    } else if (preset === '30D') {
      const from = new Date(today);
      from.setDate(today.getDate() - 29);
      setStartDate(formatDateIso(from));
      setEndDate(todayStr);
    } else if (preset === 'MONTH') {
      const from = new Date(today.getFullYear(), today.getMonth(), 1);
      setStartDate(formatDateIso(from));
      setEndDate(todayStr);
    }
  };

  const load = useCallback(() => {
    setLoadError(null);
    const qs = new URLSearchParams();
    if (startDate) qs.set('startDate', startDate);
    if (endDate) qs.set('endDate', endDate);
    const querySuffix = qs.toString() ? `?${qs.toString()}` : '';

    Promise.all([
      apiFetch<FinanceData>(`/api/restaurant/finance${querySuffix}`),
      apiFetch<{ payments: PaymentRecord[] }>(
        `/api/restaurant/payments${querySuffix}`,
      ),
      apiFetch<{ documents: B2bInvoice[] }>('/api/restaurant/b2b-invoices'),
      apiFetch<{
        activeSession: CashRegisterSession | null;
        zReports: CashRegisterSession[];
      }>('/api/restaurant/pos/register'),
    ])
      .then(([f, p, b2b, reg]) => {
        setData(f);
        setPayments(p.payments);
        setB2bDocs(b2b.documents);
        setRegisterState({
          activeSession: reg.activeSession,
          zReports: reg.zReports || [],
        });
      })
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement des rapports financiers.',
        );
      })
      .finally(() => setLoading(false));
  }, [endDate, startDate]);

  useEffect(() => {
    load();
  }, [load]);

  const addExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/expenses', {
        method: 'POST',
        body: JSON.stringify(expForm),
      });
      notify(t('finance.expenseAddedToast'), 'success');
      setShowExp(false);
      setExpForm({
        category: t('finance.defaultCategory'),
        description: '',
        amountXof: 10000,
        expenseDate: formatDateIso(new Date()),
      });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const openEditExp = (ex: ExpenseRow) => {
    setEditingExp(ex);
    setEditExpForm({
      category: ex.category,
      description: ex.description,
      amountXof: ex.amountXof,
      expenseDate: ex.expenseDate.slice(0, 10),
    });
  };

  const handleUpdateExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExp) return;
    try {
      await apiFetch(`/api/restaurant/expenses/${editingExp.id}`, {
        method: 'PATCH',
        body: JSON.stringify(editExpForm),
      });
      notify('Dépense mise à jour.', 'success');
      setEditingExp(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleDeleteExpense = async (id: string) => {
    try {
      await apiFetch(`/api/restaurant/expenses/${id}`, {
        method: 'DELETE',
      });
      notify('Dépense supprimée.', 'info');
      setConfirmDeleteExpId(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const refundPayment = async (id: string) => {
    // Keep the same key after a network failure so retrying cannot create a
    // second refund if the server committed but the response was lost.
    const idempotencyKey =
      refundIdempotencyKeys.current.get(id) || crypto.randomUUID();
    refundIdempotencyKeys.current.set(id, idempotencyKey);
    try {
      await apiFetch(`/api/restaurant/payments/${id}/refund`, {
        method: 'POST',
        body: JSON.stringify({ idempotencyKey }),
      });
      refundIdempotencyKeys.current.delete(id);
      notify(t('finance.paymentRefundedToast'), 'info');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const downloadCsv = async () => {
    try {
      const token = getStoredToken();
      const qs = new URLSearchParams();
      if (startDate) qs.set('startDate', startDate);
      if (endDate) qs.set('endDate', endDate);
      const querySuffix = qs.toString() ? `?${qs.toString()}` : '';
      const res = await fetch(`/api/restaurant/reports/export${querySuffix}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        credentials: 'include',
      });
      if (!res.ok) {
        const errPayload = (await res.json().catch(() => null)) as {
          error?: string;
          message?: string;
        } | null;
        notify(
          errPayload?.error ||
            errPayload?.message ||
            'Impossible d’exporter le rapport CSV.',
          'error',
        );
        return;
      }
      const text = await res.text();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download =
        startDate || endDate
          ? `rapport-ventes-${startDate || 'debut'}-${endDate || 'fin'}.csv`
          : 'rapport-ventes-restomax.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur réseau lors de l’export CSV.',
        'error',
      );
    }
  };

  const handleCreateB2b = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingB2b(true);
    try {
      await apiFetch('/api/restaurant/b2b-invoices', {
        method: 'POST',
        body: JSON.stringify({
          ...b2bForm,
          items: b2bLines,
        }),
      });
      notify(
        b2bForm.docType === 'PROFORMA'
          ? 'Devis proforma B2B créé.'
          : 'Facture B2B créée.',
        'success',
      );
      setShowB2bForm(false);
      setB2bForm(DEFAULT_B2B_FORM);
      setB2bLines(DEFAULT_B2B_LINES);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingB2b(false);
    }
  };

  const openEditB2b = (doc: B2bInvoice) => {
    setEditingB2b(doc);
    setEditB2bForm({
      docType: doc.docType,
      clientName: doc.clientName,
      clientCompany: doc.clientCompany || '',
      clientTaxId: doc.clientTaxId || '',
      clientEmail: doc.clientEmail || '',
      clientPhone: doc.clientPhone || '',
      clientAddress: doc.clientAddress || '',
      taxRatePercent: doc.taxRatePercent,
      dueDate: doc.dueDate ? doc.dueDate.slice(0, 10) : '',
      notes: doc.notes || '',
    });
    setEditB2bLines(
      doc.items.length > 0
        ? doc.items.map((ln) => ({
            description: ln.description,
            quantity: ln.quantity,
            unitPriceXof: ln.unitPriceXof,
          }))
        : [{ description: '', quantity: 1, unitPriceXof: 0 }],
    );
  };

  const handleUpdateB2b = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingB2b) return;
    setSavingB2b(true);
    try {
      await apiFetch(`/api/restaurant/b2b-invoices/${editingB2b.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...editB2bForm,
          items: editB2bLines,
        }),
      });
      notify('Document B2B mis à jour.', 'success');
      setEditingB2b(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingB2b(false);
    }
  };

  const handleDeleteB2b = async (docId: string) => {
    try {
      await apiFetch(`/api/restaurant/b2b-invoices/${docId}`, {
        method: 'DELETE',
      });
      notify('Document B2B supprimé.', 'info');
      setConfirmDeleteB2bId(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const openSendB2bModal = (
    doc: B2bInvoice,
    defaultChannel?: 'EMAIL' | 'WHATSAPP' | 'BOTH',
  ) => {
    setSendB2bTarget(doc);
    setSendB2bEmail(doc.clientEmail || '');
    setSendB2bPhone(doc.clientPhone || '');
    setSentWaLink(null);
    if (defaultChannel) {
      setSendB2bChannel(defaultChannel);
    } else if (doc.clientEmail && doc.clientPhone) {
      setSendB2bChannel('BOTH');
    } else if (doc.clientPhone && !doc.clientEmail) {
      setSendB2bChannel('WHATSAPP');
    } else {
      setSendB2bChannel('EMAIL');
    }
  };

  const handleSendB2b = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sendB2bTarget) return;
    setSendingB2b(true);
    setSentWaLink(null);
    try {
      const res = await apiFetch<{
        emailSent: boolean;
        emailError?: string;
        whatsappSent: boolean;
        waMeLink?: string;
      }>(`/api/restaurant/b2b-invoices/${sendB2bTarget.id}/send`, {
        method: 'POST',
        body: JSON.stringify({
          channel: sendB2bChannel,
          recipientEmail: sendB2bEmail.trim() || undefined,
          recipientPhone: sendB2bPhone.trim() || undefined,
        }),
      });
      if (res.emailSent) {
        notify('Document B2B envoyé par e-mail.', 'success');
      } else if (res.emailError && sendB2bChannel !== 'WHATSAPP') {
        notify(res.emailError, 'error');
      }
      if (res.whatsappSent) {
        notify('Message WhatsApp expédié.', 'success');
      }
      if (res.waMeLink) {
        setSentWaLink(res.waMeLink);
      } else {
        setSendB2bTarget(null);
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSendingB2b(false);
    }
  };

  const handleUpdateB2bStatus = async (
    docId: string,
    status: B2bInvoice['status'],
  ) => {
    try {
      await apiFetch(`/api/restaurant/b2b-invoices/${docId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify('Statut B2B mis à jour.', 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleConvertProforma = async (docId: string) => {
    try {
      await apiFetch(`/api/restaurant/b2b-invoices/${docId}/convert`, {
        method: 'POST',
      });
      notify('Proforma convertie en facture définitive.', 'success');
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  return (
    <RestaurantLayout
      title={t('pages.financeTitle')}
      actions={
        <div className="flex gap-2">
          {canWriteFinance && activeTab === 'overview' && (
            <button
              type="button"
              onClick={() => setShowExp((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:bg-[var(--rm-surface-hover)] text-[var(--rm-ink)] text-xs font-semibold cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t('pages.expenseBtn')}</span>
            </button>
          )}
          {canWriteFinance && activeTab === 'b2b' && (
            <button
              type="button"
              data-testid="new-b2b-btn"
              onClick={() => setShowB2bForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Nouveau devis / facture B2B</span>
            </button>
          )}
          {canExportReports && <button
            type="button"
            onClick={downloadCsv}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#223044] dark:hover:bg-[#2D4059] dark:border dark:border-[var(--rm-border)] text-white text-xs font-semibold cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t('pages.exportCsvBtn')}</span>
          </button>}
        </div>
      }
    >
      <ManagementFinanceSwitchBar active="finance" />
      {loadError && !data ? (
        <LoadErrorBanner message={loadError} onRetry={load} />
      ) : loading && !data ? (
        <div className="space-y-6" data-testid="finance-loading-skeleton">
          <CardsGridSkeleton cards={4} />
          <TableSkeleton rows={5} columns={5} />
        </div>
      ) : (
        data && (
          <div className="space-y-6">
            {loadError && <LoadErrorBanner message={loadError} onRetry={load} />}
            <div className="inline-flex flex-wrap p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1">
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  activeTab === 'overview'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <TrendingUp className="w-3.5 h-3.5" />
                <span>{t('uiMenus.financeTabs.overview')}</span>
              </button>
              <button
                type="button"
                data-testid="finance-tab-calendar"
                onClick={() => setActiveTab('calendar')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  activeTab === 'calendar'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5" />
                <span>{t('uiMenus.financeTabs.calendar')}</span>
              </button>
              <button
                type="button"
                data-testid="finance-tab-b2b"
                onClick={() => setActiveTab('b2b')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  activeTab === 'b2b'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>{t('uiMenus.financeTabs.b2b', { count: b2bDocs.length })}</span>
              </button>
              <button
                type="button"
                data-testid="finance-tab-fne"
                onClick={() => setActiveTab('fne')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  activeTab === 'fne'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>{t('uiMenus.financeTabs.fne')}</span>
              </button>
              <button
                type="button"
                data-testid="finance-tab-accounting"
                onClick={() => setActiveTab('accounting')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  activeTab === 'accounting'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{t('uiMenus.financeTabs.accounting')}</span>
              </button>
              <button
                type="button"
                data-testid="finance-tab-z"
                onClick={() => setActiveTab('z-reports')}
                className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                  activeTab === 'z-reports'
                    ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                    : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                }`}
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>
                  {t('uiMenus.financeTabs.zReports', {
                    count: registerState?.zReports.length ?? 0,
                  })}
                </span>
              </button>
            </div>

            {activeTab === 'calendar' && (
              <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5">
                <RevenueCalendar />
              </div>
            )}

            {activeTab === 'overview' && (
              <FinanceOverviewTab
                data={data}
                payments={payments}
                startDate={startDate}
                endDate={endDate}
                onChangeStartDate={setStartDate}
                onChangeEndDate={setEndDate}
                onApplyPreset={applyDatePreset}
                showExp={canWriteFinance && showExp}
                expForm={expForm}
                setExpForm={setExpForm}
                onAddExpense={(e) => void addExpense(e)}
                onRefundPayment={(id) => void refundPayment(id)}
                canRefundPayments={canRefundPayments}
                onOpenEditExp={openEditExp}
                confirmDeleteExpId={confirmDeleteExpId}
                setConfirmDeleteExpId={setConfirmDeleteExpId}
                onDeleteExpense={(id) => void handleDeleteExpense(id)}
                editingExp={editingExp}
                onCloseEditExp={() => setEditingExp(null)}
                editExpForm={editExpForm}
                setEditExpForm={setEditExpForm}
                onUpdateExpense={(e) => void handleUpdateExpense(e)}
              />
            )}

            {activeTab === 'b2b' && (
              <FinanceB2bTab
                b2bDocs={b2bDocs}
                showB2bForm={showB2bForm}
                onCloseB2bForm={() => setShowB2bForm(false)}
                savingB2b={savingB2b}
                b2bForm={b2bForm}
                setB2bForm={setB2bForm}
                b2bLines={b2bLines}
                setB2bLines={setB2bLines}
                onCreateB2b={(e) => void handleCreateB2b(e)}
                onUpdateB2bStatus={(id, st) => void handleUpdateB2bStatus(id, st)}
                onConvertProforma={(id) => void handleConvertProforma(id)}
                onOpenSendB2b={openSendB2bModal}
                onOpenEditB2b={openEditB2b}
                onCertifyFne={(docId) => {
                  setPreselectedFneB2bId(docId);
                  setActiveTab('fne');
                }}
                previewB2b={previewB2b}
                setPreviewB2b={setPreviewB2b}
                confirmDeleteB2bId={confirmDeleteB2bId}
                setConfirmDeleteB2bId={setConfirmDeleteB2bId}
                onDeleteB2b={(id) => void handleDeleteB2b(id)}
                editingB2b={editingB2b}
                onCloseEditB2b={() => setEditingB2b(null)}
                editB2bForm={editB2bForm}
                setEditB2bForm={setEditB2bForm}
                editB2bLines={editB2bLines}
                setEditB2bLines={setEditB2bLines}
                onUpdateB2b={(e) => void handleUpdateB2b(e)}
                sendB2bTarget={sendB2bTarget}
                onCloseSendB2b={() => setSendB2bTarget(null)}
                sendB2bChannel={sendB2bChannel}
                setSendB2bChannel={setSendB2bChannel}
                sendB2bEmail={sendB2bEmail}
                setSendB2bEmail={setSendB2bEmail}
                sendB2bPhone={sendB2bPhone}
                setSendB2bPhone={setSendB2bPhone}
                sendingB2b={sendingB2b}
                sentWaLink={sentWaLink}
                onSendB2b={(e) => void handleSendB2b(e)}
              />
            )}

            {activeTab === 'fne' && (
              <FinanceFneTab
                canWriteFinance={canWriteFinance}
                preselectedB2bId={preselectedFneB2bId}
                onClearPreselectedB2b={() => setPreselectedFneB2bId(null)}
                onChanged={load}
              />
            )}

            {activeTab === 'accounting' && (
              <FinanceAccountingTab
                canWriteFinance={canWriteFinance}
                startDate={startDate}
                endDate={endDate}
              />
            )}

            {activeTab === 'z-reports' && (
              <FinanceZReportsTab registerState={registerState} />
            )}
          </div>
        )
      )}
    </RestaurantLayout>
  );
}
