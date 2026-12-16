import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  ChefHat,
  CreditCard,
  Layers,
  Package,
  Plus,
  UtensilsCrossed,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { ResilientImage } from '../../components/ResilientImage';

type ChapterId = 'floor' | 'kds' | 'checkout' | 'stocks';

interface FloorTable {
  code: string;
  zone: string;
  guests: number;
  statusFr: string;
  statusEn: string;
  amount: number;
  itemsFr: string[];
  itemsEn: string[];
}

const FLOOR_TABLES: FloorTable[] = [
  {
    code: 'T04',
    zone: 'Baie lagune',
    guests: 4,
    statusFr: 'Service en cours',
    statusEn: 'In service',
    amount: 42500,
    itemsFr: ['2× Capitaine braisé & attiéké', '2× Poulet grillé alloco', '4× Bissap gingembre'],
    itemsEn: ['2× Grilled sea bass & attiéké', '2× Braised chicken & alloco', '4× Ginger hibiscus'],
  },
  {
    code: 'T01',
    zone: 'Terrasse',
    guests: 2,
    statusFr: 'Commande QR reçue',
    statusEn: 'QR order received',
    amount: 19500,
    itemsFr: ['1× Brochettes de mérou', '1× Riz gras au feu de bois', '2× Jus de tamarin'],
    itemsEn: ['1× Grouper skewers', '1× Wood-fired jollof', '2× Tamarind juice'],
  },
  {
    code: 'T08',
    zone: 'Salon intérieur',
    guests: 6,
    statusFr: 'Addition demandée',
    statusEn: 'Bill requested',
    amount: 76000,
    itemsFr: ['4× Souris d’agneau confite', '2× Capitaine braisé', '1× Bouteille Château'],
    itemsEn: ['4× Braised lamb shank', '2× Grilled sea bass', '1× House red bottle'],
  },
];

