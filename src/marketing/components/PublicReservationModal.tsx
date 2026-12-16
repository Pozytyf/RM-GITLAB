import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  MapPin,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  Smartphone,
  Star,
  Store,
  Users,
  X,
} from 'lucide-react';
import type { PublicReservationRestaurant } from '../../types';
import { getCsrfCookieToken } from '../../services/api';
import { sanitizeExternalHref } from '../../utils/safeUrl';
import {
  formatDateTimeFr,
  formatFcfa,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';

async function fetchWithCsrf(url: string, init: RequestInit): Promise<Response> {
  const buildHeaders = (csrfToken: string | null): HeadersInit => ({
    ...(init.headers as Record<string, string> | undefined),
    'X-CSRF-Token': csrfToken || '',
  });
  const csrfBefore = getCsrfCookieToken();
  const res = await fetch(url, {
    ...init,
    credentials: 'include',
    headers: buildHeaders(csrfBefore),
  });
  if (res.status === 403 && !csrfBefore) {
    const bootstrapped = getCsrfCookieToken();
    if (bootstrapped) {
      return fetch(url, {
        ...init,
        credentials: 'include',
        headers: buildHeaders(bootstrapped),
      });
    }
  }
  return res;
}

interface PublicReservationModalProps {
  open: boolean;
  onClose: () => void;
}

interface ReservationReceipt {
  id: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  partySize: number;
  reservedAt: string;
  depositRequiredXof: number;
  depositPaidXof: number;
  depositPaymentMethod: string;
  depositPaymentRef: string;
  restaurant: {
    id: string;
    name: string;
    slug: string;
    city: string;
    address: string;
    phone: string;
    openingHours: string;
  };
}

type DepositMethod = 'WAVE' | 'ORANGE_MONEY' | 'MTN_MOMO' | 'CARD';

function getDefaultDateTimeLocal(): string {
  const dt = new Date(Date.now() + 3 * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}T${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

export function PublicReservationModal({
  open,
  onClose,
}: PublicReservationModalProps) {
  const [restaurants, setRestaurants] = useState<PublicReservationRestaurant[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [listError, setListError] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');

  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [partySize, setPartySize] = useState(2);
  const [reservedAt, setReservedAt] = useState(getDefaultDateTimeLocal);
  const [notes, setNotes] = useState('');
  const [acceptedConditions, setAcceptedConditions] = useState(false);

  const [paymentMethod, setPaymentMethod] = useState<DepositMethod>('WAVE');
  const [paymentPhone, setPaymentPhone] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmingPayment, setConfirmingPayment] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [pendingCheckout, setPendingCheckout] = useState<{
    reservationId: string;
    reservationToken: string;
    checkoutUrl: string | null;
    simulated: boolean;
    depositRequiredXof: number;
    paymentMethod: string;
    restaurantName: string;
    customerName: string;
    reservedAt: string;
    partySize: number;
  } | null>(null);
  const [receipt, setReceipt] = useState<ReservationReceipt | null>(null);

  const loadRestaurants = useCallback(async () => {
    setLoadingList(true);
    setListError('');
    try {
      const res = await fetch('/api/public/reservations/restaurants');
      const json = (await res.json().catch(() => ({}))) as {
        restaurants?: PublicReservationRestaurant[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(json.error || 'Impossible de charger les restaurants.');
      }
      const list = json.restaurants || [];
      setRestaurants(list);
      setSelectedId((prev) =>
        prev && list.some((r) => r.id === prev) ? prev : list[0]?.id || '',
      );
    } catch (err) {
      setListError(
        err instanceof Error
          ? err.message
          : 'Erreur réseau lors du chargement des restaurants.',
      );
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadRestaurants();
  }, [open, loadRestaurants]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const filteredRestaurants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return restaurants;
    return restaurants.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.city.toLowerCase().includes(q) ||
        r.address.toLowerCase().includes(q),
    );
  }, [restaurants, searchQuery]);

  const selectedRestaurant = useMemo(
    () => restaurants.find((r) => r.id === selectedId) || null,
    [restaurants, selectedId],
  );

  const handleSelectRestaurant = (id: string) => {
    setSelectedId(id);
    setAcceptedConditions(false);
    setSubmitError('');
  };

  const handleResetAndClose = () => {
    setPendingCheckout(null);
    setReceipt(null);
    setSubmitError('');
    onClose();
  };

  const handleStartNew = () => {
    setPendingCheckout(null);
    setReceipt(null);
    setAcceptedConditions(false);
    setNotes('');
    setSubmitError('');
    setReservedAt(getDefaultDateTimeLocal());
  };

  const handleConfirmPendingDeposit = useCallback(
    async (silent = false) => {
      if (!pendingCheckout) return;
      if (!silent) {
        setConfirmingPayment(true);
        setSubmitError('');
      }
      try {
        const res = await fetchWithCsrf(
          `/api/public/reservations/${encodeURIComponent(pendingCheckout.reservationId)}/confirm-deposit`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Reservation-Tracking-Token': pendingCheckout.reservationToken,
            },
            body: JSON.stringify({
              reservationToken: pendingCheckout.reservationToken,
            }),
          },
        );
        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          completed?: boolean;
          providerMessage?: string;
          reservation?: ReservationReceipt;
          restaurant?: ReservationReceipt['restaurant'];
        };
        if (!res.ok) {
          throw new Error(
            json.error || 'Paiement non confirmé par la passerelle.',
          );
        }
        if (json.completed && json.reservation && json.restaurant) {
          setReceipt({
            ...json.reservation,
            restaurant: json.restaurant,
          });
          setPendingCheckout(null);
        } else if (!silent) {
          setSubmitError(
            json.providerMessage ||
              'Le paiement est encore en attente. Finalisez l’opération puis réessayez.',
          );
        }
      } catch (err) {
        if (!silent) {
          setSubmitError(
            err instanceof Error
              ? err.message
              : 'Impossible de vérifier le paiement en ligne.',
          );
        }
      } finally {
        if (!silent) {
          setConfirmingPayment(false);
        }
      }
    },
    [pendingCheckout],
  );

  useEffect(() => {
    if (!open || !pendingCheckout || pendingCheckout.simulated) return;
    const timer = window.setInterval(async () => {
      try {
        const res = await fetch(
          `/api/public/reservations/${encodeURIComponent(pendingCheckout.reservationId)}/status`,
          {
            headers: {
              'X-Reservation-Tracking-Token': pendingCheckout.reservationToken,
            },
          },
        );
        if (!res.ok) return;
        const json = (await res.json().catch(() => ({}))) as {
          reservation?: ReservationReceipt & { depositStatus?: string };
          restaurant?: ReservationReceipt['restaurant'];
        };
        if (
          json.reservation &&
          json.restaurant &&
          (json.reservation.depositStatus === 'PAID' ||
            json.reservation.depositPaidXof > 0)
        ) {
          setReceipt({
            ...json.reservation,
            restaurant: json.restaurant,
          });
          setPendingCheckout(null);
        }
      } catch {
        // Ignore transient poll failure
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, [open, pendingCheckout]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedRestaurant) {
      setSubmitError('Veuillez d’abord choisir un restaurant dans la liste.');
      return;
    }
    setSubmitError('');

    if (customerName.trim().length < 2) {
      setSubmitError('Veuillez saisir votre nom complet.');
      return;
    }
    if (customerPhone.replace(/[^\d]/g, '').length < 6) {
      setSubmitError('Veuillez saisir un numéro de téléphone valide.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customerEmail.trim())) {
      setSubmitError('Veuillez saisir une adresse e-mail valide.');
      return;
    }
    if (!acceptedConditions) {
      setSubmitError(
        'Veuillez accepter les conditions de réservation définies par ce restaurant.',
      );
      return;
    }
    const effectivePayPhone = paymentPhone.trim() || customerPhone.trim();
    const requiresDeposit = selectedRestaurant.reservationDepositXof > 0;
    if (
      requiresDeposit &&
      paymentMethod !== 'CARD' &&
      effectivePayPhone.replace(/[^\d]/g, '').length < 6
    ) {
      setSubmitError(
        'Veuillez saisir le numéro Mobile Money pour régler le montant de base requis.',
      );
      return;
    }

    setSubmitting(true);
    try {
      const parsedDate = new Date(reservedAt);
      if (Number.isNaN(parsedDate.getTime())) {
        throw new Error('Date et heure de réservation invalides.');
      }

      if (!requiresDeposit) {
        const res = await fetchWithCsrf('/api/public/reservations', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            restaurantId: selectedRestaurant.id,
            customerName: customerName.trim(),
            customerPhone: customerPhone.trim(),
            customerEmail: customerEmail.trim(),
            partySize,
            reservedAt: parsedDate.toISOString(),
            notes: notes.trim(),
            acceptedConditions,
          }),
        });
        const json = (await res.json().catch(() => ({}))) as {
          error?: string;
          reservation?: ReservationReceipt;
          restaurant?: ReservationReceipt['restaurant'];
        };
        if (!res.ok || !json.reservation || !json.restaurant) {
          throw new Error(
            json.error || 'Impossible de finaliser la réservation.',
          );
        }
        setReceipt({
          ...json.reservation,
          restaurant: json.restaurant,
        });
        return;
      }

      const res = await fetchWithCsrf('/api/public/reservations/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          restaurantId: selectedRestaurant.id,
          customerName: customerName.trim(),
          customerPhone: customerPhone.trim(),
          customerEmail: customerEmail.trim(),
          partySize,
          reservedAt: parsedDate.toISOString(),
          notes: notes.trim(),
          acceptedConditions,
          paymentMethod,
          paymentPhone:
            paymentMethod !== 'CARD' ? effectivePayPhone : undefined,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        requiresPayment?: boolean;
        simulated?: boolean;
        checkoutUrl?: string | null;
        reservationToken?: string;
        reservation?: ReservationReceipt & { depositStatus?: string };
        restaurant?: ReservationReceipt['restaurant'];
      };

      if (!res.ok || !json.reservation || !json.restaurant) {
        throw new Error(
          json.error || 'Impossible d’initialiser le paiement de l’acompte.',
        );
      }

      if (json.requiresPayment === false || json.reservation.depositStatus === 'PAID') {
        setReceipt({
          ...json.reservation,
          restaurant: json.restaurant,
        });
        return;
      }

      if (!json.reservationToken) {
        throw new Error('Jeton de session de paiement manquant.');
      }

      setPendingCheckout({
        reservationId: json.reservation.id,
        reservationToken: json.reservationToken,
        checkoutUrl: json.checkoutUrl || null,
        simulated: Boolean(json.simulated),
        depositRequiredXof: json.reservation.depositRequiredXof,
        paymentMethod,
        restaurantName: json.restaurant.name,
        customerName: json.reservation.customerName,
        reservedAt: json.reservation.reservedAt,
        partySize: json.reservation.partySize,
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Erreur lors de la validation de votre réservation.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const depositXof = selectedRestaurant?.reservationDepositXof ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-[#182333]/65 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="public-reservation-title"
      data-testid="public-reservation-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) handleResetAndClose();
      }}
    >
      <div className="w-full max-w-5xl max-h-[92vh] bg-white rounded-2xl border border-slate-200 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 sm:px-7 py-4 border-b border-slate-200 bg-[#182333] text-white flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#FF8738] text-white flex items-center justify-center shrink-0">
              <CalendarCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="public-reservation-title"
                className="text-base sm:text-lg font-bold tracking-tight truncate"
              >
                Réserver une table dans un établissement partenaire
              </h2>
              <p className="text-xs text-slate-300 truncate">
                Choisissez votre restaurant, remplissez vos coordonnées et réglez l’acompte requis pour confirmer.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleResetAndClose}
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            aria-label="Fermer la fenêtre de réservation"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-7 bg-[#F5F7FA]">
          {receipt ? (
            <div
              className="max-w-2xl mx-auto bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-6"
              data-testid="public-reservation-receipt"
            >
              <div className="flex items-start gap-4">
                <div className="w-12 h-12 rounded-xl bg-[#14B8A6]/15 text-[#14B8A6] flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#14B8A6]">
                    Réservation confirmée
                  </p>
                  <h3 className="text-xl font-extrabold text-[#182333] mt-0.5">
                    Merci {receipt.customerName}, votre table est réservée !
                  </h3>
                  <p className="text-xs text-[#64748B] mt-1 font-mono">
                    Référence : {receipt.id}
                    {receipt.depositPaymentRef
                      ? ` · Reçu : ${receipt.depositPaymentRef}`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 rounded-xl bg-[#F5F7FA] border border-slate-200 text-sm">
                <div>
                  <p className="text-xs font-semibold text-[#64748B]">
                    Établissement
                  </p>
                  <p className="font-bold text-[#182333] mt-0.5">
                    {receipt.restaurant.name}
                  </p>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    {receipt.restaurant.address}
                    {receipt.restaurant.city ? `, ${receipt.restaurant.city}` : ''}
                  </p>
                  {receipt.restaurant.phone && (
                    <p className="text-xs text-[#64748B] mt-0.5 font-mono">
                      {receipt.restaurant.phone}
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-xs font-semibold text-[#64748B]">
                    Détails de la venue
                  </p>
                  <p className="font-bold text-[#182333] mt-0.5 tabular-nums">
                    {formatDateTimeFr(receipt.reservedAt)}
                  </p>
                  <p className="text-xs text-[#182333] mt-0.5 tabular-nums">
                    {receipt.partySize}{' '}
                    {receipt.partySize > 1 ? 'personnes' : 'personne'}
                  </p>
                  <p className="text-xs text-[#64748B] mt-0.5">
                    Contact : {receipt.customerPhone} · {receipt.customerEmail}
                  </p>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-[#14B8A6]/30 bg-[#14B8A6]/5">
                <div>
                  <p className="text-xs font-semibold text-[#182333]">
                    Montant de base réglé
                  </p>
                  <p className="text-xs text-[#64748B]">
                    {receipt.depositPaidXof > 0
                      ? `Validé par ${receipt.depositPaymentMethod} · Conditions acceptées`
                      : 'Réservation confirmée sans acompte · Conditions acceptées'}
                  </p>
                </div>
                <p className="text-lg font-extrabold text-[#14B8A6] tabular-nums">
                  {receipt.depositPaidXof > 0
                    ? formatFcfa(receipt.depositPaidXof)
                    : 'Confirmée'}
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleStartNew}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-[#182333] text-xs font-semibold cursor-pointer"
                >
                  Nouvelle réservation
                </button>
                <button
                  type="button"
                  onClick={handleResetAndClose}
                  className="px-5 py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
                >
                  Fermer
                </button>
              </div>
            </div>
          ) : pendingCheckout ? (
            <div
              className="max-w-xl mx-auto bg-white rounded-2xl border border-slate-200 p-6 sm:p-8 space-y-5"
              data-testid="public-reservation-payment-step"
            >
              <div className="flex items-start gap-3">
                <div className="w-11 h-11 rounded-xl bg-[#FF8738]/15 text-[#FF8738] flex items-center justify-center shrink-0">
                  <ShieldCheck className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#FF8738]">
                    Étape finale · Paiement en ligne sécurisé
                  </p>
                  <h3 className="text-lg font-extrabold text-[#182333] mt-0.5">
                    Finalisez le règlement de votre acompte
                  </h3>
                  <p className="text-xs text-[#64748B] mt-1">
                    Votre table reste pré-enregistrée ({pendingCheckout.restaurantName}) en attente de confirmation serveur.
                  </p>
                </div>
              </div>

              <div className="rounded-xl bg-[#F5F7FA] border border-slate-200 p-4 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[#64748B]">Référence dossier</span>
                  <span className="font-mono font-bold text-[#182333]">
                    {pendingCheckout.reservationId}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#64748B]">Client · Couverts</span>
                  <span className="font-semibold text-[#182333] tabular-nums">
                    {pendingCheckout.customerName} · {pendingCheckout.partySize} pers.
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#64748B]">Date & heure</span>
                  <span className="font-semibold text-[#182333] tabular-nums">
                    {formatDateTimeFr(pendingCheckout.reservedAt)}
                  </span>
                </div>
                <div className="flex justify-between gap-2 pt-2 border-t border-slate-200">
                  <span className="font-bold text-[#182333]">
                    Acompte à régler ({pendingCheckout.paymentMethod})
                  </span>
                  <span className="text-base font-extrabold text-[#FF8738] tabular-nums">
                    {formatFcfa(pendingCheckout.depositRequiredXof)}
                  </span>
                </div>
              </div>

              {(() => {
                const safeCheckoutUrl = sanitizeExternalHref(pendingCheckout.checkoutUrl);
                return safeCheckoutUrl ? (
                <div className="space-y-3">
                  <a
                    href={safeCheckoutUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#182333] hover:bg-[#1f2e42] text-white text-xs sm:text-sm font-bold transition-colors"
                  >
                    <ExternalLink className="w-4 h-4" />
                    <span>Ouvrir la page de paiement sécurisée</span>
                  </a>
                  <p className="text-[11px] text-[#64748B] text-center">
                    Une fois le paiement validé, cliquez ci-dessous ou patientez quelques secondes : la confirmation est automatique.
                  </p>
                </div>
                ) : (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-800">
                  Mode Sandbox actif : aucune passerelle externe configurée. Cliquez sur « Confirmer l’acompte (Sandbox) » pour valider le règlement de test côté serveur.
                </div>
                );
              })()}

              {submitError && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700"
                >
                  {submitError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => {
                    setPendingCheckout(null);
                    setSubmitError('');
                  }}
                  className="px-4 py-2.5 rounded-lg border border-slate-300 text-xs font-semibold text-[#64748B] hover:text-[#182333] cursor-pointer"
                >
                  Modifier ma demande
                </button>
                <button
                  type="button"
                  disabled={confirmingPayment}
                  onClick={() => void handleConfirmPendingDeposit(false)}
                  data-testid="confirm-public-reservation-deposit-btn"
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] disabled:opacity-50 text-white text-xs sm:text-sm font-bold cursor-pointer"
                >
                  <RefreshCw
                    className={`w-4 h-4 ${confirmingPayment ? 'animate-spin' : ''}`}
                  />
                  <span>
                    {confirmingPayment
                      ? 'Vérification serveur...'
                      : pendingCheckout.simulated
                        ? 'Confirmer l’acompte (Sandbox)'
                        : 'Vérifier et confirmer le paiement'}
                  </span>
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* Left Column: Restaurant Picker */}
              <div className="lg:col-span-5 flex flex-col gap-3">
                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-[#182333] flex items-center gap-2">
                      <Store className="w-4 h-4 text-[#FF8738]" />
                      <span>1. Choisissez votre restaurant</span>
                    </h3>
                    <span className="text-xs text-[#64748B] tabular-nums">
                      {filteredRestaurants.length} disponible
                      {filteredRestaurants.length > 1 ? 's' : ''}
                    </span>
                  </div>

                  <div className="relative">
                    <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Rechercher par nom, quartier ou ville..."
                      className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-xs text-[#182333] placeholder:text-slate-400 focus:outline-none focus:border-[#FF8738]"
                    />
                  </div>
                </div>

                {loadingList ? (
                  <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-[#64748B]">
                    Chargement des restaurants...
                  </div>
                ) : listError ? (
                  <div className="bg-white rounded-xl border border-red-200 p-4 text-xs text-red-700 space-y-2">
                    <p>{listError}</p>
                    <button
                      type="button"
                      onClick={() => void loadRestaurants()}
                      className="font-semibold underline cursor-pointer"
                    >
                      Réessayer
                    </button>
                  </div>
                ) : filteredRestaurants.length === 0 ? (
                  <div className="bg-white rounded-xl border border-slate-200 p-6 text-center text-xs text-[#64748B]">
                    Aucun restaurant ne correspond à votre recherche.
                  </div>
                ) : (
                  <div className="space-y-2.5 max-h-[52vh] overflow-y-auto pr-1">
                    {filteredRestaurants.map((r) => {
                      const active = r.id === selectedId;
                      return (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => handleSelectRestaurant(r.id)}
                          data-testid={`reservation-restaurant-${r.slug}`}
                          className={`w-full text-left rounded-xl border p-4 transition-all cursor-pointer ${
                            active
                              ? 'bg-white border-[#FF8738] ring-2 ring-[#FF8738]/20'
                              : 'bg-white border-slate-200 hover:border-slate-300'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-[#182333] truncate">
                                {r.name}
                              </p>
                              <p className="text-xs text-[#64748B] mt-0.5 flex items-center gap-1">
                                <MapPin className="w-3.5 h-3.5 shrink-0 text-[#FF8738]" />
                                <span className="truncate">
                                  {r.city}
                                  {r.address ? ` · ${r.address}` : ''}
                                </span>
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="block text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                                Montant requis
                              </span>
                              <span className="text-sm font-extrabold text-[#182333] tabular-nums">
                                {r.reservationDepositXof > 0
                                  ? formatFcfa(r.reservationDepositXof)
                                  : 'Gratuit'}
                              </span>
                            </div>
                          </div>

                          <div className="mt-2.5 pt-2.5 border-t border-slate-100 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#64748B]">
                            <span className="inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {r.openingHours}
                            </span>
                            {r.tablesCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="tabular-nums">
                                  {r.tablesCount} tables
                                </span>
                              </>
                            )}
                            {r.reviewsCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 text-[#182333] font-semibold tabular-nums">
                                  <Star className="w-3 h-3 text-[#FF8738] fill-[#FF8738]" />
                                  {r.avgRating.toFixed(1)} ({r.reviewsCount})
                                </span>
                              </>
                            )}
                          </div>

                          {r.reservationConditions && (
                            <p className="mt-2 text-[11px] text-[#64748B] line-clamp-2">
                              {r.reservationConditions}
                            </p>
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right Column: Customer Contact Form + Conditions + Base Deposit Payment */}
              <form
                onSubmit={handleSubmit}
                className="lg:col-span-7 bg-white rounded-xl border border-slate-200 p-5 sm:p-6 space-y-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <h3 className="text-sm font-bold text-[#182333]">
                      2. Vos coordonnées & confirmation
                    </h3>
                    <p className="text-xs text-[#64748B] mt-0.5">
                      {selectedRestaurant
                        ? `Pour : ${selectedRestaurant.name} (${selectedRestaurant.city})`
                        : 'Sélectionnez un restaurant à gauche'}
                    </p>
                  </div>
                  {selectedRestaurant && (
                    <div className="text-right">
                      <p className="text-[11px] text-[#64748B]">
                        Acompte de base requis
                      </p>
                      <p className="text-base font-extrabold text-[#FF8738] tabular-nums">
                        {depositXof > 0 ? formatFcfa(depositXof) : 'Aucun acompte'}
                      </p>
                    </div>
                  )}
                </div>

                {/* Contact fields */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#182333] mb-1">
                      Nom complet *
                    </label>
                    <input
                      type="text"
                      required
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="Ex: Kouadio Jean-Luc"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-[#182333] focus:outline-none focus:border-[#FF8738]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#182333] mb-1">
                      Téléphone *
                    </label>
                    <input
                      type="tel"
                      required
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="+225 07 00 00 00 00"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-[#182333] focus:outline-none focus:border-[#FF8738]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#182333] mb-1">
                      Adresse e-mail *
                    </label>
                    <input
                      type="email"
                      required
                      value={customerEmail}
                      onChange={(e) => setCustomerEmail(e.target.value)}
                      placeholder="vous@exemple.ci"
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-[#182333] focus:outline-none focus:border-[#FF8738]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#182333] mb-1">
                      Date & heure souhaitées *
                    </label>
                    <input
                      type="datetime-local"
                      required
                      value={reservedAt}
                      onChange={(e) => setReservedAt(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-[#182333] focus:outline-none focus:border-[#FF8738]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#182333] mb-1">
                      Nombre de personnes *
                    </label>
                    <div className="relative">
                      <Users className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="number"
                        inputMode="numeric"
                        step={1}
                        min={1}
                        max={50}
                        required
                        value={partySize}
                        onKeyDown={(e) => preventDecimalKeyDown(e)}
                        onChange={(e) =>
                          setPartySize(parseIntInput(e.target.value, 1, 1, 50))
                        }
                        className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-sm text-[#182333] tabular-nums focus:outline-none focus:border-[#FF8738]"
                      />
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-semibold text-[#182333] mb-1">
                      Demandes particulières (optionnel)
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Terrasse, anniversaire, chaise haute, allergies..."
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 text-sm text-[#182333] focus:outline-none focus:border-[#FF8738]"
                    />
                  </div>
                </div>

                {/* Restaurant conditions & required amount box */}
                {selectedRestaurant && (
                  <div className="rounded-xl border border-slate-200 bg-[#F5F7FA] p-4 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <ShieldCheck className="w-4 h-4 text-[#14B8A6] shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="text-xs font-bold text-[#182333]">
                          Conditions définies par {selectedRestaurant.name}
                        </p>
                        <p className="text-xs text-[#64748B] leading-relaxed">
                          {selectedRestaurant.reservationConditions ||
                            'Acompte déduit de votre addition finale. Merci de prévenir en cas d’empêchement.'}
                        </p>
                      </div>
                    </div>

                    <label className="flex items-start gap-2.5 text-xs text-[#182333] cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={acceptedConditions}
                        onChange={(e) => setAcceptedConditions(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        J’accepte les conditions de réservation de{' '}
                        <strong>{selectedRestaurant.name}</strong>
                        {depositXof > 0
                          ? ` ainsi que le règlement du montant de base de ${formatFcfa(depositXof)}.`
                          : '.'}
                      </span>
                    </label>
                  </div>
                )}

                {/* Base Deposit Payment section */}
                {selectedRestaurant && depositXof > 0 && (
                  <div className="space-y-3 pt-1">
                    <div className="flex items-center justify-between">
                      <p className="text-xs font-bold text-[#182333]">
                        3. Règlement du montant de base ({formatFcfa(depositXof)})
                      </p>
                      <span className="text-[11px] text-[#64748B]">
                        Paiement requis pour valider
                      </span>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {(
                        [
                          { id: 'WAVE', label: 'Wave', icon: Smartphone },
                          {
                            id: 'ORANGE_MONEY',
                            label: 'Orange Money',
                            icon: Smartphone,
                          },
                          {
                            id: 'MTN_MOMO',
                            label: 'MTN MoMo',
                            icon: Smartphone,
                          },
                          {
                            id: 'CARD',
                            label: 'Carte',
                            icon: CreditCard,
                          },
                        ] as const
                      ).map((m) => {
                        const Icon = m.icon;
                        const active = paymentMethod === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setPaymentMethod(m.id)}
                            className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-semibold cursor-pointer transition-colors whitespace-nowrap ${
                              active
                                ? 'bg-[#182333] text-white border-[#182333]'
                                : 'bg-white text-[#182333] border-slate-300 hover:bg-slate-50'
                            }`}
                          >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{m.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    {paymentMethod !== 'CARD' && (
                      <div>
                        <label className="block text-[11px] font-semibold text-[#64748B] mb-1">
                          Numéro Mobile Money débité (laissez vide pour utiliser votre téléphone principal)
                        </label>
                        <div className="relative">
                          <Phone className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="tel"
                            value={paymentPhone}
                            onChange={(e) => setPaymentPhone(e.target.value)}
                            placeholder={
                              customerPhone || 'Ex: +225 07 00 00 00 00'
                            }
                            className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 text-xs text-[#182333] focus:outline-none focus:border-[#FF8738]"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {submitError && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-700"
                  >
                    {submitError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={handleResetAndClose}
                    className="px-4 py-2.5 rounded-lg border border-slate-300 text-xs font-semibold text-[#64748B] hover:text-[#182333] cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    disabled={submitting || !selectedRestaurant}
                    data-testid="submit-public-reservation-btn"
                    className="px-6 py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] disabled:opacity-50 text-white text-xs sm:text-sm font-bold cursor-pointer whitespace-nowrap tabular-nums"
                  >
                    {submitting
                      ? 'Validation en cours...'
                      : depositXof > 0
                        ? `Valider et régler ${formatFcfa(depositXof)}`
                        : 'Confirmer la réservation'}
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
