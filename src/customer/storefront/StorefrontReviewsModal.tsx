import { Link } from 'react-router-dom';
import { Star, X } from 'lucide-react';
import { ServiceRatingForm, type ServiceRatingPayload } from '../ServiceRatingForm';
import type {
  StorefrontRatingSummary,
  StorefrontReviewItem,
} from './storefrontTypes';

interface StorefrontReviewsModalProps {
  restaurantName: string;
  restaurantSlug: string;
  ratingSummary?: StorefrontRatingSummary;
  recentReviews?: StorefrontReviewItem[];
  waiters: string[];
  showReviewsModal: boolean;
  showServiceRating: boolean;
  submittingRating: boolean;
  onCloseReviewsModal: () => void;
  onSwitchToRateService: () => void;
  onCloseServiceRating: () => void;
  onSubmitServiceRating: (payload: ServiceRatingPayload) => Promise<void>;
}

export function StorefrontReviewsModal({
  restaurantName,
  restaurantSlug,
  ratingSummary,
  recentReviews,
  waiters,
  showReviewsModal,
  showServiceRating,
  submittingRating,
  onCloseReviewsModal,
  onSwitchToRateService,
  onCloseServiceRating,
  onSubmitServiceRating,
}: StorefrontReviewsModalProps) {
  return (
    <>
      {showReviewsModal && (
        <div
          className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={onCloseReviewsModal}
        >
          <div
            className="bg-[var(--rm-surface)] border border-[var(--rm-border)] rounded-t-3xl sm:rounded-2xl max-w-lg w-full p-6 space-y-4 max-h-[85vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-[var(--rm-ink)] flex items-center gap-2">
                  <Star className="w-4 h-4 text-[#FF8738] fill-[#FF8738]" />
                  <span>Avis clients · {restaurantName}</span>
                </h3>
                {ratingSummary && ratingSummary.total > 0 && (
                  <p className="text-xs text-[var(--rm-ink-muted)] mt-0.5 tabular-nums">
                    Global {ratingSummary.avgRating.toFixed(1)}/5 · Service{' '}
                    {ratingSummary.avgServiceRating.toFixed(1)}/5 (
                    {ratingSummary.total} avis)
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onCloseReviewsModal}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onSwitchToRateService}
                className="px-3.5 py-2 rounded-xl bg-[#FF8738] text-white text-xs font-bold cursor-pointer"
              >
                Noter le service
              </button>
              <Link
                to={`/avis/${encodeURIComponent(restaurantSlug)}`}
                className="px-3.5 py-2 rounded-xl border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738]"
              >
                Page d’avis complète
              </Link>
            </div>

            <div className="divide-y divide-[var(--rm-border-subtle)] border-t border-[var(--rm-border)]">
              {!recentReviews || recentReviews.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--rm-ink-muted)]">
                  Aucun avis publié pour le moment.
                </p>
              ) : (
                recentReviews.map((rev) => (
                  <div key={rev.id} className="py-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--rm-ink)]">
                        {rev.customerName || 'Client'}
                        {rev.waiterName ? ` · Serveur : ${rev.waiterName}` : ''}
                      </span>
                      <span className="font-extrabold text-[#FF8738] tabular-nums">
                        ★ {rev.rating}/5
                      </span>
                    </div>
                    {rev.comment && (
                      <p className="text-[var(--rm-ink)] leading-relaxed">
                        {rev.comment}
                      </p>
                    )}
                    {rev.reply && (
                      <p className="p-2 rounded-lg bg-[var(--rm-surface-muted)] text-[11px] text-[var(--rm-ink-muted)]">
                        <strong className="text-[#14B8A6]">Réponse : </strong>
                        {rev.reply}
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {showServiceRating && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[var(--rm-ink)] flex items-center gap-2">
                  <Star className="w-4 h-4 text-[#FF8738] fill-[#FF8738]" />
                  <span>Noter notre service</span>
                </h3>
                <p className="text-xs text-[var(--rm-ink-muted)]">
                  {restaurantName}
                </p>
              </div>
              <button
                type="button"
                onClick={onCloseServiceRating}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <ServiceRatingForm
              waiters={waiters}
              askCustomerName
              submitting={submittingRating}
              submitLabel="Envoyer mon évaluation"
              testIdPrefix="storefront-service"
              onSubmit={onSubmitServiceRating}
            />
          </div>
        </div>
      )}
    </>
  );
}
