import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { useTranslation } from 'react-i18next';
import { Link, Navigate } from 'react-router-dom';
import {
  Copy,
  ExternalLink,
  FlipVertical2,
  LayoutGrid,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../../app/providers/AuthProvider';
import { RestaurantLogoAvatar } from '../../components/RestaurantLogoAvatar';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { triggerScopedPrint } from '../../utils/printMode';
import type { DiningTable } from '../../types';

function QrCodeImage({
  token,
  alt,
  sizeClass = 'w-40 h-40',
}: {
  token: string;
  alt: string;
  sizeClass?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setSrc(null);
    setFailed(false);
    const targetUrl = `${window.location.origin}/q/${encodeURIComponent(token)}`;
    QRCode.toDataURL(targetUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 360,
      color: { dark: '#182333', light: '#FFFFFF' },
    })
      .then((dataUrl) => {
        if (active) setSrc(dataUrl);
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [token]);

  if (failed) {
    return (
      <div
        role="alert"
        className={`${sizeClass} flex items-center justify-center rounded-lg bg-rose-50 text-rose-700 text-xs p-3`}
      >
        Impossible de générer ce QR code. Copiez le lien du menu pour le partager.
      </div>
    );
  }

  if (!src) {
    return (
      <div
        role="status"
        className={`${sizeClass} flex items-center justify-center rounded-lg bg-slate-50 text-slate-500 text-xs`}
      >
        Génération du QR code…
      </div>
    );
  }

  return <img src={src} alt={alt} className={`${sizeClass} object-contain`} />;
}

function ChevaletFaceContent({
  table,
  restaurantName,
  restaurantLogoUrl,
  compact = false,
}: {
  table: DiningTable;
  restaurantName: string;
  restaurantLogoUrl?: string | null;
  compact?: boolean;
}) {
  return (
    <div
      className={`w-full h-full flex flex-col items-center justify-between text-center bg-white text-[#182333] ${
        compact ? 'px-5 py-3.5' : 'px-6 py-7'
      }`}
    >
      <div className="flex flex-col items-center gap-1.5 w-full">
        <div className="flex items-center justify-center gap-2 max-w-full">
          <RestaurantLogoAvatar
            logoUrl={restaurantLogoUrl}
            name={restaurantName}
            sizeClass={compact ? 'w-8 h-8' : 'w-11 h-11'}
            roundedClass="rounded-xl"
            textClass={compact ? 'text-[10px]' : 'text-xs'}
          />
          <div className="text-left min-w-0">
            <p
              className={`${
                compact ? 'text-xs' : 'text-sm'
              } font-extrabold text-[#182333] truncate max-w-[190px]`}
            >
              {restaurantName}
            </p>
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[#FF8738] truncate">
              {table.zone}
            </p>
          </div>
        </div>
        <h3
          className={`${
            compact ? 'text-base mt-0.5' : 'text-2xl mt-2'
          } font-extrabold tracking-tight text-[#182333]`}
        >
          {table.label}
        </h3>
      </div>

      {table.qrToken && (
        <div
          className={`${
            compact ? 'p-1.5 my-1' : 'p-3 my-3'
          } rounded-2xl border-2 border-[#182333]/15 bg-white shadow-xs`}
        >
          <QrCodeImage
            token={table.qrToken}
            alt={`QR Code ${table.label}`}
            sizeClass={compact ? 'w-28 h-28' : 'w-44 h-44'}
          />
        </div>
      )}

      <div className="space-y-1 w-full">
        <p
          className={`${
            compact ? 'text-[10px]' : 'text-xs'
          } font-bold text-[#182333]`}
        >
          Scannez pour consulter la carte & commander
        </p>
        {table.qrToken && (
          <p className="text-[9px] font-mono text-[#64748B] truncate px-2">
            /q/{table.qrToken}
          </p>
        )}
      </div>
    </div>
  );
}

function ChevaletA6Sheet({
  table,
  restaurantName,
  restaurantLogoUrl,
  foldable,
  isPrintSheet = false,
}: {
  table: DiningTable;
  restaurantName: string;
  restaurantLogoUrl?: string | null;
  foldable: boolean;
  isPrintSheet?: boolean;
}) {
  if (foldable) {
    return (
      <div
        className={`${
          isPrintSheet
            ? 'qr-chevalet-a6-sheet'
            : 'aspect-[105/148] w-full max-w-[300px] mx-auto rounded-2xl border border-slate-200 shadow-sm'
        } bg-white text-[#182333] overflow-hidden flex flex-col`}
      >
        <div className="flex-1 min-h-0 rotate-180">
          <ChevaletFaceContent
            table={table}
            restaurantName={restaurantName}
            restaurantLogoUrl={restaurantLogoUrl}
            compact
          />
        </div>
        <div className="border-t border-dashed border-slate-300 text-[8px] font-mono uppercase tracking-widest text-slate-400 text-center py-0.5 bg-slate-50 shrink-0">
          Pliage chevalet A6 (74 mm)
        </div>
        <div className="flex-1 min-h-0">
          <ChevaletFaceContent
            table={table}
            restaurantName={restaurantName}
            restaurantLogoUrl={restaurantLogoUrl}
            compact
          />
        </div>
      </div>
    );
  }

  return (
    <div
      className={`${
        isPrintSheet
          ? 'qr-chevalet-a6-sheet'
          : 'aspect-[105/148] w-full max-w-[300px] mx-auto rounded-2xl border border-slate-200 shadow-sm'
      } bg-white text-[#182333] overflow-hidden flex flex-col border-t-4 border-t-[#FF8738]`}
    >
      <ChevaletFaceContent
        table={table}
        restaurantName={restaurantName}
        restaurantLogoUrl={restaurantLogoUrl}
      />
    </div>
  );
}

export function QrCodesPanel({
  tables,
  unassignedQrCodes,
  onReload,
  onConfigureTables,
  canManageQr = true,
  restaurantName: propRestaurantName,
  restaurantLogoUrl: propRestaurantLogoUrl,
}: {
  tables: DiningTable[];
  unassignedQrCodes: Array<{
    id: string;
    token: string;
    version: number;
    createdAt: string;
  }>;
  onReload: () => void;
  onConfigureTables?: () => void;
  canManageQr?: boolean;
  restaurantName?: string | null;
  restaurantLogoUrl?: string | null;
}) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { user } = useAuth();
  const [assignmentByQr, setAssignmentByQr] = useState<Record<string, string>>(
    {},
  );
  const [creatingQr, setCreatingQr] = useState(false);
  const [assigningQrId, setAssigningQrId] = useState<string | null>(null);
  const [printStyle, setPrintStyle] = useState<'chevalet-a6' | 'grid'>(
    'chevalet-a6',
  );
  const [foldableTent, setFoldableTent] = useState(false);
  const [singlePrintTableId, setSinglePrintTableId] = useState<string | null>(
    null,
  );

  const resolvedRestaurantName =
    propRestaurantName || user?.restaurantName || 'Resto’MAX';
  const resolvedRestaurantLogoUrl =
    propRestaurantLogoUrl !== undefined
      ? propRestaurantLogoUrl
      : user?.restaurantLogoUrl;

  const tablesWithQr = tables.filter((tbl) => Boolean(tbl.qrToken));
  const printTables = singlePrintTableId
    ? tablesWithQr.filter((tbl) => tbl.id === singlePrintTableId)
    : tablesWithQr;

  const printChevaletsA6 = (tableId?: string) => {
    if (tablesWithQr.length === 0) {
      notify('Aucun QR code actif à imprimer.', 'info');
      return;
    }
    setSinglePrintTableId(tableId ?? null);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        triggerScopedPrint('qr-chevalet-a6', { a6PageSize: true });
        window.addEventListener(
          'afterprint',
          () => setSinglePrintTableId(null),
          { once: true },
        );
        window.setTimeout(() => setSinglePrintTableId(null), 5000);
      });
    });
  };

  const createUnassignedQr = async () => {
    if (creatingQr) return;
    setCreatingQr(true);
    try {
      await apiFetch('/api/restaurant/tables/qr', { method: 'POST' });
      notify(
        'QR code créé. Vous pourrez lui affecter une table plus tard.',
        'success',
      );
      onReload();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('menu.errorGeneric'),
        'error',
      );
    } finally {
      setCreatingQr(false);
    }
  };

  const assignQr = async (qrId: string) => {
    const tableId = assignmentByQr[qrId];
    if (!tableId) {
      notify('Sélectionnez une table avant de confirmer l’affectation.', 'error');
      return;
    }
    if (assigningQrId) return;
    setAssigningQrId(qrId);
    try {
      await apiFetch('/api/restaurant/tables/' + tableId + '/qr-assign', {
        method: 'PATCH',
        body: JSON.stringify({ qrId }),
      });
      notify('QR code affecté à la table.', 'success');
      setAssignmentByQr((current) => ({ ...current, [qrId]: '' }));
      onReload();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('menu.errorGeneric'),
        'error',
      );
    } finally {
      setAssigningQrId(null);
    }
  };

  const copyUnassignedLink = async (token: string) => {
    const url = window.location.origin + '/q/' + encodeURIComponent(token);
    try {
      await navigator.clipboard.writeText(url);
      notify('Lien QR copié.', 'success');
    } catch {
      notify(url, 'info');
    }
  };

  const regenerate = async (table: DiningTable) => {
    try {
      const res = await apiFetch<{ token: string; version: number }>(
        `/api/restaurant/tables/${table.id}/qr-regenerate`,
        { method: 'POST' },
      );
      notify(
        t('qr.regeneratedToast', { label: table.label, version: res.version }),
        'success',
      );
      onReload();
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('menu.errorGeneric'),
        'error',
      );
    }
  };

  const copyLink = async (table: DiningTable) => {
    if (!table.qrToken) return;
    const url = `${window.location.origin}/q/${encodeURIComponent(table.qrToken)}`;
    try {
      await navigator.clipboard.writeText(url);
      notify(t('qr.copiedToast', { label: table.label }), 'success');
    } catch {
      notify(url, 'info');
    }
  };

  return (
    <div className="space-y-6" data-testid="qr-codes-panel">
      {/* Screen Controls & Intro */}
      <div className="qr-chevalet-screen-only space-y-4 no-print">
        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 flex flex-wrap items-center justify-between gap-3 text-sm text-[var(--rm-ink-muted)]">
          <span>
            {t('qr.introBanner')} Imprimez vos supports au format chevalet A6
            (105 × 148 mm) prêts pour la table.
          </span>
          {canManageQr && (
            <button
              type="button"
              onClick={createUnassignedQr}
              disabled={creatingQr}
              aria-busy={creatingQr}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer disabled:opacity-60 disabled:cursor-wait"
            >
              <Plus className="w-3.5 h-3.5" />{' '}
              {creatingQr ? 'Création…' : 'Créer un QR code'}
            </button>
          )}
        </div>

        {/* Chevalet A6 Toolbar */}
        {tablesWithQr.length > 0 && (
          <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex p-1 rounded-xl bg-[var(--rm-surface-muted)] border border-[var(--rm-border)] gap-1">
                <button
                  type="button"
                  data-testid="qr-mode-chevalet-a6"
                  onClick={() => setPrintStyle('chevalet-a6')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    printStyle === 'chevalet-a6'
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                      : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>Chevalet A6 (105 × 148 mm)</span>
                </button>
                <button
                  type="button"
                  data-testid="qr-mode-grid"
                  onClick={() => setPrintStyle('grid')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                    printStyle === 'grid'
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                      : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Grille standard</span>
                </button>
              </div>

              {printStyle === 'chevalet-a6' && (
                <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] bg-[var(--rm-surface-muted)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={foldableTent}
                    onChange={(e) => setFoldableTent(e.target.checked)}
                    data-testid="qr-chevalet-foldable-toggle"
                  />
                  <FlipVertical2 className="w-3.5 h-3.5 text-[#FF8738]" />
                  <span>Pliable recto-verso (table tent)</span>
                </label>
              )}
            </div>

            <button
              type="button"
              data-testid="print-qr-chevalets-a6-btn"
              onClick={() => printChevaletsA6()}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#182333] dark:bg-[#FF8738] hover:opacity-95 text-white text-xs font-bold cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimer chevalets A6 ({tablesWithQr.length})</span>
            </button>
          </div>
        )}
      </div>

      {/* Screen Cards */}
      <div className="qr-chevalet-screen-only space-y-6 no-print">
        {tables.length === 0 ? (
          <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-10 text-center space-y-3">
            <p className="text-sm font-semibold text-[var(--rm-ink)]">
              {t('qr.emptyTitle')}
            </p>
            <p className="text-xs text-[var(--rm-ink-muted)]">
              {t('qr.emptyDesc')}
            </p>
            {onConfigureTables ? (
              <button
                type="button"
                onClick={onConfigureTables}
                className="inline-flex items-center px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
              >
                {t('qr.configureTablesBtn')}
              </button>
            ) : (
              <Link
                to="/app/floor"
                className="inline-flex items-center px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold"
              >
                {t('qr.configureTablesBtn')}
              </Link>
            )}
          </div>
        ) : printStyle === 'chevalet-a6' ? (
          <div
            data-testid="qr-chevalet-preview"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6"
          >
            {tables.map((tbl) => (
              <div
                key={tbl.id}
                data-testid={`qr-chevalet-card-${tbl.id}`}
                className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] p-4 flex flex-col gap-4"
              >
                <div className="flex items-center justify-between text-[11px] text-[var(--rm-ink-muted)]">
                  <span className="font-semibold">
                    Chevalet A6 · 105 × 148 mm
                  </span>
                  <span className="font-mono">v{tbl.qrVersion || 1}</span>
                </div>

                <ChevaletA6Sheet
                  table={tbl}
                  restaurantName={resolvedRestaurantName}
                  restaurantLogoUrl={resolvedRestaurantLogoUrl}
                  foldable={foldableTent}
                />

                <div className="flex flex-col gap-2">
                  {tbl.qrToken && (
                    <>
                      <button
                        type="button"
                        data-testid={`print-qr-chevalet-${tbl.id}`}
                        onClick={() => printChevaletsA6(tbl.id)}
                        className="w-full py-2 rounded-lg bg-[#182333] dark:bg-[#223044] hover:opacity-95 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Imprimer ce chevalet A6</span>
                      </button>
                      <div className="grid grid-cols-2 gap-2">
                        <Link
                          to={`/q/${encodeURIComponent(tbl.qrToken)}`}
                          target="_blank"
                          className="py-2 px-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold inline-flex items-center justify-center gap-1"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Tester</span>
                        </Link>
                        <button
                          type="button"
                          onClick={() => copyLink(tbl)}
                          className="py-2 px-2 rounded-lg border border-[var(--rm-border)] hover:border-[#FF8738] text-[var(--rm-ink)] text-xs font-semibold inline-flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copier lien</span>
                        </button>
                      </div>
                    </>
                  )}
                  {canManageQr && (
                    <button
                      type="button"
                      onClick={() => regenerate(tbl)}
                      className="w-full py-1.5 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{t('qr.regenerateBtn')}</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {tables.map((tbl) => (
              <div
                key={tbl.id}
                className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-6 flex flex-col items-center text-center"
              >
                <p className="text-xs text-[var(--rm-ink-muted)]">{tbl.zone}</p>
                <h3 className="text-lg font-bold text-[var(--rm-ink)] mt-0.5">
                  {tbl.label}
                </h3>
                <p className="text-[11px] font-mono text-[var(--rm-ink-muted)] mt-1">
                  {t('qr.versionActive', { version: tbl.qrVersion || 1 })}
                </p>

                {tbl.qrToken && (
                  <div className="my-5 p-3 rounded-xl border border-slate-200 bg-white">
                    <QrCodeImage
                      token={tbl.qrToken}
                      alt={`QR Code ${tbl.label}`}
                    />
                    <p className="mt-2 text-[10px] font-mono text-[#64748B] break-all max-w-[180px]">
                      /q/{tbl.qrToken}
                    </p>
                  </div>
                )}

                <div className="w-full flex flex-col gap-2">
                  {tbl.qrToken && (
                    <>
                      <button
                        type="button"
                        data-testid={`print-qr-chevalet-${tbl.id}`}
                        onClick={() => printChevaletsA6(tbl.id)}
                        className="w-full py-2 rounded-lg bg-[#182333] dark:bg-[#223044] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" />
                        <span>Imprimer chevalet A6</span>
                      </button>
                      <Link
                        to={`/q/${encodeURIComponent(tbl.qrToken)}`}
                        target="_blank"
                        className="w-full py-2 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{t('qr.testCustomerFlowBtn')}</span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => copyLink(tbl)}
                        className="w-full py-2 rounded-lg border border-[var(--rm-border)] hover:border-[#FF8738] text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>{t('qr.copyMenuLinkBtn')}</span>
                      </button>
                    </>
                  )}
                  {canManageQr && (
                    <button
                      type="button"
                      onClick={() => regenerate(tbl)}
                      className="w-full py-2 rounded-lg border border-[var(--rm-border)] hover:border-[var(--rm-border-input)] text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] hover:bg-[var(--rm-surface-hover)] text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>{t('qr.regenerateBtn')}</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {unassignedQrCodes.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-bold text-[var(--rm-ink)]">
              QR codes à affecter
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
              {unassignedQrCodes.map((qr) => (
                <div
                  key={qr.id}
                  className="bg-[var(--rm-surface)] rounded-xl border border-dashed border-[var(--rm-border)] p-5 flex flex-col items-center text-center gap-3"
                >
                  <span className="text-xs font-semibold text-[var(--rm-ink-muted)]">
                    Non affecté · v{qr.version}
                  </span>
                  <div className="p-3 rounded-xl border border-slate-200 bg-white">
                    <QrCodeImage token={qr.token} alt="QR code à affecter" />
                  </div>
                  <button
                    type="button"
                    onClick={() => copyUnassignedLink(qr.token)}
                    className="text-xs font-semibold text-[var(--rm-ink)] underline cursor-pointer"
                  >
                    Copier le lien
                  </button>
                  {canManageQr && tables.length > 0 && (
                    <div className="w-full flex gap-2">
                      <select
                        value={assignmentByQr[qr.id] || ''}
                        onChange={(e) =>
                          setAssignmentByQr((current) => ({
                            ...current,
                            [qr.id]: e.target.value,
                          }))
                        }
                        className="min-w-0 flex-1 px-2 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                      >
                        <option value="">Choisir une table…</option>
                        {tables.map((table) => (
                          <option key={table.id} value={table.id}>
                            {table.zone} · {table.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => assignQr(qr.id)}
                        disabled={
                          !assignmentByQr[qr.id] || assigningQrId !== null
                        }
                        aria-busy={assigningQrId === qr.id}
                        className="px-3 py-2 rounded-lg bg-[#182333] text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                      >
                        {assigningQrId === qr.id ? 'Affectation…' : 'Affecter'}
                      </button>
                    </div>
                  )}
                  {tables.length === 0 && (
                    <p className="text-xs text-[var(--rm-ink-muted)]">
                      Créez les tables plus tard, puis affectez ce QR code
                      depuis cette page.
                    </p>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Dedicated A6 Chevalet Print Stage (105mm x 148mm per page) */}
      {printTables.length > 0 && (
        <div
          data-testid="qr-chevalet-print-stage"
          className="qr-chevalet-print-stage hidden"
        >
          {printTables.map((tbl) => (
            <ChevaletA6Sheet
              key={`print-${tbl.id}`}
              table={tbl}
              restaurantName={resolvedRestaurantName}
              restaurantLogoUrl={resolvedRestaurantLogoUrl}
              foldable={foldableTent}
              isPrintSheet
            />
          ))}
        </div>
      )}
    </div>
  );
}

export function QrCodesPage() {
  return <Navigate to="/app/floor?tab=qr" replace />;
}
