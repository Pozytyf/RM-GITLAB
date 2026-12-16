import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Copy,
  ExternalLink,
  Gift,
  MapPin,
  Plus,
  Store,
  Trash2,
  Truck,
} from 'lucide-react';
import { useToast } from '../../components/Toast';
import { parseIntInput, preventDecimalKeyDown } from '../../utils/format';
import type { DeliveryZone, Restaurant } from '../../types';

interface DeliveryAndClickCollectSettingsSectionProps {
  resto: Restaurant;
  onChangeResto: (next: Restaurant) => void;
}

export function DeliveryAndClickCollectSettingsSection({
  resto,
  onChangeResto,
}: DeliveryAndClickCollectSettingsSectionProps) {
  const { notify } = useToast();
  const [newPickupSlot, setNewPickupSlot] = useState('');

  return (
    <>
      {/* Click & Collect & Delivery Storefront Section */}
      <div className="pt-4 border-t border-[var(--rm-border)] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Store className="w-4 h-4 text-[#FF8738]" />
            <div>
              <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                Vitrine Click & Collect & Livraison en ligne
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                Permet aux clients hors-salle de commander sans QR de table avec paiement en ligne.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const url = `${window.location.origin}/c/${resto.slug}`;
                void navigator.clipboard?.writeText(url);
                notify('Lien vitrine copié.', 'success');
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
            >
              <Copy className="w-3 h-3" />
              <span>Copier le lien</span>
            </button>
            <Link
              to={`/c/${resto.slug}`}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FF8738]/10 text-[#FF8738] text-xs font-semibold"
            >
              <span>Ouvrir /c/{resto.slug}</span>
              <ExternalLink className="w-3 h-3" />
            </Link>
          </div>
        </div>

        <div className="flex flex-wrap gap-4">
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--rm-ink)] cursor-pointer">
            <input
              type="checkbox"
              checked={resto.storefrontEnabled ?? true}
              onChange={(e) =>
                onChangeResto({ ...resto, storefrontEnabled: e.target.checked })
              }
            />
            <span>Vitrine publique Click & Collect active</span>
          </label>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--rm-ink)] cursor-pointer">
            <input
              type="checkbox"
              checked={resto.deliveryEnabled ?? true}
              onChange={(e) =>
                onChangeResto({ ...resto, deliveryEnabled: e.target.checked })
              }
            />
            <span>Livraison activée</span>
          </label>
        </div>

        <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3.5 space-y-3">
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-[#0D9488]" />
            <div>
              <h4 className="text-xs font-bold text-[var(--rm-ink)]">
                Calcul dynamique par distance Google Maps
              </h4>
              <p className="text-[11px] text-[var(--rm-ink-muted)]">
                Formule appliquée entre votre établissement et l’adresse du client :
                Frais de base + (Distance km × Tarif/km), arrondi à 50 FCFA.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="flex items-center gap-1 text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                <MapPin className="w-3 h-3 text-[#FF8738]" />
                <span>Latitude restaurant (GPS)</span>
              </label>
              <input
                type="number"
                step="0.000001"
                placeholder="Ex: 5.2917"
                data-testid="settings-latitude-input"
                value={resto.latitude ?? ''}
                onChange={(e) =>
                  onChangeResto({
                    ...resto,
                    latitude:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                className="w-full px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="flex items-center gap-1 text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                <MapPin className="w-3 h-3 text-[#FF8738]" />
                <span>Longitude restaurant (GPS)</span>
              </label>
              <input
                type="number"
                step="0.000001"
                placeholder="Ex: -3.9969"
                data-testid="settings-longitude-input"
                value={resto.longitude ?? ''}
                onChange={(e) =>
                  onChangeResto({
                    ...resto,
                    longitude:
                      e.target.value === '' ? null : Number(e.target.value),
                  })
                }
                className="w-full px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                Frais de base (FCFA)
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                data-testid="settings-delivery-base-fee-input"
                value={resto.deliveryBaseFeeXof ?? 1000}
                onKeyDown={(e) => preventDecimalKeyDown(e)}
                onChange={(e) =>
                  onChangeResto({
                    ...resto,
                    deliveryBaseFeeXof: parseIntInput(e.target.value, 0, 0),
                  })
                }
                className="w-full px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                Tarif par km (FCFA)
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                step={1}
                data-testid="settings-delivery-per-km-input"
                value={resto.deliveryPerKmXof ?? 300}
                onKeyDown={(e) => preventDecimalKeyDown(e)}
                onChange={(e) =>
                  onChangeResto({
                    ...resto,
                    deliveryPerKmXof: parseIntInput(e.target.value, 0, 0),
                  })
                }
                className="w-full px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
                Distance max (km)
              </label>
              <input
                type="number"
                min={1}
                max={200}
                step={0.5}
                data-testid="settings-delivery-max-km-input"
                value={resto.deliveryMaxKm ?? 25}
                onChange={(e) =>
                  onChangeResto({
                    ...resto,
                    deliveryMaxKm: Math.max(1, Number(e.target.value) || 1),
                  })
                }
                className="w-full px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
              />
            </div>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--rm-ink)]">
              Zones & tarifs de livraison (repli)
            </span>
            <button
              type="button"
              onClick={() => {
                const nextZone: DeliveryZone = {
                  id: `zone_${Date.now()}`,
                  name: 'Nouvelle zone',
                  feeXof: 1500,
                  minOrderXof: 5000,
                };
                onChangeResto({
                  ...resto,
                  deliveryZones: [...(resto.deliveryZones || []), nextZone],
                });
              }}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>Ajouter une zone</span>
            </button>
          </div>
          {(resto.deliveryZones || []).map((z, idx) => (
            <div key={z.id} className="grid grid-cols-12 gap-2 items-center">
              <input
                type="text"
                value={z.name}
                onChange={(e) =>
                  onChangeResto({
                    ...resto,
                    deliveryZones: (resto.deliveryZones || []).map((row, i) =>
                      i === idx ? { ...row, name: e.target.value } : row,
                    ),
                  })
                }
                placeholder="Nom zone"
                className="col-span-5 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
              />
              <input
                type="number"
                inputMode="numeric"
                step={1}
                min={0}
                value={z.feeXof}
                onKeyDown={(e) => preventDecimalKeyDown(e)}
                onChange={(e) =>
                  onChangeResto({
                    ...resto,
                    deliveryZones: (resto.deliveryZones || []).map((row, i) =>
                      i === idx
                        ? { ...row, feeXof: parseIntInput(e.target.value, 0, 0) }
                        : row,
                    ),
                  })
                }
                placeholder="Frais (FCFA)"
                className="col-span-3 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
              />
              <input
                type="number"
                inputMode="numeric"
                step={1}
                min={0}
                value={z.minOrderXof}
                onKeyDown={(e) => preventDecimalKeyDown(e)}
                onChange={(e) =>
                  onChangeResto({
                    ...resto,
                    deliveryZones: (resto.deliveryZones || []).map((row, i) =>
                      i === idx
                        ? {
                            ...row,
                            minOrderXof: parseIntInput(e.target.value, 0, 0),
                          }
                        : row,
                    ),
                  })
                }
                placeholder="Min (FCFA)"
                className="col-span-3 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
              />
              <button
                type="button"
                onClick={() =>
                  onChangeResto({
                    ...resto,
                    deliveryZones: (resto.deliveryZones || []).filter(
                      (_, i) => i !== idx,
                    ),
                  })
                }
                className="col-span-1 p-1.5 text-[#E05252] cursor-pointer"
                aria-label="Supprimer zone"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <span className="block text-xs font-semibold text-[var(--rm-ink)]">
            Créneaux de retrait Click & Collect
          </span>
          <div className="flex flex-wrap gap-1.5">
            {(resto.pickupSlots || []).map((slot, idx) => (
              <span
                key={`${slot}-${idx}`}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] text-xs text-[var(--rm-ink)]"
              >
                <span>{slot}</span>
                <button
                  type="button"
                  onClick={() =>
                    onChangeResto({
                      ...resto,
                      pickupSlots: (resto.pickupSlots || []).filter(
                        (_, i) => i !== idx,
                      ),
                    })
                  }
                  className="text-[#E05252] cursor-pointer"
                  aria-label="Retirer créneau"
                >
                  ×
                </button>
              </span>
            ))}
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              placeholder="Ex: 19:30 - 20:00"
              value={newPickupSlot}
              onChange={(e) => setNewPickupSlot(e.target.value)}
              className="flex-1 px-3 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
            />
            <button
              type="button"
              onClick={() => {
                const trimmed = newPickupSlot.trim();
                if (!trimmed) return;
                onChangeResto({
                  ...resto,
                  pickupSlots: [...(resto.pickupSlots || []), trimmed],
                });
                setNewPickupSlot('');
              }}
              className="px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
            >
              Ajouter créneau
            </button>
          </div>
        </div>
      </div>

      {/* Loyalty Program Section */}
      <div className="pt-4 border-t border-[var(--rm-border)] space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gift className="w-4 h-4 text-[#14B8A6]" />
            <div>
              <h3 className="text-sm font-bold text-[var(--rm-ink)]">
                Programme de fidélité clients
              </h3>
              <p className="text-xs text-[var(--rm-ink-muted)]">
                Cumul automatique sur le numéro de téléphone et conversion en remise.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--rm-ink)] cursor-pointer">
            <input
              type="checkbox"
              checked={resto.loyaltyEnabled ?? true}
              onChange={(e) =>
                onChangeResto({ ...resto, loyaltyEnabled: e.target.checked })
              }
            />
            <span>Actif</span>
          </label>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
              Points gagnés par tranche de 1 000 FCFA
            </label>
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={0}
              max={200}
              value={resto.loyaltyPointsPer1000Xof ?? 10}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                onChangeResto({
                  ...resto,
                  loyaltyPointsPer1000Xof: parseIntInput(
                    e.target.value,
                    0,
                    0,
                    200,
                  ),
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[var(--rm-ink)] mb-1">
              Valeur d’un point à l’échange (FCFA)
            </label>
            <input
              type="number"
              inputMode="numeric"
              step={1}
              min={1}
              max={1000}
              value={resto.loyaltyXofPerPoint ?? 25}
              onKeyDown={(e) => preventDecimalKeyDown(e)}
              onChange={(e) =>
                onChangeResto({
                  ...resto,
                  loyaltyXofPerPoint: parseIntInput(e.target.value, 1, 1, 1000),
                })
              }
              className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
            />
          </div>
        </div>
      </div>
    </>
  );
}
