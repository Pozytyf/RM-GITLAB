import React from 'react';
import {
  ArrowRightLeft,
  Mail,
  MessageCircle,
  Pencil,
  Printer,
  QrCode,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { sanitizeExternalHref } from '../../utils/safeUrl';
import {
  formatDateFr,
  formatFcfa,
  parseIntInput,
  preventDecimalKeyDown,
} from '../../utils/format';
import type { B2bFormState, B2bLineInput } from './financeTypes';
import type { B2bInvoice } from '../../types';

interface FinanceB2bTabProps {
  b2bDocs: B2bInvoice[];
  showB2bForm: boolean;
  onCloseB2bForm: () => void;
  savingB2b: boolean;
  b2bForm: B2bFormState;
  setB2bForm: React.Dispatch<React.SetStateAction<B2bFormState>>;
  b2bLines: B2bLineInput[];
  setB2bLines: React.Dispatch<React.SetStateAction<B2bLineInput[]>>;
  onCreateB2b: (e: React.FormEvent) => void;
  onUpdateB2bStatus: (docId: string, status: B2bInvoice['status']) => void;
  onConvertProforma: (docId: string) => void;
  onOpenSendB2b: (
    doc: B2bInvoice,
    defaultChannel?: 'EMAIL' | 'WHATSAPP' | 'BOTH',
  ) => void;
  onOpenEditB2b: (doc: B2bInvoice) => void;
  onCertifyFne?: (docId: string) => void;
  previewB2b: B2bInvoice | null;
  setPreviewB2b: (doc: B2bInvoice | null) => void;
  confirmDeleteB2bId: string | null;
  setConfirmDeleteB2bId: (id: string | null) => void;
  onDeleteB2b: (docId: string) => void;
  editingB2b: B2bInvoice | null;
  onCloseEditB2b: () => void;
  editB2bForm: B2bFormState;
  setEditB2bForm: React.Dispatch<React.SetStateAction<B2bFormState>>;
  editB2bLines: B2bLineInput[];
  setEditB2bLines: React.Dispatch<React.SetStateAction<B2bLineInput[]>>;
  onUpdateB2b: (e: React.FormEvent) => void;
  sendB2bTarget: B2bInvoice | null;
  onCloseSendB2b: () => void;
  sendB2bChannel: 'EMAIL' | 'WHATSAPP' | 'BOTH';
  setSendB2bChannel: (ch: 'EMAIL' | 'WHATSAPP' | 'BOTH') => void;
  sendB2bEmail: string;
  setSendB2bEmail: (v: string) => void;
  sendB2bPhone: string;
  setSendB2bPhone: (v: string) => void;
  sendingB2b: boolean;
  sentWaLink: string | null;
  onSendB2b: (e: React.FormEvent) => void;
}

export function FinanceB2bTab({
  b2bDocs,
  showB2bForm,
  onCloseB2bForm,
  savingB2b,
  b2bForm,
  setB2bForm,
  b2bLines,
  setB2bLines,
  onCreateB2b,
  onUpdateB2bStatus,
  onConvertProforma,
  onOpenSendB2b,
  onOpenEditB2b,
  onCertifyFne,
  previewB2b,
  setPreviewB2b,
  confirmDeleteB2bId,
  setConfirmDeleteB2bId,
  onDeleteB2b,
  editingB2b,
  onCloseEditB2b,
  editB2bForm,
  setEditB2bForm,
  editB2bLines,
  setEditB2bLines,
  onUpdateB2b,
  sendB2bTarget,
  onCloseSendB2b,
  sendB2bChannel,
  setSendB2bChannel,
  sendB2bEmail,
  setSendB2bEmail,
  sendB2bPhone,
  setSendB2bPhone,
  sendingB2b,
  sentWaLink,
  onSendB2b,
}: FinanceB2bTabProps) {
  const { t } = useTranslation();

  return (
    <>
      <div className="space-y-5" data-testid="finance-b2b-panel">
        {showB2bForm && (
          <form
            onSubmit={onCreateB2b}
            className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-5 space-y-4"
          >
            <h2 className="text-sm font-bold text-[var(--rm-ink)]">
              Émettre un devis proforma ou une facture B2B
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Type de document
                </label>
                <select
                  value={b2bForm.docType}
                  onChange={(e) =>
                    setB2bForm({
                      ...b2bForm,
                      docType: e.target.value as 'PROFORMA' | 'INVOICE',
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                >
                  <option value="PROFORMA">Devis Proforma</option>
                  <option value="INVOICE">Facture B2B définitive</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Contact / Client *
                </label>
                <input
                  required
                  type="text"
                  placeholder="M. Konan"
                  value={b2bForm.clientName}
                  onChange={(e) =>
                    setB2bForm({ ...b2bForm, clientName: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Entreprise / Organisme
                </label>
                <input
                  type="text"
                  placeholder="Groupe Lagune SA"
                  value={b2bForm.clientCompany}
                  onChange={(e) =>
                    setB2bForm({ ...b2bForm, clientCompany: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  NCC / RCCM
                </label>
                <input
                  type="text"
                  placeholder="CI-ABJ-..."
                  value={b2bForm.clientTaxId}
                  onChange={(e) =>
                    setB2bForm({ ...b2bForm, clientTaxId: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  E-mail client
                </label>
                <input
                  type="email"
                  placeholder="facturation@entreprise.ci"
                  value={b2bForm.clientEmail}
                  onChange={(e) =>
                    setB2bForm({ ...b2bForm, clientEmail: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Téléphone / WhatsApp
                </label>
                <input
                  type="tel"
                  placeholder="+225 07..."
                  value={b2bForm.clientPhone}
                  onChange={(e) =>
                    setB2bForm({ ...b2bForm, clientPhone: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                    TVA (%)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={b2bForm.taxRatePercent}
                    onChange={(e) =>
                      setB2bForm({
                        ...b2bForm,
                        taxRatePercent: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                    Échéance
                  </label>
                  <input
                    type="date"
                    value={b2bForm.dueDate}
                    onChange={(e) =>
                      setB2bForm({ ...b2bForm, dueDate: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[var(--rm-ink)]">
                  Lignes de prestation
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setB2bLines((prev) => [
                      ...prev,
                      { description: '', quantity: 1, unitPriceXof: 10000 },
                    ])
                  }
                  className="text-xs font-semibold text-[#FF8738] hover:underline cursor-pointer"
                >
                  + Ajouter une ligne
                </button>
              </div>
              {b2bLines.map((ln, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center"
                >
                  <input
                    required
                    type="text"
                    placeholder="Description de prestation..."
                    value={ln.description}
                    onChange={(e) =>
                      setB2bLines((prev) =>
                        prev.map((r, i) =>
                          i === idx ? { ...r, description: e.target.value } : r,
                        ),
                      )
                    }
                    className="sm:col-span-6 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs"
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    step={1}
                    min={1}
                    value={ln.quantity}
                    onKeyDown={(e) => preventDecimalKeyDown(e)}
                    onChange={(e) =>
                      setB2bLines((prev) =>
                        prev.map((r, i) =>
                          i === idx
                            ? {
                                ...r,
                                quantity: parseIntInput(e.target.value, 1, 1),
                              }
                            : r,
                        ),
                      )
                    }
                    className="sm:col-span-2 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    step={1}
                    min={0}
                    value={ln.unitPriceXof}
                    onKeyDown={(e) => preventDecimalKeyDown(e)}
                    onChange={(e) =>
                      setB2bLines((prev) =>
                        prev.map((r, i) =>
                          i === idx
                            ? {
                                ...r,
                                unitPriceXof: parseIntInput(
                                  e.target.value,
                                  0,
                                  0,
                                ),
                              }
                            : r,
                        ),
                      )
                    }
                    className="sm:col-span-3 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs tabular-nums"
                  />
                  {b2bLines.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setB2bLines((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="sm:col-span-1 p-2 text-[#E05252] cursor-pointer"
                      aria-label="Supprimer ligne"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={onCloseB2bForm}
                className="px-4 py-2 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={savingB2b}
                className="px-4 py-2 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingB2b ? 'Enregistrement...' : 'Émettre le document'}
              </button>
            </div>
          </form>
        )}

        <div className="bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] overflow-hidden">
          {b2bDocs.length === 0 ? (
            <p className="p-8 text-center text-xs text-[var(--rm-ink-muted)]">
              Aucun devis proforma ou facture B2B émis pour le moment.
            </p>
          ) : (
            <div className="divide-y divide-[var(--rm-border-subtle)]">
              {b2bDocs.map((doc) => (
                <div
                  key={doc.id}
                  className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-sm font-bold text-[var(--rm-ink)]">
                        {doc.invoiceNumber}
                      </span>
                      <span className="text-[11px] font-bold text-[#FF8738]">
                        {doc.docType === 'PROFORMA' ? 'PROFORMA' : 'FACTURE'}
                      </span>
                      <span className="text-xs font-semibold text-[var(--rm-ink)]">
                        · {doc.clientCompany || doc.clientName}
                      </span>
                    </div>
                    <p className="text-xs text-[var(--rm-ink-muted)]">
                      {doc.items.length} prestation(s) · HT{' '}
                      {formatFcfa(doc.subtotalHtXof)} · TVA {doc.taxRatePercent}%
                      · Émis le {formatDateFr(doc.createdAt)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <span className="font-extrabold text-sm text-[var(--rm-ink)] tabular-nums mr-2">
                      {formatFcfa(doc.totalTtcXof)} TTC
                    </span>
                    <select
                      value={doc.status}
                      onChange={(e) =>
                        onUpdateB2bStatus(
                          doc.id,
                          e.target.value as B2bInvoice['status'],
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-xs font-semibold"
                    >
                      <option value="DRAFT">Brouillon</option>
                      <option value="SENT">Envoyé</option>
                      <option value="ACCEPTED">Accepté</option>
                      <option value="PAID">Payé</option>
                      <option value="CANCELLED">Annulé</option>
                    </select>
                    {doc.docType === 'PROFORMA' &&
                      doc.status !== 'CANCELLED' && (
                        <button
                          type="button"
                          data-testid={`convert-proforma-${doc.id}`}
                          onClick={() => onConvertProforma(doc.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#14B8A6] text-white text-xs font-semibold cursor-pointer"
                        >
                          <ArrowRightLeft className="w-3.5 h-3.5" />
                          <span>Convertir en facture</span>
                        </button>
                      )}
                    {onCertifyFne &&
                      doc.docType === 'INVOICE' &&
                      doc.status !== 'CANCELLED' && (
                        <button
                          type="button"
                          onClick={() => onCertifyFne(doc.id)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#14B8A6] text-[#14B8A6] text-xs font-semibold cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>Normaliser FNE</span>
                        </button>
                      )}
                    <button
                      type="button"
                      onClick={() => onOpenSendB2b(doc)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[#14B8A6] hover:border-[#14B8A6] cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Envoyer</span>
                    </button>
                    {doc.status !== 'PAID' && doc.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        data-testid={`edit-b2b-${doc.id}`}
                        onClick={() => onOpenEditB2b(doc)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] hover:border-[#FF8738] cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>Modifier</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setPreviewB2b(doc)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[var(--rm-border)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>Aperçu</span>
                    </button>
                    {(doc.status === 'DRAFT' || doc.status === 'CANCELLED') &&
                      (confirmDeleteB2bId === doc.id ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onDeleteB2b(doc.id)}
                            className="px-2 py-1 rounded bg-[#E05252] text-white text-[11px] font-semibold cursor-pointer"
                          >
                            OK
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteB2bId(null)}
                            className="px-2 py-1 rounded border border-[var(--rm-border)] text-[var(--rm-ink-muted)] text-[11px] cursor-pointer"
                          >
                            ×
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          data-testid={`delete-b2b-${doc.id}`}
                          onClick={() => setConfirmDeleteB2bId(doc.id)}
                          aria-label={`Supprimer ${doc.invoiceNumber}`}
                          className="p-1.5 rounded-lg border border-[var(--rm-border)] text-[#E05252] hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {previewB2b && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <div className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-xl w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <p className="text-[11px] font-bold text-[#FF8738]">
                  {previewB2b.docType === 'PROFORMA'
                    ? 'DEVIS PROFORMA B2B'
                    : 'FACTURE B2B'}
                </p>
                <h3 className="text-lg font-extrabold text-[var(--rm-ink)] font-mono">
                  {previewB2b.invoiceNumber}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewB2b(null)}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-[var(--rm-ink)] space-y-0.5 bg-[var(--rm-surface-muted)] p-3 rounded-xl">
              <p className="font-bold">
                {previewB2b.clientCompany || previewB2b.clientName}
              </p>
              {previewB2b.clientCompany && (
                <p>À l’attention de : {previewB2b.clientName}</p>
              )}
              {previewB2b.clientTaxId && (
                <p>NCC / RCCM : {previewB2b.clientTaxId}</p>
              )}
              {(previewB2b.clientEmail || previewB2b.clientPhone) && (
                <p>
                  {[previewB2b.clientEmail, previewB2b.clientPhone]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </div>
            <table className="w-full text-left text-xs border-t border-b border-[var(--rm-border)]">
              <thead className="text-[var(--rm-ink-muted)]">
                <tr>
                  <th className="py-2">Désignation</th>
                  <th className="py-2 text-right">Qté</th>
                  <th className="py-2 text-right">P.U. HT</th>
                  <th className="py-2 text-right">Total HT</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--rm-border-subtle)] tabular-nums">
                {previewB2b.items.map((it, idx) => (
                  <tr key={idx}>
                    <td className="py-2 text-[var(--rm-ink)]">
                      {it.description}
                    </td>
                    <td className="py-2 text-right">{it.quantity}</td>
                    <td className="py-2 text-right">
                      {formatFcfa(it.unitPriceXof)}
                    </td>
                    <td className="py-2 text-right font-semibold">
                      {formatFcfa(it.lineTotalXof)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-xs text-right space-y-1 tabular-nums">
              <p className="text-[var(--rm-ink-muted)]">
                Sous-total HT :{' '}
                <strong>{formatFcfa(previewB2b.subtotalHtXof)}</strong>
              </p>
              <p className="text-[var(--rm-ink-muted)]">
                TVA ({previewB2b.taxRatePercent}%) :{' '}
                <strong>{formatFcfa(previewB2b.taxXof)}</strong>
              </p>
              <p className="text-base font-extrabold text-[var(--rm-ink)]">
                Total TTC : {formatFcfa(previewB2b.totalTtcXof)}
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  const doc = previewB2b;
                  setPreviewB2b(null);
                  onOpenSendB2b(doc, 'EMAIL');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#FF8738] text-xs font-semibold cursor-pointer"
              >
                <Mail className="w-3.5 h-3.5 text-[#FF8738]" />
                <span>Envoyer E-mail</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const doc = previewB2b;
                  setPreviewB2b(null);
                  onOpenSendB2b(doc, 'WHATSAPP');
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[var(--rm-border)] text-[var(--rm-ink)] hover:border-[#14B8A6] text-xs font-semibold cursor-pointer"
              >
                <MessageCircle className="w-3.5 h-3.5 text-[#14B8A6]" />
                <span>WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#182333] dark:bg-[#FF8738] text-white text-xs font-semibold cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Imprimer / PDF</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {editingB2b && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form
            onSubmit={onUpdateB2b}
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--rm-ink)]">
                Modifier {editingB2b.invoiceNumber}
              </h3>
              <button
                type="button"
                onClick={onCloseEditB2b}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold mb-1">Type</label>
                <select
                  value={editB2bForm.docType}
                  onChange={(e) =>
                    setEditB2bForm({
                      ...editB2bForm,
                      docType: e.target.value as 'PROFORMA' | 'INVOICE',
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)]"
                >
                  <option value="PROFORMA">Devis Proforma</option>
                  <option value="INVOICE">Facture B2B</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Client *</label>
                <input
                  required
                  type="text"
                  value={editB2bForm.clientName}
                  onChange={(e) =>
                    setEditB2bForm({
                      ...editB2bForm,
                      clientName: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Entreprise</label>
                <input
                  type="text"
                  value={editB2bForm.clientCompany}
                  onChange={(e) =>
                    setEditB2bForm({
                      ...editB2bForm,
                      clientCompany: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">E-mail</label>
                <input
                  type="email"
                  value={editB2bForm.clientEmail}
                  onChange={(e) =>
                    setEditB2bForm({
                      ...editB2bForm,
                      clientEmail: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Téléphone</label>
                <input
                  type="tel"
                  value={editB2bForm.clientPhone}
                  onChange={(e) =>
                    setEditB2bForm({
                      ...editB2bForm,
                      clientPhone: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold mb-1">TVA (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={editB2bForm.taxRatePercent}
                    onChange={(e) =>
                      setEditB2bForm({
                        ...editB2bForm,
                        taxRatePercent: Number(e.target.value) || 0,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] tabular-nums"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Échéance</label>
                  <input
                    type="date"
                    value={editB2bForm.dueDate}
                    onChange={(e) =>
                      setEditB2bForm({
                        ...editB2bForm,
                        dueDate: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)]"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="font-semibold">Lignes de prestation</span>
                <button
                  type="button"
                  onClick={() =>
                    setEditB2bLines((prev) => [
                      ...prev,
                      { description: '', quantity: 1, unitPriceXof: 10000 },
                    ])
                  }
                  className="font-semibold text-[#FF8738] hover:underline cursor-pointer"
                >
                  + Ajouter une ligne
                </button>
              </div>
              {editB2bLines.map((ln, idx) => (
                <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                  <input
                    required
                    type="text"
                    value={ln.description}
                    onChange={(e) =>
                      setEditB2bLines((prev) =>
                        prev.map((r, i) =>
                          i === idx
                            ? { ...r, description: e.target.value }
                            : r,
                        ),
                      )
                    }
                    className="col-span-6 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)]"
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    step={1}
                    min={1}
                    value={ln.quantity}
                    onKeyDown={(e) => preventDecimalKeyDown(e)}
                    onChange={(e) =>
                      setEditB2bLines((prev) =>
                        prev.map((r, i) =>
                          i === idx
                            ? {
                                ...r,
                                quantity: parseIntInput(e.target.value, 1, 1),
                              }
                            : r,
                        ),
                      )
                    }
                    className="col-span-2 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] tabular-nums"
                  />
                  <input
                    type="number"
                    inputMode="numeric"
                    step={1}
                    min={0}
                    value={ln.unitPriceXof}
                    onKeyDown={(e) => preventDecimalKeyDown(e)}
                    onChange={(e) =>
                      setEditB2bLines((prev) =>
                        prev.map((r, i) =>
                          i === idx
                            ? {
                                ...r,
                                unitPriceXof: parseIntInput(
                                  e.target.value,
                                  0,
                                  0,
                                ),
                              }
                            : r,
                        ),
                      )
                    }
                    className="col-span-3 px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] tabular-nums"
                  />
                  {editB2bLines.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setEditB2bLines((prev) =>
                          prev.filter((_, i) => i !== idx),
                        )
                      }
                      className="col-span-1 p-1.5 text-[#E05252] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={onCloseEditB2b}
                className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
              >
                {t('common.cancel')}
              </button>
              <button
                type="submit"
                disabled={savingB2b}
                className="flex-1 py-2.5 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingB2b ? 'Enregistrement...' : t('common.save')}
              </button>
            </div>
          </form>
        </div>
      )}

      {sendB2bTarget && (
        <div className="fixed inset-0 z-50 bg-[#0B1220]/70 flex items-center justify-center p-4">
          <form
            onSubmit={onSendB2b}
            className="bg-[var(--rm-surface)] rounded-2xl border border-[var(--rm-border)] max-w-md w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-[var(--rm-ink)]">
                Envoyer {sendB2bTarget.invoiceNumber}
              </h3>
              <button
                type="button"
                onClick={onCloseSendB2b}
                className="p-1 text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs">
              {(
                [
                  { id: 'EMAIL', label: 'E-mail' },
                  { id: 'WHATSAPP', label: 'WhatsApp' },
                  { id: 'BOTH', label: 'Les deux' },
                ] as const
              ).map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setSendB2bChannel(ch.id)}
                  className={`py-2 rounded-lg font-semibold border cursor-pointer ${
                    sendB2bChannel === ch.id
                      ? 'bg-[#182333] dark:bg-[#FF8738] text-white border-transparent'
                      : 'border-[var(--rm-border)] text-[var(--rm-ink-muted)]'
                  }`}
                >
                  {ch.label}
                </button>
              ))}
            </div>

            {(sendB2bChannel === 'EMAIL' || sendB2bChannel === 'BOTH') && (
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Adresse e-mail destinataire
                </label>
                <input
                  required
                  type="email"
                  placeholder="client@entreprise.ci"
                  value={sendB2bEmail}
                  onChange={(e) => setSendB2bEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                />
              </div>
            )}

            {(sendB2bChannel === 'WHATSAPP' || sendB2bChannel === 'BOTH') && (
              <div>
                <label className="block text-xs font-semibold text-[var(--rm-ink)] mb-1">
                  Numéro WhatsApp
                </label>
                <input
                  required
                  type="tel"
                  placeholder="+225 07..."
                  value={sendB2bPhone}
                  onChange={(e) => setSendB2bPhone(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[var(--rm-border-input)] bg-[var(--rm-surface)] text-[var(--rm-ink)] text-sm"
                />
              </div>
            )}

            {(() => {
              const safeSentWaLink = sanitizeExternalHref(sentWaLink);
              return safeSentWaLink ? (
                <div className="p-3 rounded-xl bg-teal-50 dark:bg-teal-950/30 border border-[#14B8A6]/40 text-xs space-y-2">
                  <p className="font-semibold text-[var(--rm-ink)]">
                    Lien WhatsApp prêt pour l’expédition :
                  </p>
                  <a
                    href={safeSentWaLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#14B8A6] text-white font-semibold"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>Ouvrir dans WhatsApp</span>
                  </a>
                </div>
              ) : null;
            })()}

            <div className="flex gap-3 pt-2">
              <button
                type="button"
                onClick={onCloseSendB2b}
                className="flex-1 py-2.5 rounded-lg border border-[var(--rm-border-input)] text-xs font-semibold text-[var(--rm-ink)] cursor-pointer"
              >
                {t('common.close')}
              </button>
              <button
                type="submit"
                disabled={sendingB2b}
                className="flex-1 py-2.5 rounded-lg bg-[#FF8738] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {sendingB2b ? 'Envoi...' : 'Expédier'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
