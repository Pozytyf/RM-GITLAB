import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CalendarDays,
  CheckCircle2,
  Edit3,
  ExternalLink,
  List,
  MessageCircle,
  Plus,
  Search,
  Send,
  X,
} from 'lucide-react';
import { RestaurantLayout } from '../RestaurantLayout';
import { useAuth } from '../../app/providers/AuthProvider';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import {
  formatDateTimeFr,
  formatFcfa,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import type { DiningTable, Reservation } from '../../types';
import {
  ReservationDailyCalendar,
  type CalendarServiceWindow,
} from './ReservationDailyCalendar';

interface WhatsappDispatchResponse {
  dispatched: boolean;
  status: 'SENT' | 'QUEUED_NO_WHATSAPP' | 'FAILED';
  recipientPhone: string;
  waMeLink: string;
  body: string;
  whatsappConfirmedAt?: string | null;
  errorMessage?: string;
}

function getLocalYmd(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildDefaultWhatsappConfirmation(r: Reservation): string {
  const dtText = formatDateTimeFr(r.reservedAt);
  const tablePart = r.tableLabel ? ` (Table ${r.tableLabel})` : '';
  return [
    `Bonjour ${r.customerName},`,
    `Votre réservation pour ${r.partySize} personne(s)${tablePart} le ${dtText} est confirmée.`,
    r.depositPaidXof && r.depositPaidXof > 0
      ? `Acompte enregistré : ${formatFcfa(r.depositPaidXof)}.`
      : '',
    `Merci et à très bientôt !`,
  ]
    .filter(Boolean)
    .join('\n');
}

export function ReservationsPage({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { can } = useAuth();
  const canWriteReservations = can('reservations:write');
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [tables, setTables] = useState<DiningTable[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'CALENDAR' | 'LIST'>('CALENDAR');
  const [calendarDate, setCalendarDate] = useState<string>(getLocalYmd());
  const [serviceWindow, setServiceWindow] = useState<CalendarServiceWindow>('ALL');
  const [showAdd, setShowAdd] = useState(false);
  const [search, setSearch] = useState('');
  const [periodFilter, setPeriodFilter] = useState<'ALL' | 'TODAY' | 'UPCOMING'>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [form, setForm] = useState({
    customerName: '',
    customerPhone: '',
    customerEmail: '',
    partySize: 4,
    durationMinutes: 120,
    reservedAt: new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 16),
    tableId: '',
    depositPaidXof: 0,
    notes: '',
    notifyWhatsapp: true,
  });
  const [editing, setEditing] = useState<{
    id: string;
    customerName: string;
    customerPhone: string;
    customerEmail: string;
    partySize: number;
    durationMinutes: number;
    reservedAt: string;
    tableId: string;
    status: string;
    depositPaidXof: number;
    notes: string;
  } | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [whatsappFallback, setWhatsappFallback] =
    useState<WhatsappDispatchResponse | null>(null);
  const [whatsappModalTarget, setWhatsappModalTarget] = useState<Reservation | null>(null);
  const [whatsappCustomMsg, setWhatsappCustomMsg] = useState('');
  const [whatsappAutoConfirm, setWhatsappAutoConfirm] = useState(true);
  const [sendingWaId, setSendingWaId] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    Promise.all([
      apiFetch<{ reservations: Reservation[] }>('/api/restaurant/reservations'),
      apiFetch<{ tables: DiningTable[] }>('/api/restaurant/tables'),
    ])
      .then(([r, tbls]) => {
        setReservations(r.reservations);
        setTables(tbls.tables);
      })
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement des réservations.',
        );
      });
  }, []);

  useEffect(() => {
    load();
    const pollTimer = window.setInterval(() => load(), 30000);
    return () => window.clearInterval(pollTimer);
  }, [load]);

  const handleRealtimeEvent = useCallback(
    (eventType: string) => {
      if (
        eventType === 'reservation:created' ||
        eventType === 'reservation:updated' ||
        eventType === 'table:updated'
      ) {
        load();
      }
    },
    [load],
  );

  const openWhatsappModal = (reservation: Reservation) => {
    setWhatsappModalTarget(reservation);
    setWhatsappCustomMsg(buildDefaultWhatsappConfirmation(reservation));
    setWhatsappAutoConfirm(true);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await apiFetch<{
        id: string;
        whatsappResult?: WhatsappDispatchResponse | null;
      }>('/api/restaurant/reservations', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          reservedAt: new Date(form.reservedAt).toISOString(),
        }),
      });
      notify(t('reservations.createdToast'), 'success');
      if (res.whatsappResult) {
        if (res.whatsappResult.dispatched) {
          notify('Confirmation WhatsApp envoyée via API Cloud.', 'success');
        } else {
          setWhatsappFallback(res.whatsappResult);
        }
      }
      setForm({
        customerName: '',
        customerPhone: '',
        customerEmail: '',
        partySize: 4,
        durationMinutes: 120,
        reservedAt: new Date(Date.now() + 3600 * 1000).toISOString().slice(0, 16),
        tableId: '',
        depositPaidXof: 0,
        notes: '',
        notifyWhatsapp: true,
      });
      setShowAdd(false);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const openEditModal = (r: Reservation) => {
    const dt = new Date(r.reservedAt);
    const localDt = Number.isNaN(dt.getTime())
      ? r.reservedAt.slice(0, 16)
      : `${getLocalYmd(dt)}T${String(dt.getHours()).padStart(2, '0')}:${String(
          dt.getMinutes(),
        ).padStart(2, '0')}`;
    setEditing({
      id: r.id,
      customerName: r.customerName,
      customerPhone: r.customerPhone,
      customerEmail: r.customerEmail || '',
      partySize: r.partySize,
      durationMinutes: Number(r.durationMinutes || 120),
      reservedAt: localDt,
      tableId: r.tableId || '',
      status: r.status,
      depositPaidXof: r.depositPaidXof || 0,
      notes: r.notes || '',
    });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSavingEdit(true);
    try {
      await apiFetch(`/api/restaurant/reservations/${editing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          customerName: editing.customerName,
          customerPhone: editing.customerPhone,
          customerEmail: editing.customerEmail,
          partySize: editing.partySize,
          durationMinutes: editing.durationMinutes,
          reservedAt: new Date(editing.reservedAt).toISOString(),
          tableId: editing.tableId || null,
          status: editing.status,
          depositPaidXof: editing.depositPaidXof,
          notes: editing.notes,
        }),
      });
      notify('Réservation mise à jour.', 'success');
      setEditing(null);
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const setStatus = async (id: string, status: string) => {
    try {
      await apiFetch(`/api/restaurant/reservations/${id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleDispatchWhatsapp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whatsappModalTarget) return;
    setSendingWaId(whatsappModalTarget.id);
    try {
      const res = await apiFetch<WhatsappDispatchResponse>(
        `/api/restaurant/reservations/${whatsappModalTarget.id}/whatsapp`,
        {
          method: 'POST',
          body: JSON.stringify({
            customMessage: whatsappCustomMsg,
            confirmReservation: whatsappAutoConfirm,
          }),
        },
      );
      setWhatsappModalTarget(null);
      if (res.dispatched) {
        notify(`Confirmation WhatsApp envoyée à ${res.recipientPhone}.`, 'success');
      } else {
        setWhatsappFallback(res);
      }
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setSendingWaId(null);
    }
  };

  const handleClickFreeCalendarSlot = (tableId: string, hour: number) => {
    if (!canWriteReservations) return;
    const hh = String(hour).padStart(2, '0');
    setForm((prev) => ({
      ...prev,
      tableId,
      reservedAt: `${calendarDate}T${hh}:00`,
    }));
    setShowAdd(true);
  };

  const todayYmd = getLocalYmd();
  const nowMs = Date.now();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reservations.filter((r) => {
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (periodFilter === 'TODAY' && r.reservedAt.slice(0, 10) !== todayYmd) {
        return false;
      }
      if (periodFilter === 'UPCOMING') {
        const dt = new Date(r.reservedAt).getTime();
        if (Number.isNaN(dt) || dt < nowMs - 30 * 60 * 1000) return false;
      }
      if (q) {
        const hay = [
          r.customerName,
          r.customerPhone,
          r.customerEmail || '',
          r.notes || '',
          r.tableLabel || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [reservations, search, periodFilter, statusFilter, todayYmd, nowMs]);

  const toolbarActions = (
    <div className="flex items-center gap-2">
      <div className="inline-flex p-0.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)]">
        <button
          type="button"
          data-testid="reservations-view-calendar"
          onClick={() => setViewMode('CALENDAR')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
            viewMode === 'CALENDAR'
              ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
              : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
          }`}
        >
          <CalendarDays className="w-3.5 h-3.5" />
          <span>Calendrier</span>
        </button>
        <button
          type="button"
          data-testid="reservations-view-list"
          onClick={() => setViewMode('LIST')}
          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold cursor-pointer ${
            viewMode === 'LIST'
              ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
              : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
          }`}
        >
          <List className="w-3.5 h-3.5" />
          <span>Liste</span>
        </button>
      </div>
      {canWriteReservations && (
        <button
          type="button"
          data-testid="new-reservation-btn"
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>{t('pages.newReservationBtn')}</span>
        </button>
      )}
    </div>
  );

  const content = (
    <>
      <div className="space-y-6">
        {embedded && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {toolbarActions}
          </div>
        )}
        {loadError && <LoadErrorBanner message={loadError} onRetry={load} />}
        {whatsappFallback && (
          <div className="bg-[var(--rm-surface)] border border-[#25D366]/40 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-xs font-bold text-[var(--rm-ink)] flex items-center gap-1.5">
                <MessageCircle className="w-4 h-4 text-[#25D366]" />
                <span>
                  {whatsappFallback.status === 'FAILED'
                    ? `Envoi API WhatsApp échoué (${whatsappFallback.errorMessage || 'erreur'}).`
                    : 'Lien direct WhatsApp prêt pour confirmation client.'}
                </span>
              </p>
              <p className="text-[11px] text-[var(--rm-ink-muted)] line-clamp-2 whitespace-pre-line">
                {whatsappFallback.body}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <a
                href={whatsappFallback.waMeLink}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#25D366] hover:opacity-90 text-white text-xs font-bold"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Ouvrir WhatsApp</span>
              </a>
              <button
                type="button"
                onClick={() => setWhatsappFallback(null)}
                aria-label="Fermer"
                className="p-1.5 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {canWriteReservations && showAdd && (
          <form
            onSubmit={handleCreate}
            className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  {t('reservations.customerLabel')}
                </label>
                <input
                  required
                  type="text"
                  value={form.customerName}
                  onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                  placeholder="Nom complet"
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  {t('reservations.phoneLabel')}
                </label>
                <input
                  required
                  type="text"
                  value={form.customerPhone}
                  onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
                  placeholder="Ex: +225 07..."
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  E-mail (optionnel)
                </label>
                <input
                  type="email"
                  value={form.customerEmail}
                  onChange={(e) => setForm({ ...form, customerEmail: e.target.value })}
                  placeholder="client@exemple.com"
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                    Couverts
                  </label>
                  <input
                    required
                    type="number"
                    inputMode="numeric"
                    step={1}
                    min={1}
                    value={form.partySize}
                    onKeyDown={(e) => preventDecimalKeyDown(e)}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        partySize: parseIntInput(e.target.value, 2, 1),
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                    Durée (min)
                  </label>
                  <select
                    value={form.durationMinutes}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        durationMinutes: Number(e.target.value) || 120,
                      })
                    }
                    className="w-full px-2 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                  >
                    <option value={60}>1h00</option>
                    <option value={90}>1h30</option>
                    <option value={120}>2h00</option>
                    <option value={180}>3h00</option>
                    <option value={240}>4h00</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  {t('reservations.dateTimeLabel')}
                </label>
                <input
                  required
                  type="datetime-local"
                  value={form.reservedAt}
                  onChange={(e) => setForm({ ...form, reservedAt: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  {t('reservations.tableLabel')}
                </label>
                <select
                  value={form.tableId}
                  onChange={(e) => setForm({ ...form, tableId: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] text-sm bg-[var(--rm-surface)] text-[var(--rm-ink)]"
                >
                  <option value="">{t('reservations.toAssign')}</option>
                  {tables.map((tbl) => (
                    <option key={tbl.id} value={tbl.id}>
                      {tbl.label} ({tbl.capacity}p)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Acompte versé (FCFA)
                </label>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={form.depositPaidXof}
                  onKeyDown={(e) => preventDecimalKeyDown(e)}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      depositPaidXof: parseIntInput(e.target.value, 0, 0),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm tabular-nums"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Notes / demandes spéciales
                </label>
                <input
                  type="text"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Anniversaire, terrasse, allergie..."
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                />
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-[var(--rm-ink)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={form.notifyWhatsapp}
                  onChange={(e) =>
                    setForm({ ...form, notifyWhatsapp: e.target.checked })
                  }
                />
                <span>Envoyer une confirmation WhatsApp automatique au client</span>
              </label>
              <button
                type="submit"
                className="py-2.5 px-5 rounded-lg bg-[#182333] dark:bg-[#223044] hover:bg-[#223044] dark:hover:bg-[#2D4059] dark:border dark:border-[var(--rm-border)] text-white text-xs font-semibold cursor-pointer"
              >
                {t('common.save')}
              </button>
            </div>
          </form>
        )}

        {viewMode === 'CALENDAR' && (
          <ReservationDailyCalendar
            selectedDate={calendarDate}
            onChangeDate={setCalendarDate}
            serviceWindow={serviceWindow}
            onChangeServiceWindow={setServiceWindow}
            tables={tables}
            reservations={reservations}
            canWrite={canWriteReservations}
            onSelectReservation={openEditModal}
            onOpenWhatsappModal={openWhatsappModal}
            onClickFreeSlot={handleClickFreeCalendarSlot}
          />
        )}

        {viewMode === 'LIST' && (
          <>
            <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 flex flex-col lg:flex-row lg:items-center gap-3">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Rechercher un client, téléphone, e-mail, table ou note..."
                  className="w-full pl-9 pr-8 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {(
                  [
                    { id: 'ALL', label: 'Toutes' },
                    { id: 'TODAY', label: 'Aujourd’hui' },
                    { id: 'UPCOMING', label: 'À venir' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPeriodFilter(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      periodFilter === tab.id
                        ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                        : 'border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}

                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-semibold"
                >
                  <option value="ALL">Tous statuts</option>
                  <option value="PENDING">En attente</option>
                  <option value="CONFIRMED">Confirmée</option>
                  <option value="SEATED">Installée</option>
                  <option value="COMPLETED">Terminée · table libérée</option>
                  <option value="CANCELLED">Annulée</option>
                </select>
              </div>
            </div>

            <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="bg-[var(--rm-surface-muted)] text-xs text-[var(--rm-ink-muted)]">
                    <tr>
                      <th className="px-5 py-3 font-semibold">{t('reservations.customerLabel')}</th>
                      <th className="px-5 py-3 font-semibold">{t('reservations.dateTimeLabel')}</th>
                      <th className="px-5 py-3 font-semibold text-right">
                        {t('reservations.partySizeLabel')}
                      </th>
                      <th className="px-5 py-3 font-semibold">{t('reservations.tableLabel')}</th>
                      <th className="px-5 py-3 font-semibold">Acompte & WhatsApp</th>
                      <th className="px-5 py-3 font-semibold">{t('reservations.colStatus')}</th>
                      <th className="px-5 py-3 font-semibold text-right">
                        {t('reservations.colActions')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--rm-border-subtle)]">
                    {filtered.length === 0 ? (
                      <tr>
                        <td
                          colSpan={7}
                          className="px-5 py-10 text-center text-sm text-[var(--rm-ink-muted)]"
                        >
                          Aucune réservation ne correspond aux critères sélectionnés.
                        </td>
                      </tr>
                    ) : (
                      filtered.map((r) => (
                        <tr
                          key={r.id}
                          className="hover:bg-[var(--rm-surface-hover)] transition-colors"
                        >
                          <td className="px-5 py-3">
                            <p className="font-semibold text-[var(--rm-ink)]">
                              {r.customerName}
                            </p>
                            <p className="text-xs text-[var(--rm-ink-muted)] font-mono">
                              {r.customerPhone}
                            </p>
                            {r.customerEmail && (
                              <p className="text-[11px] text-[var(--rm-ink-muted)]">
                                {r.customerEmail}
                              </p>
                            )}
                            {r.notes && (
                              <p className="text-[11px] text-[var(--rm-ink)] italic mt-1 max-w-xs">
                                « {r.notes} »
                              </p>
                            )}
                            {r.source === 'PUBLIC_HOME' && (
                              <p className="text-[10px] font-semibold text-[#FF8738] mt-0.5">
                                Réservation en ligne
                              </p>
                            )}
                          </td>
                          <td className="px-5 py-3 text-xs text-[var(--rm-ink)] tabular-nums">
                            <p>{formatDateTimeFr(r.reservedAt)}</p>
                            <p className="text-[11px] text-[var(--rm-ink-muted)]">
                              Durée {r.durationMinutes || 120} min
                            </p>
                          </td>
                          <td className="px-5 py-3 text-right font-semibold text-[var(--rm-ink)] tabular-nums">
                            {r.partySize}
                          </td>
                          <td className="px-5 py-3 text-xs text-[var(--rm-ink)]">
                            {r.tableLabel || t('reservations.unassigned')}
                          </td>
                          <td className="px-5 py-3 text-xs tabular-nums space-y-1">
                            {r.depositPaidXof && r.depositPaidXof > 0 ? (
                              <div>
                                <span className="font-semibold text-[#14B8A6]">
                                  {formatFcfa(r.depositPaidXof)}
                                </span>
                                {r.depositPaymentMethod && (
                                  <p className="text-[10px] text-[var(--rm-ink-muted)]">
                                    {r.depositPaymentMethod}
                                    {r.depositPaymentRef ? ` · ${r.depositPaymentRef}` : ''}
                                  </p>
                                )}
                              </div>
                            ) : (
                              <span className="text-[var(--rm-ink-muted)]">Sans acompte</span>
                            )}
                            {r.whatsappConfirmedAt ? (
                              <p className="text-[10px] font-semibold text-[#16A34A] flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>
                                  Confirmée WA · {formatDateTimeFr(r.whatsappConfirmedAt)}
                                </span>
                              </p>
                            ) : r.whatsappLastStatus ? (
                              <p className="text-[10px] text-[var(--rm-ink-muted)]">
                                WhatsApp : {r.whatsappLastStatus}
                              </p>
                            ) : null}
                          </td>
                          <td className="px-5 py-3 text-xs font-semibold">
                            <span
                              className={
                                r.status === 'CONFIRMED' || r.status === 'COMPLETED'
                                  ? 'text-[#14B8A6]'
                                  : r.status === 'CANCELLED'
                                    ? 'text-[#E05252]'
                                    : 'text-[#FF8738]'
                              }
                            >
                              {t(`reservations.statuses.${r.status}`, { defaultValue: r.status })}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-right space-x-2.5 text-xs whitespace-nowrap">
                            {canWriteReservations && (
                              <button
                                type="button"
                                onClick={() => openEditModal(r)}
                                className="inline-flex items-center gap-1 font-semibold text-[var(--rm-ink)] hover:text-[#FF8738] cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Modifier</span>
                              </button>
                            )}
                            {canWriteReservations && (
                              <button
                                type="button"
                                disabled={sendingWaId === r.id}
                                onClick={() => openWhatsappModal(r)}
                                className="inline-flex items-center gap-1 font-semibold text-[#25D366] hover:underline cursor-pointer disabled:opacity-50"
                              >
                                <MessageCircle className="w-3.5 h-3.5" />
                                <span>{sendingWaId === r.id ? 'Envoi...' : 'WhatsApp'}</span>
                              </button>
                            )}
                            {canWriteReservations && r.status === 'SEATED' && (
                              <button
                                type="button"
                                onClick={() => setStatus(r.id, 'COMPLETED')}
                                className="font-semibold text-[#14B8A6] hover:underline cursor-pointer"
                              >
                                {t('reservations.releaseTableBtn')}
                              </button>
                            )}
                            {canWriteReservations &&
                              ['PENDING', 'CONFIRMED'].includes(r.status) && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => setStatus(r.id, 'SEATED')}
                                    className="font-semibold text-[#14B8A6] hover:underline cursor-pointer"
                                  >
                                    {t('reservations.seatBtn')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setStatus(r.id, 'CANCELLED')}
                                    className="font-semibold text-[#E05252] hover:underline cursor-pointer"
                                  >
                                    {t('common.cancel')}
                                  </button>
                                </>
                              )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>

      {/* WhatsApp confirmation modal */}
      {canWriteReservations && whatsappModalTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleDispatchWhatsapp}
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-[#25D366]" />
                <h3 className="text-base font-bold text-[var(--rm-ink)]">
                  Confirmer par WhatsApp
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setWhatsappModalTarget(null)}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--rm-ink-muted)]">
              Destinataire :{' '}
              <strong className="text-[var(--rm-ink)]">
                {whatsappModalTarget.customerName} ({whatsappModalTarget.customerPhone})
              </strong>
            </p>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                Message de confirmation
              </label>
              <textarea
                rows={5}
                required
                value={whatsappCustomMsg}
                onChange={(e) => setWhatsappCustomMsg(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              />
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-[var(--rm-ink)] cursor-pointer">
              <input
                type="checkbox"
                checked={whatsappAutoConfirm}
                onChange={(e) => setWhatsappAutoConfirm(e.target.checked)}
              />
              <span>Marquer la réservation comme confirmée</span>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setWhatsappModalTarget(null)}
                className="px-4 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={sendingWaId === whatsappModalTarget.id}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#25D366] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {sendingWaId === whatsappModalTarget.id
                    ? 'Envoi...'
                    : 'Envoyer confirmation'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {canWriteReservations && editing && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEdit}
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--rm-ink)]">
                Modifier & Assigner la réservation
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="text-xs text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                Fermer
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-[var(--rm-ink)] mb-1">Client</label>
                <input
                  required
                  type="text"
                  value={editing.customerName}
                  onChange={(e) =>
                    setEditing({ ...editing, customerName: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[var(--rm-ink)] mb-1">Téléphone</label>
                <input
                  required
                  type="text"
                  value={editing.customerPhone}
                  onChange={(e) =>
                    setEditing({ ...editing, customerPhone: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[var(--rm-ink)] mb-1">E-mail</label>
                <input
                  type="email"
                  value={editing.customerEmail}
                  onChange={(e) =>
                    setEditing({ ...editing, customerEmail: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">Couverts</label>
                  <input
                    required
                    type="number"
                    inputMode="numeric"
                    step={1}
                    min={1}
                    value={editing.partySize}
                    onKeyDown={(e) => preventDecimalKeyDown(e)}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        partySize: parseIntInput(e.target.value, 1, 1),
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[var(--rm-ink)] mb-1">Durée</label>
                  <select
                    value={editing.durationMinutes}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        durationMinutes: Number(e.target.value) || 120,
                      })
                    }
                    className="w-full px-2 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] tabular-nums"
                  >
                    <option value={60}>1h00</option>
                    <option value={90}>1h30</option>
                    <option value={120}>2h00</option>
                    <option value={180}>3h00</option>
                    <option value={240}>4h00</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-[var(--rm-ink)] mb-1">Date & heure</label>
                <input
                  required
                  type="datetime-local"
                  value={editing.reservedAt}
                  onChange={(e) =>
                    setEditing({ ...editing, reservedAt: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[var(--rm-ink)] mb-1">Table assignée</label>
                <select
                  value={editing.tableId}
                  onChange={(e) => setEditing({ ...editing, tableId: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
                >
                  <option value="">À assigner</option>
                  {tables.map((tbl) => (
                    <option key={tbl.id} value={tbl.id}>
                      {tbl.label} ({tbl.capacity}p)
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[var(--rm-ink)] mb-1">Statut</label>
                <select
                  value={editing.status}
                  onChange={(e) => setEditing({ ...editing, status: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
                >
                  <option value="PENDING">En attente</option>
                  <option value="CONFIRMED">Confirmée</option>
                  <option value="SEATED">Installée</option>
                  <option value="COMPLETED">Terminée · table libérée</option>
                  <option value="CANCELLED">Annulée</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[var(--rm-ink)] mb-1">Acompte (FCFA)</label>
                <input
                  type="number"
                  inputMode="numeric"
                  step={1}
                  min={0}
                  value={editing.depositPaidXof}
                  onKeyDown={(e) => preventDecimalKeyDown(e)}
                  onChange={(e) =>
                    setEditing({
                      ...editing,
                      depositPaidXof: parseIntInput(e.target.value, 0, 0),
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] tabular-nums"
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="block font-semibold text-[var(--rm-ink)] mb-1">
                Notes / demandes spéciales
              </label>
              <textarea
                rows={2}
                value={editing.notes}
                onChange={(e) => setEditing({ ...editing, notes: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)]"
              />
            </div>

            <div className="flex items-center justify-between gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const found = reservations.find((r) => r.id === editing.id);
                  setEditing(null);
                  if (found) openWhatsappModal(found);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#25D366]/50 text-[#25D366] text-xs font-semibold cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>WhatsApp</span>
              </button>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(null)}
                  className="px-4 py-2 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {savingEdit ? 'Enregistrement...' : 'Enregistrer'}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </>
  );

  if (embedded) {
    return content;
  }

  return (
    <RestaurantLayout
      title={t('pages.reservationsTitle')}
      onRealtimeEvent={handleRealtimeEvent}
      actions={toolbarActions}
    >
      {content}
    </RestaurantLayout>
  );
}