export function InteractiveProductShowcase() {
  const { i18n, t } = useTranslation();
  const isEn = i18n.language.startsWith('en');

  const [activeChapter, setActiveChapter] = useState<ChapterId>('floor');
  const [selectedTableCode, setSelectedTableCode] = useState<string>('T04');
  const [extraDrinksByTable, setExtraDrinksByTable] = useState<Record<string, number>>({});
  const [kdsStation, setKdsStation] = useState<'kitchen' | 'bar'>('kitchen');
  const [kdsReadyIds, setKdsReadyIds] = useState<string[]>([]);
  const [splitMode, setSplitMode] = useState<'full' | 'mixed' | 'split2'>('mixed');

  const chapters: {
    id: ChapterId;
    num: string;
    shortLabel: string;
    label: string;
    summary: string;
    highlights: string[];
    nextChapter: ChapterId;
    nextLabel: string;
    icon: typeof UtensilsCrossed;
  }[] = [
    {
      id: 'floor',
      num: '01',
      shortLabel: isEn ? '01. Floor' : '01. Salle',
      label: isEn ? '01. Dining Room & Ordering' : '01. Salle & Prise de commande',
      summary: isEn
        ? 'Live floor map with table transfers, server tablet entry, and direct QR orders synced into one ticket.'
        : 'Plan de salle temps réel, transfert de tables, saisie serveur sur tablette et commandes QR fusionnées sur le même ticket.',
      highlights: isEn
        ? ['Instant table status', 'Offline POS queue', 'Zero lost tickets']
        : ['Statut de table en direct', 'Mode hors-ligne résilient', 'Zéro bon égaré'],
      nextChapter: 'kds',
      nextLabel: isEn ? 'Send to Kitchen (KDS)' : 'Envoyer en cuisine (KDS)',
      icon: UtensilsCrossed,
    },
    {
      id: 'kds',
      num: '02',
      shortLabel: isEn ? '02. Kitchen' : '02. Cuisine',
      label: isEn ? '02. Kitchen & Bar Display (KDS)' : '02. Écran Cuisine & Bar (KDS)',
      summary: isEn
        ? 'Dishes route automatically to hot kitchen or bar prep screens with live prep timers and waiter ready alerts.'
        : 'Chaque ligne part automatiquement vers l’écran Cuisine ou Bar avec chronomètre de préparation et alerte instantanée en salle.',
      highlights: isEn
        ? ['Auto station routing', 'Prep time tracking', '1-tap ready call']
        : ['Routage automatique', 'Chrono par ticket', 'Appel serveur en 1 geste'],
      nextChapter: 'checkout',
      nextLabel: isEn ? 'Proceed to checkout' : 'Passer à l’encaissement',
      icon: ChefHat,
    },
    {
      id: 'checkout',
      num: '03',
      shortLabel: isEn ? '03. Checkout' : '03. Caisse',
      label: isEn ? '03. POS Checkout, Wave & FNE' : '03. Caisse, Wave & Facture FNE',
      summary: isEn
        ? 'Accept cash, card, Wave, Orange Money, or split bills with server-calculated VAT and tamper-proof audit logs.'
        : 'Encaissez en espèces, carte, Wave, Orange Money ou paiement partagé avec calcul de TVA côté serveur et journal d’audit.',
      highlights: isEn
        ? ['Split & partial pay', 'Direct tenant funds', 'VAT & FNE ready']
        : ['Paiement mixte & partagé', 'Fonds directs restaurant', 'TVA & FNE intégrées'],
      nextChapter: 'stocks',
      nextLabel: isEn ? 'Inspect stock deduction' : 'Voir l’impact stocks & marges',
      icon: CreditCard,
    },
    {
      id: 'stocks',
      num: '04',
      shortLabel: isEn ? '04. Inventory' : '04. Stocks',
      label: isEn ? '04. Inventory & Food Margins' : '04. Stocks & Marges par plat',
      summary: isEn
        ? 'Recipe-level stock deduction, supplier intake, wastage logs, and low-stock warnings before dinner rush.'
        : 'Déduction automatique selon vos fiches techniques, réceptions fournisseurs, pertes et alertes avant la rupture.',
      highlights: isEn
        ? ['Recipe BOM tracking', 'Low-stock alerts', '1-click CSV close']
        : ['Fiches techniques liées', 'Alertes de seuil', 'Clôture & export CSV'],
      nextChapter: 'floor',
      nextLabel: isEn ? 'Restart service flow' : 'Revoir le cycle complet',
      icon: Package,
    },
  ];

  const activeMeta = chapters.find((c) => c.id === activeChapter) || chapters[0];
  const baseSelectedTable =
    FLOOR_TABLES.find((tbl) => tbl.code === selectedTableCode) || FLOOR_TABLES[0];
  const addedRounds = extraDrinksByTable[baseSelectedTable.code] || 0;
  const computedTableAmount = baseSelectedTable.amount + addedRounds * 2500;
  const baseCheckoutAmount = activeChapter === 'checkout' ? 76000 + (extraDrinksByTable.T08 || 0) * 2500 : 76000;

  const toggleKdsReady = (id: string) => {
    setKdsReadyIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const addBissapToSelectedTable = () => {
    setExtraDrinksByTable((prev) => ({
      ...prev,
      [baseSelectedTable.code]: (prev[baseSelectedTable.code] || 0) + 1,
    }));
  };

  return (
    <section id="workflow" className="py-20 lg:py-24 bg-white border-y border-slate-200 scroll-mt-32">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6 mb-10">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold text-[#FF8738] mb-2">
              {t('marketing.landing.showcaseEyebrow')}
            </p>
            <h2 className="text-3xl sm:text-4xl font-extrabold text-[#182333] tracking-tight leading-[1.12] text-balance">
              {t('marketing.landing.showcaseTitle')}
            </h2>
          </div>

          {/* Horizontal Top-Bar Segmented Stepper for Instant Surfing */}
          <div
            role="tablist"
            aria-label={isEn ? 'Service steps' : 'Étapes du service'}
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-[#F5F7FA] border border-slate-200 self-start lg:self-auto"
          >
            {chapters.map((chapter) => {
              const isActive = activeChapter === chapter.id;
              return (
                <button
                  key={chapter.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActiveChapter(chapter.id)}
                  className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                    isActive
                      ? 'bg-[#182333] text-white shadow-xs'
                      : 'text-[#526071] hover:text-[#182333]'
                  }`}
                >
                  {chapter.shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* Left Rail: Interactive Chapter Switcher */}
          <div className="lg:col-span-5 divide-y divide-slate-200 border-y border-slate-200">
            {chapters.map((chapter) => {
              const Icon = chapter.icon;
              const isActive = activeChapter === chapter.id;
              return (
                <button
                  key={chapter.id}
                  type="button"
                  onClick={() => setActiveChapter(chapter.id)}
                  className={`w-full text-left py-5 px-4 sm:px-5 transition-colors duration-150 cursor-pointer flex items-start gap-4 ${
                    isActive ? 'bg-[#F5F7FA]' : 'bg-white hover:bg-slate-50/70'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 mt-1 shrink-0 transition-colors ${
                      isActive ? 'text-[#FF8738]' : 'text-slate-400'
                    }`}
                  />
                  <div className="flex-1 min-w-0">
                    <h3
                      className={`text-base sm:text-lg font-bold tracking-tight transition-colors ${
                        isActive ? 'text-[#182333]' : 'text-[#526071]'
                      }`}
                    >
                      {chapter.label}
                    </h3>

                    {isActive && (
                      <div className="mt-2.5 space-y-3">
                        <p className="text-sm text-[#526071] leading-relaxed">
                          {chapter.summary}
                        </p>
                        <p className="text-xs font-medium text-[#182333] flex flex-wrap items-center gap-x-2.5 gap-y-1">
                          {chapter.highlights.map((item, idx) => (
                            <span key={item} className="inline-flex items-center gap-2.5">
                              {idx > 0 && (
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                              )}
                              <span>{item}</span>
                            </span>
                          ))}
                        </p>
                      </div>
                    )}
                  </div>
                </button>
              );
            })}

            <div className="pt-6 pb-2 px-1 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setActiveChapter(activeMeta.nextChapter)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#FF8738]/12 hover:bg-[#FF8738]/20 text-[#D95B10] text-xs font-bold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <span>{activeMeta.nextLabel}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>

              <Link
                to="/fonctionnalites"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#182333] hover:text-[#FF8738] transition-colors whitespace-nowrap shrink-0"
              >
                <span>{t('marketing.exploreFeatures')}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>

          {/* Right Stage: Interactive Connected Canvas */}
          <div className="lg:col-span-7">
            <div className="rounded-2xl bg-[#F5F7FA] border border-slate-200 p-4 sm:p-6">
              <AnimatePresence mode="wait">
                {activeChapter === 'floor' && (
                  <motion.div
                    key="floor"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-4"
                  >
                    <div className="relative h-52 sm:h-60 rounded-xl overflow-hidden bg-[#182333]">
                      <ResilientImage
                        src="/src/assets/images/showcase_pos_counter_1795030467222.jpg"
                        alt="Comptoir et prise de commande Resto’MAX"
                        className="w-full h-full object-cover"
                        fallbackTitle="Resto’MAX POS"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#111926]/85 via-[#111926]/20 to-transparent" />
                      <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-end justify-between gap-3 text-white">
                        <div>
                          <p className="text-xs font-medium text-slate-300">
                            {isEn ? 'Interactive Floor Preview' : 'Aperçu Salle Interactif'}
                          </p>
                          <p className="text-base font-bold mt-0.5">
                            {isEn
                              ? 'Select a table or add a round in real time'
                              : 'Sélectionnez une table ou ajoutez une tournée'}
                          </p>
                        </div>
                        <span className="font-mono text-xs text-[#FF8738] font-semibold tabular-nums shrink-0">
                          3 / 14 {isEn ? 'occupied' : 'occupées'}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                      {FLOOR_TABLES.map((tbl) => {
                        const selected = tbl.code === baseSelectedTable.code;
                        const extra = (extraDrinksByTable[tbl.code] || 0) * 2500;
                        return (
                          <button
                            key={tbl.code}
                            type="button"
                            onClick={() => setSelectedTableCode(tbl.code)}
                            className={`text-left p-3.5 rounded-xl border transition-all duration-150 cursor-pointer ${
                              selected
                                ? 'bg-[#182333] text-white border-[#182333]'
                                : 'bg-white text-[#182333] border-slate-200 hover:border-slate-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-mono text-sm font-bold">{tbl.code}</span>
                              <span
                                className={`text-[11px] tabular-nums ${
                                  selected ? 'text-slate-300' : 'text-[#526071]'
                                }`}
                              >
                                {tbl.guests} {isEn ? 'guests' : 'pers.'}
                              </span>
                            </div>
                            <p
                              className={`text-xs mt-1 truncate ${
                                selected ? 'text-slate-300' : 'text-[#526071]'
                              }`}
                            >
                              {tbl.zone}
                            </p>
                            <p
                              className={`font-mono text-xs font-semibold mt-2 tabular-nums ${
                                selected ? 'text-[#FF8738]' : 'text-[#182333]'
                              }`}
                            >
                              {(tbl.amount + extra).toLocaleString('fr-FR')} FCFA
                            </p>
                          </button>
                        );
                      })}
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="text-xs font-mono text-[#526071]">
                          {baseSelectedTable.code} · {baseSelectedTable.zone} ·{' '}
                          {isEn ? baseSelectedTable.statusEn : baseSelectedTable.statusFr}
                        </p>
                        <ul className="mt-2 space-y-1 text-sm text-[#182333]">
                          {(isEn ? baseSelectedTable.itemsEn : baseSelectedTable.itemsFr).map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                          {addedRounds > 0 && (
                            <li className="font-semibold text-[#0D9488]">
                              +{addedRounds}× {isEn ? 'Chilled hibiscus ginger (added live)' : 'Bissap gingembre (ajout direct)'}
                            </li>
                          )}
                        </ul>
                      </div>
                      <div className="sm:text-right shrink-0 border-t sm:border-t-0 pt-3 sm:pt-0 border-slate-100 space-y-2">
                        <div>
                          <p className="text-xs text-[#526071]">
                            {isEn ? 'Server-verified total' : 'Total validé serveur'}
                          </p>
                          <p className="font-mono text-xl font-extrabold text-[#182333] tabular-nums mt-0.5">
                            {computedTableAmount.toLocaleString('fr-FR')} FCFA
                          </p>
                        </div>
                        <div className="flex flex-wrap sm:justify-end gap-2">
                          <button
                            type="button"
                            onClick={addBissapToSelectedTable}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 hover:border-[#FF8738] text-xs font-semibold text-[#182333] transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5 text-[#FF8738]" />
                            <span>{isEn ? '+1 Drink' : '+1 Boisson'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setActiveChapter('kds')}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer"
                          >
                            <span>{isEn ? 'Kitchen' : 'Voir en cuisine'}</span>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  </motion.div>
                )}

                {activeChapter === 'kds' && (
                  <motion.div
                    key="kds"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-4"
                  >
                    <div className="relative h-52 sm:h-60 rounded-xl overflow-hidden bg-[#182333]">
                      <ResilientImage
                        src="/src/assets/images/kitchen_pass_service_1797162683974.jpg"
                        alt="Passe cuisine en plein service"
                        className="w-full h-full object-cover"
                        fallbackTitle="KDS Cuisine & Bar"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-[#111926]/85 via-[#111926]/20 to-transparent" />
                      <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-end justify-between gap-3 text-white">
                        <div>
                          <p className="text-xs font-medium text-slate-300">
                            {isEn ? 'Live Prep Queue' : 'File de préparation en direct'}
                          </p>
                          <p className="text-base font-bold mt-0.5">
                            {isEn
                              ? 'Switch station or mark a ticket ready'
                              : 'Basculez entre postes ou marquez un bon prêt'}
                          </p>
                        </div>
                        <div className="inline-flex rounded-lg bg-[#111926]/85 p-1 border border-white/15">
                          <button
                            type="button"
                            onClick={() => setKdsStation('kitchen')}
                            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                              kdsStation === 'kitchen'
                                ? 'bg-[#FF8738] text-white'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {isEn ? 'Hot Kitchen' : 'Cuisine chaude'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setKdsStation('bar')}
                            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                              kdsStation === 'bar'
                                ? 'bg-[#0D9488] text-white'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {isEn ? 'Bar & Drinks' : 'Bar & Boissons'}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {(kdsStation === 'kitchen'
                        ? [
                            {
                              id: 'CMD-104',
                              table: 'T04 · Baie',
                              elapsed: '07:42',
                              dish: isEn
                                ? '2× Grilled sea bass & attiéké'
                                : '2× Capitaine braisé & attiéké',
                              note: isEn ? 'Sauce on side' : 'Sauce piment à part',
                            },
                            {
                              id: 'CMD-106',
                              table: 'Click & Collect',
                              elapsed: '03:18',
                              dish: isEn
                                ? '1× Smoked chicken & alloco'
                                : '1× Poulet braisé & alloco',
                              note: isEn ? 'Pickup 19:45' : 'Retrait prévu 19:45',
                            },
                          ]
                        : [
                            {
                              id: 'BAR-209',
                              table: 'T01 · Terrasse',
                              elapsed: '01:55',
                              dish: isEn
                                ? `${3 + (extraDrinksByTable.T01 || 0)}× Chilled hibiscus ginger`
                                : `${3 + (extraDrinksByTable.T01 || 0)}× Bissap frais gingembre`,
                              note: isEn ? 'Extra ice' : 'Avec glaçons',
                            },
                            {
                              id: 'BAR-211',
                              table: 'T08 · Salon',
                              elapsed: '04:10',
                              dish: isEn
                                ? '2× Tamarind spritz'
                                : '2× Jus de tamarin menthe',
                              note: isEn ? 'Serve with starters' : 'À servir avec entrées',
                            },
                          ]
                      ).map((ticket) => {
                        const ready = kdsReadyIds.includes(ticket.id);
                        return (
                          <div
                            key={ticket.id}
                            className={`rounded-xl border p-4 transition-colors ${
                              ready
                                ? 'bg-[#0D9488]/8 border-[#0D9488]/30'
                                : 'bg-white border-slate-200'
                            }`}
                          >
                            <div className="flex items-center justify-between font-mono text-xs">
                              <span className="font-bold text-[#182333]">{ticket.id}</span>
                              <span
                                className={`tabular-nums font-semibold ${
                                  ready ? 'text-[#0D9488]' : 'text-[#FF8738]'
                                }`}
                              >
                                {ready ? (isEn ? 'READY' : 'PRÊT') : ticket.elapsed}
                              </span>
                            </div>
                            <p className="text-xs text-[#526071] mt-1">{ticket.table}</p>
                            <p className="text-sm font-semibold text-[#182333] mt-2">
                              {ticket.dish}
                            </p>
                            <p className="text-xs text-[#526071] mt-0.5">{ticket.note}</p>
                            <button
                              type="button"
                              onClick={() => toggleKdsReady(ticket.id)}
                              className={`mt-3 w-full py-2 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                                ready
                                  ? 'bg-[#0D9488] text-white'
                                  : 'bg-[#182333] hover:bg-[#0F172A] text-white'
                              }`}
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>
                                {ready
                                  ? isEn
                                    ? 'Waiter notified'
                                    : 'Serveur notifié'
                                  : isEn
                                    ? 'Mark dish ready'
                                    : 'Marquer prêt'}
                              </span>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </motion.div>
                )}

                {activeChapter === 'checkout' && (
                  <motion.div
                    key="checkout"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-4"
                  >
                    <div className="bg-[#182333] text-white rounded-xl p-5 sm:p-6 space-y-5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-mono text-xs text-slate-400">
                            Ticket T08 · {isEn ? '6 guests' : '6 couverts'}
                          </p>
                          <p className="text-2xl sm:text-3xl font-extrabold tabular-nums mt-1">
                            {baseCheckoutAmount.toLocaleString('fr-FR')} FCFA
                          </p>
                          <p className="text-xs text-slate-300 mt-1 tabular-nums">
                            {isEn
                              ? `Incl. 18% VAT (${Math.round((baseCheckoutAmount * 18) / 118).toLocaleString('fr-FR')} FCFA) · FNE ref ready`
                              : `Dont TVA 18 % (${Math.round((baseCheckoutAmount * 18) / 118).toLocaleString('fr-FR')} FCFA) · Référence FNE prête`}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              { id: 'full', label: isEn ? '100% Wave' : '100 % Wave' },
                              { id: 'mixed', label: isEn ? 'Cash + Wave' : 'Espèces + Wave' },
                              { id: 'split2', label: isEn ? 'Split ÷ 2' : 'Partager ÷ 2' },
                            ] as const
                          ).map((mode) => (
                            <button
                              key={mode.id}
                              type="button"
                              onClick={() => setSplitMode(mode.id)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                                splitMode === mode.id
                                  ? 'bg-[#FF8738] text-white'
                                  : 'bg-white/10 text-slate-300 hover:bg-white/15'
                              }`}
                            >
                              {mode.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div className="border-t border-white/10 pt-4 space-y-2.5 text-sm">
                        {splitMode === 'full' && (
                          <div className="flex items-center justify-between">
                            <span className="text-slate-300">Wave Mobile Money</span>
                            <span className="font-mono font-bold tabular-nums text-[#14B8A6]">
                              {baseCheckoutAmount.toLocaleString('fr-FR')} FCFA · {isEn ? 'Settled' : 'Réglé'}
                            </span>
                          </div>
                        )}
                        {splitMode === 'mixed' && (
                          <>
                            <div className="flex items-center justify-between">
                              <span className="text-slate-300">
                                {isEn ? 'Cash at counter' : 'Espèces au comptoir'}
                              </span>
                              <span className="font-mono font-bold tabular-nums">30 000 FCFA</span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-slate-300">Wave Mobile Money</span>
                              <span className="font-mono font-bold tabular-nums text-[#14B8A6]">
                                {(baseCheckoutAmount - 30000).toLocaleString('fr-FR')} FCFA
                              </span>
                            </div>
                          </>
                        )}
                        {splitMode === 'split2' && (
                          <>
                            <div className="flex items-center justify-between">
                              <span className="text-slate-300">
                                {isEn ? 'Guest 1 (Orange Money)' : 'Convive 1 (Orange Money)'}
                              </span>
                              <span className="font-mono font-bold tabular-nums">
                                {Math.round(baseCheckoutAmount / 2).toLocaleString('fr-FR')} FCFA
                              </span>
                            </div>
                            <div className="flex items-center justify-between">
                              <span className="text-slate-300">
                                {isEn ? 'Guest 2 (Visa Card)' : 'Convive 2 (Carte bancaire)'}
                              </span>
                              <span className="font-mono font-bold tabular-nums text-[#FF8738]">
                                {(baseCheckoutAmount - Math.round(baseCheckoutAmount / 2)).toLocaleString('fr-FR')} FCFA
                              </span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 p-4 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
                      <div>
                        <p className="text-[#526071]">{isEn ? 'Protection' : 'Sécurité'}</p>
                        <p className="font-semibold text-[#182333] mt-0.5">
                          {isEn ? 'Double-charge lock' : 'Verrou anti-doublon'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#526071]">{isEn ? 'Settlement' : 'Encaissement'}</p>
                        <p className="font-semibold text-[#182333] mt-0.5">
                          {isEn ? 'Direct merchant gateway' : 'Passerelle directe'}
                        </p>
                      </div>
                      <div>
                        <p className="text-[#526071]">{isEn ? 'Receipts' : 'Impression'}</p>
                        <p className="font-semibold text-[#182333] mt-0.5">
                          {isEn ? '80mm ESC/POS & PDF' : 'Ticket 80 mm & reçu PDF'}
                        </p>
                      </div>
                    </div>
                  </motion.div>
                )}

                {activeChapter === 'stocks' && (
                  <motion.div
                    key="stocks"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18 }}
                    className="space-y-4"
                  >
                    <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <Layers className="w-4 h-4 text-[#FF8738] shrink-0" />
                          <p className="text-sm font-bold text-[#182333] truncate">
                            {isEn
                              ? 'Ingredient Ledger (Auto-deducted)'
                              : 'État des matières premières (déduction auto)'}
                          </p>
                        </div>
                        <span className="font-mono text-xs text-[#526071] shrink-0">
                          {isEn ? 'Live recipe sync' : 'Fiches liées'}
                        </span>
                      </div>

                      <div className="divide-y divide-slate-100">
                        {[
                          {
                            name: isEn ? 'Fresh sea bass fillets' : 'Capitaine frais (filets)',
                            qty: '14,5 kg',
                            threshold: 'Min 5,0 kg',
                            cost: '3 400 FCFA / portion',
                            alert: false,
                          },
                          {
                            name: isEn ? 'Dried hibiscus calyces' : 'Fleurs de bissap séchées',
                            qty: '1,2 kg',
                            threshold: 'Min 2,0 kg',
                            cost: '280 FCFA / verre',
                            alert: true,
                          },
                          {
                            name: isEn ? 'Fermented cassava attiéké' : 'Attiéké frais (lots 1 kg)',
                            qty: '22 kg',
                            threshold: 'Min 8 kg',
                            cost: '450 FCFA / portion',
                            alert: false,
                          },
                        ].map((row) => (
                          <div
                            key={row.name}
                            className="py-3.5 flex items-center justify-between gap-4"
                          >
                            <div>
                              <p className="text-sm font-semibold text-[#182333]">{row.name}</p>
                              <p className="text-xs text-[#526071] mt-0.5 tabular-nums">
                                {row.cost} · {row.threshold}
                              </p>
                            </div>
                            <div className="text-right shrink-0">
                              <p
                                className={`font-mono text-sm font-bold tabular-nums ${
                                  row.alert ? 'text-[#E05252]' : 'text-[#0D9488]'
                                }`}
                              >
                                {row.qty}
                              </p>
                              <p className="text-[11px] text-[#526071]">
                                {row.alert
                                  ? isEn
                                    ? 'Below threshold'
                                    : 'Sous seuil critique'
                                  : isEn
                                    ? 'Healthy stock'
                                    : 'Stock conforme'}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-xl bg-[#182333] text-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <p className="text-xs text-slate-400">
                          {isEn ? 'Estimated daily gross margin' : 'Marge brute estimée du jour'}
                        </p>
                        <p className="text-2xl font-extrabold tabular-nums mt-1 text-[#14B8A6]">
                          68,4 % · 284 500 FCFA
                        </p>
                      </div>
                      <Link
                        to="/connexion"
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
                      >
                        <span>{t('marketing.previewOwnerCtaBtn')}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </Link>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
