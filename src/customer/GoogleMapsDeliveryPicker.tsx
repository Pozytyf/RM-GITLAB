import { useCallback, useEffect, useRef, useState } from 'react';
import {
  APIProvider,
  AdvancedMarker,
  Map as GoogleMap,
  Pin,
  useMapsLibrary,
  type MapCameraChangedEvent,
  type MapMouseEvent,
} from '@vis.gl/react-google-maps';
import {
  CheckCircle2,
  Crosshair,
  ExternalLink,
  Loader2,
  MapPin,
  Search,
} from 'lucide-react';
import { apiFetch } from '../services/api';

const DEFAULT_ABIDJAN_CENTER = { lat: 5.3484, lng: -4.0305 };
const ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

export interface GoogleMapsLocationValue {
  address: string;
  lat: number | null;
  lng: number | null;
  placeId: string;
}

interface GoogleMapsDeliveryPickerProps {
  value: GoogleMapsLocationValue;
  onChange: (next: GoogleMapsLocationValue) => void;
  quotaExceededGlobal?: boolean;
  restaurantCenter?: { lat: number; lng: number } | null;
}

interface PlacePredictionItem {
  id: string;
  primaryText: string;
  secondaryText: string;
  fullText: string;
  suggestion: google.maps.places.AutocompleteSuggestion;
}

function isQuotaErrorText(text: string): boolean {
  return /OverQuotaMapError|QuotaExceeded|OVER_QUERY_LIMIT|RESOURCE_EXHAUSTED|429/i.test(
    text,
  );
}

function emitGlobalQuotaEvent(message: string) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('gmp-quota-exceeded', {
      detail: { message },
    }),
  );
}

