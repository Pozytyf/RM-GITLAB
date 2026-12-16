import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Copy, ExternalLink, RefreshCw, Star, X } from 'lucide-react';
import { RestaurantLayout } from '../RestaurantLayout';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { ServiceRatingForm, type ServiceRatingPayload } from '../../customer/ServiceRatingForm';
import { ReviewsSection } from './ReviewsSection';
import type { CustomerReview, ReviewSummary } from '../../types';

export function ReviewsPage({ embedded = false }: { embedded?: boolean }) {
  const { notify } = useToast();
  const [reviews, setReviews] = useState<CustomerReview[]>([]);
  const [summary, setSummary] = useState<ReviewSummary | null>(null);
  const [restaurantSlug, setRestaurantSlug] = useState('');
  const [waiters, setWaiters] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showKioskModal, setShowKioskModal] = useState(false);
  const [kioskTableLabel, setKioskTableLabel] = useState('Borne accueil');
  const [submittingKiosk, setSubmittingKiosk] = useState(false);

  const load = useCallback(() => {
    setLoadError(null);
    apiFetch<{
      restaurantSlug?: string;
      waiters?: string[];
      reviews: CustomerReview[];
      summary: ReviewSummary;
    }>('/api/restaurant/reviews')
      .then((res) => {
        setReviews(res.reviews);
        setSummary(res.summary);
        setRestaurantSlug(res.restaurantSlug || '');
        setWaiters(res.waiters || []);
      })
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement des avis clients.',
        );
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const publicUrl =
    restaurantSlug && typeof window !== 'undefined'
      ? `${window.location.origin}/avis/${restaurantSlug}`
      : '';

  const handleCopyPublicLink = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      notify('Lien public des avis copié dans le presse-papiers.', 'success');
    } catch {
      notify('Impossible de copier automatiquement le lien.', 'error');
    }
  };

  const handleSubmitKioskRating = async (payload: ServiceRatingPayload) => {
    if (!restaurantSlug || submittingKiosk) return;
    setSubmittingKiosk(true);
    try {
      await apiFetch(`/api/public/reviews/${encodeURIComponent(restaurantSlug)}`, {
        method: 'POST',
        body: JSON.stringify({
          ...payload,
          tableLabel: kioskTableLabel.trim() || 'Borne sur place',
        }),
      });
      setShowKioskModal(false);
      notify('Évaluation sur place enregistrée.', 'success');
      load();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Erreur lors de l’enregistrement.',
        'error',
      );
    } finally {
      setSubmittingKiosk(false);
    }
  };

  const toolbarActions = (
    <div className="flex items-center gap-2">
      {restaurantSlug && (
        <button
          type="button"
          data-testid="open-kiosk-rating-btn"
          onClick={() => setShowKioskModal(true)}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
        >
          <Star className="w-3.5 h-3.5 fill-white" />
          <span>Saisir un avis sur place</span>
        </button>
      )}
      <button
        type="button"
        onClick={load}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        <span>Actualiser</span>
      </button>
    </div>
  );

  const content = (
    <>
      {embedded && (
        <div className="flex flex-wrap items-center justify-end gap-2 mb-4">
          {toolbarActions}
        </div>
      )}
      {loading ? (
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-8 text-center text-xs text-[var(--rm-ink-muted)]">
          Chargement des évaluations…
        </div>
      ) : (
        <div className="space-y-6">
          {loadError && <LoadErrorBanner message={loadError} onRetry={load} />}
          {restaurantSlug && (
            <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <p className="text-xs font-bold text-[var(--rm-ink)]">
                  Lien public & Borne de notation du service
                </p>
                <p className="text-xs text-[var(--rm-ink-muted)] truncate font-mono">
                  {publicUrl || `/avis/${restaurantSlug}`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleCopyPublicLink()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copier le lien</span>
                </button>
                <Link
                  to={`/avis/${encodeURIComponent(restaurantSlug)}`}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Ouvrir la page avis</span>
                </Link>
              </div>
            </div>
          )}

          <ReviewsSection
            reviews={reviews}
            summary={summary}
            waiters={waiters}
            onReplySuccess={load}
          />
        </div>
      )}

      {showKioskModal && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[var(--rm-ink)] flex items-center gap-2">
                  <Star className="w-4 h-4 text-[#FF8738] fill-[#FF8738]" />
                  <span>Mode borne · Notation sur place</span>
                </h3>
                <p className="text-xs text-[var(--rm-ink-muted)]">
                  Présentez cet écran au client pour recueillir son avis à chaud.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowKioskModal(false)}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                Table ou point de passage
              </label>
              <input
                type="text"
                maxLength={40}
                value={kioskTableLabel}
                onChange={(e) => setKioskTableLabel(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs text-[var(--rm-ink)]"
              />
            </div>
            <ServiceRatingForm
              waiters={waiters}
              askCustomerName
              submitting={submittingKiosk}
              submitLabel="Enregistrer l’avis client"
              testIdPrefix="kiosk-service"
              onSubmit={handleSubmitKioskRating}
            />
          </div>
        </div>
      )}
    </>
  );

  if (embedded) {
    return content;
  }

  return (
    <RestaurantLayout
      title="Notation du service & Avis clients"
      onRealtimeEvent={(eventType) => {
        if (eventType === 'review:created' || eventType === 'review:updated') {
          load();
        }
      }}
      actions={toolbarActions}
    >
      {content}
    </RestaurantLayout>
  );
}