function MapsInteractiveSurface({
  value,
  onChange,
  reverseGeocoding,
  onReverseGeocode,
  restaurantCenter,
}: {
  value: GoogleMapsLocationValue;
  onChange: (next: GoogleMapsLocationValue) => void;
  reverseGeocoding: boolean;
  onReverseGeocode: (lat: number, lng: number) => Promise<void>;
  restaurantCenter?: { lat: number; lng: number } | null;
}) {
  const placesLib = useMapsLibrary('places');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [suggestions, setSuggestions] = useState<PlacePredictionItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  const sessionTokenRef =
    useRef<google.maps.places.AutocompleteSessionToken | null>(null);
  const lastFetchedKeyRef = useRef('');

  const activePosition =
    value.lat !== null && value.lng !== null
      ? { lat: value.lat, lng: value.lng }
      : restaurantCenter || DEFAULT_ABIDJAN_CENTER;

  const [cameraCenter, setCameraCenter] = useState<{ lat: number; lng: number }>(
    activePosition,
  );
  const [cameraZoom, setCameraZoom] = useState(
    value.lat !== null && value.lng !== null ? 16 : 13,
  );

  useEffect(() => {
    if (value.lat !== null && value.lng !== null) {
      setCameraCenter({ lat: value.lat, lng: value.lng });
      setCameraZoom((prev) => (prev < 15 ? 16 : prev));
    }
  }, [value.lat, value.lng]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim());
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    if (!placesLib || debouncedQuery.length < 3) {
      setSuggestions([]);
      setSearching(false);
      return;
    }

    if (lastFetchedKeyRef.current === debouncedQuery) {
      return;
    }
    lastFetchedKeyRef.current = debouncedQuery;

    let cancelled = false;
    setSearching(true);
    setSearchError(null);

    if (!sessionTokenRef.current) {
      sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
    }

    placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
      input: debouncedQuery,
      sessionToken: sessionTokenRef.current,
      includedRegionCodes: ['ci'],
      language: 'fr',
      region: 'CI',
      locationBias: {
        center: activePosition,
        radius: 35000,
      },
    })
      .then((res) => {
        if (cancelled) return;
        const nextItems: PlacePredictionItem[] = (res.suggestions || [])
          .filter((s) => Boolean(s.placePrediction))
          .slice(0, 5)
          .map((s, idx) => {
            const pred = s.placePrediction!;
            const primary = pred.mainText?.text || pred.text?.text || '';
            const secondary = pred.secondaryText?.text || '';
            return {
              id: pred.placeId || `${idx}-${primary}`,
              primaryText: primary,
              secondaryText: secondary,
              fullText: pred.text?.text || [primary, secondary].filter(Boolean).join(', '),
              suggestion: s,
            };
          });
        setSuggestions(nextItems);
        setDropdownOpen(nextItems.length > 0);
      })
      .catch((err) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (isQuotaErrorText(msg)) {
          emitGlobalQuotaEvent(
            'Quota Google Places dépassé. Saisissez votre adresse manuellement ci-dessous.',
          );
        }
        setSearchError(
          'Autocomplétion Google Maps momentanément indisponible. Vous pouvez cliquer sur la carte ou saisir l’adresse manuellement.',
        );
        setSuggestions([]);
      })
      .finally(() => {
        if (!cancelled) setSearching(false);
      });

    return () => {
      cancelled = true;
    };
  }, [debouncedQuery, placesLib, activePosition.lat, activePosition.lng]);

  const handleSelectPrediction = async (item: PlacePredictionItem) => {
    setDropdownOpen(false);
    setSuggestions([]);
    setSearchInput(item.fullText);
    const prediction = item.suggestion.placePrediction;
    if (!prediction) return;

    try {
      const place = prediction.toPlace();
      await place.fetchFields({
        fields: ['formattedAddress', 'location', 'displayName', 'id'],
      });
      sessionTokenRef.current = null;

      const loc = place.location;
      const lat = loc ? Number(loc.lat().toFixed(6)) : null;
      const lng = loc ? Number(loc.lng().toFixed(6)) : null;
      const resolvedAddress =
        place.formattedAddress || place.displayName || item.fullText;

      if (lat !== null && lng !== null) {
        setCameraCenter({ lat, lng });
        setCameraZoom(16);
      }

      onChange({
        address: resolvedAddress,
        lat,
        lng,
        placeId: place.id || item.id,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (isQuotaErrorText(msg)) {
        emitGlobalQuotaEvent(
          'Quota Google Places dépassé. Saisissez votre adresse manuellement ci-dessous.',
        );
      }
      onChange({
        ...value,
        address: item.fullText,
      });
    }
  };

  const handleMapClick = useCallback(
    (e: MapMouseEvent) => {
      const latLng = e.detail.latLng;
      if (!latLng) return;
      void onReverseGeocode(latLng.lat, latLng.lng);
    },
    [onReverseGeocode],
  );

  const handleMarkerDragEnd = useCallback(
    (e: google.maps.MapMouseEvent) => {
      const latLng = e.latLng;
      if (!latLng) return;
      void onReverseGeocode(latLng.lat(), latLng.lng());
    },
    [onReverseGeocode],
  );

  const handleCameraChange = useCallback((ev: MapCameraChangedEvent) => {
    setCameraCenter(ev.detail.center);
    setCameraZoom(ev.detail.zoom);
  }, []);

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="w-3.5 h-3.5 text-[var(--rm-ink-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={searchInput}
          onChange={(e) => {
            lastFetchedKeyRef.current = '';
            setSearchInput(e.target.value);
          }}
          onFocus={() => {
            if (suggestions.length > 0) setDropdownOpen(true);
          }}
          data-testid="maps-search-input"
          placeholder="Rechercher un quartier, une rue ou un lieu Google Maps…"
          className="w-full pl-9 pr-9 py-2 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs text-[var(--rm-ink)]"
        />
        {searching && (
          <Loader2 className="w-3.5 h-3.5 text-[#FF8738] animate-spin absolute right-3 top-1/2 -translate-y-1/2" />
        )}

        {dropdownOpen && suggestions.length > 0 && (
          <div className="absolute z-20 left-0 right-0 mt-1 rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] shadow-xl overflow-hidden divide-y divide-[var(--rm-border-subtle)]">
            {suggestions.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => void handleSelectPrediction(item)}
                className="w-full px-3 py-2 text-left hover:bg-[var(--rm-surface-muted)] cursor-pointer transition-colors"
              >
                <p className="text-xs font-semibold text-[var(--rm-ink)] truncate">
                  {item.primaryText}
                </p>
                {item.secondaryText && (
                  <p className="text-[11px] text-[var(--rm-ink-muted)] truncate">
                    {item.secondaryText}
                  </p>
                )}
              </button>
            ))}
          </div>
        )}
      </div>

      {searchError && (
        <p className="text-[11px] text-[#D97706]">{searchError}</p>
      )}

      <div className="relative rounded-xl overflow-hidden border border-[var(--rm-border)] bg-slate-100 dark:bg-slate-900">
        <div className="w-full h-56">
          <GoogleMap
            mapId="DEMO_MAP_ID"
            internalUsageAttributionIds={ATTRIBUTION_IDS}
            center={cameraCenter}
            zoom={cameraZoom}
            onCameraChanged={handleCameraChange}
            onClick={handleMapClick}
            gestureHandling="greedy"
            disableDefaultUI={false}
            streetViewControl={false}
            mapTypeControl={false}
            className="w-full h-full"
          >
            <AdvancedMarker
              position={activePosition}
              draggable
              onDragEnd={handleMarkerDragEnd}
              title="Point de livraison"
            >
              <Pin
                background="#FF8738"
                borderColor="#182333"
                glyphColor="#FFFFFF"
              />
            </AdvancedMarker>
          </GoogleMap>
        </div>

        {reverseGeocoding && (
          <div className="absolute bottom-2 left-2 px-2.5 py-1 rounded-lg bg-[#182333]/90 text-white text-[11px] font-semibold flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin text-[#FF8738]" />
            <span>Localisation de l’adresse…</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function GoogleMapsDeliveryPicker({
  value,
  onChange,
  quotaExceededGlobal = false,
  restaurantCenter = null,
}: GoogleMapsDeliveryPickerProps) {
  const apiKey = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  const [geolocating, setGeolocating] = useState(false);
  const [reverseGeocoding, setReverseGeocoding] = useState(false);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);

  const reverseGeocode = useCallback(
    async (lat: number, lng: number) => {
      const roundedLat = Number(lat.toFixed(6));
      const roundedLng = Number(lng.toFixed(6));
      setReverseGeocoding(true);
      setGeoMessage(null);
      try {
        const res = await fetch(
          `/api/public/maps/reverse-geocode?lat=${encodeURIComponent(
            String(roundedLat),
          )}&lng=${encodeURIComponent(String(roundedLng))}`,
          { credentials: 'include' },
        );
        const payload = (await res.json().catch(() => null)) as {
          address?: string;
          placeId?: string;
          quotaExceeded?: boolean;
          error?: string;
        } | null;

        if (
          res.status === 429 ||
          payload?.quotaExceeded ||
          (payload?.error && isQuotaErrorText(payload.error))
        ) {
          emitGlobalQuotaEvent(
            payload?.error ||
              'Quota Google Maps dépassé. Coordonnées GPS conservées — complétez votre adresse manuellement.',
          );
          onChange({
            address:
              value.address.trim() ||
              `Position GPS (${roundedLat.toFixed(5)}, ${roundedLng.toFixed(5)})`,
            lat: roundedLat,
            lng: roundedLng,
            placeId: '',
          });
          return;
        }

        if (!res.ok) {
          throw new Error(payload?.error || 'Erreur de géolocalisation.');
        }

        onChange({
          address:
            payload?.address?.trim() ||
            value.address.trim() ||
            `Position GPS (${roundedLat.toFixed(5)}, ${roundedLng.toFixed(5)})`,
          lat: roundedLat,
          lng: roundedLng,
          placeId: payload?.placeId || '',
        });
      } catch {
        onChange({
          address:
            value.address.trim() ||
            `Position GPS (${roundedLat.toFixed(5)}, ${roundedLng.toFixed(5)})`,
          lat: roundedLat,
          lng: roundedLng,
          placeId: '',
        });
      } finally {
        setReverseGeocoding(false);
      }
    },
    [onChange, value.address],
  );

  const handleUseCurrentLocation = () => {
    setGeoMessage(null);
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoMessage(
        'La géolocalisation navigateur n’est pas disponible sur cet appareil.',
      );
      return;
    }

    setGeolocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGeolocating(false);
        void reverseGeocode(pos.coords.latitude, pos.coords.longitude);
      },
      () => {
        setGeolocating(false);
        setGeoMessage(
          'Autorisation GPS refusée ou indisponible. Vous pouvez cliquer sur la carte ou saisir l’adresse manuellement.',
        );
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 },
    );
  };

  const hasCoordinates =
    value.lat !== null &&
    value.lng !== null &&
    Number.isFinite(value.lat) &&
    Number.isFinite(value.lng);

  const googleMapsLink = hasCoordinates
    ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        `${value.lat},${value.lng}`,
      )}`
    : null;

  return (
    <div
      data-testid="google-maps-delivery-picker"
      className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] p-3 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <MapPin className="w-3.5 h-3.5 text-[#FF8738] shrink-0" />
          <span className="text-xs font-bold text-[var(--rm-ink)]">
            Localisation de livraison Google Maps
          </span>
        </div>
        <button
          type="button"
          disabled={geolocating || reverseGeocoding}
          onClick={handleUseCurrentLocation}
          data-testid="maps-geolocate-btn"
          className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] hover:border-[#FF8738] text-[11px] font-semibold text-[var(--rm-ink)] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
        >
          {geolocating ? (
            <Loader2 className="w-3 h-3 animate-spin text-[#FF8738]" />
          ) : (
            <Crosshair className="w-3 h-3 text-[#14B8A6]" />
          )}
          <span>Ma position GPS</span>
        </button>
      </div>

      {apiKey && !quotaExceededGlobal ? (
        <APIProvider
          apiKey={apiKey}
          libraries={['places', 'marker']}
          language="fr"
          region="CI"
        >
          <MapsInteractiveSurface
            value={value}
            onChange={onChange}
            reverseGeocoding={reverseGeocoding}
            onReverseGeocode={reverseGeocode}
            restaurantCenter={restaurantCenter}
          />
        </APIProvider>
      ) : (
        <div className="rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface)] p-2.5 text-[11px] text-[var(--rm-ink-muted)] space-y-1">
          <p>
            {quotaExceededGlobal
              ? 'La carte interactive Google Maps est momentanément en repli suite au quota. Utilisez votre GPS ou saisissez l’adresse complète ci-dessous.'
              : 'Saisissez votre adresse de livraison ou utilisez votre position GPS ci-dessus.'}
          </p>
        </div>
      )}

      {geoMessage && (
        <p className="text-[11px] text-[#D97706]">{geoMessage}</p>
      )}

      <div className="space-y-1">
        <label className="text-[11px] font-semibold text-[var(--rm-ink-muted)]">
          Adresse précise / point de repère pour le livreur *
        </label>
        <input
          type="text"
          required
          data-testid="delivery-address-input"
          placeholder="Ex. Cocody Angré 8e tranche, immeuble face pharmacie *"
          value={value.address}
          onChange={(e) =>
            onChange({
              ...value,
              address: e.target.value,
            })
          }
          className="w-full px-3 py-2.5 rounded-xl border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-xs text-[var(--rm-ink)]"
        />
      </div>

      {hasCoordinates && (
        <div
          data-testid="delivery-coords-display"
          className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[var(--rm-ink-muted)]"
        >
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums text-[#14B8A6] font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              GPS : {value.lat!.toFixed(5)}, {value.lng!.toFixed(5)}
            </span>
          </span>
          {googleMapsLink && (
            <a
              href={googleMapsLink}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-[#FF8738] hover:underline"
            >
              <span>Vérifier sur Google Maps</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}
