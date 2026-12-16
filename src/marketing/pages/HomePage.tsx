import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowDown,
  ArrowRight,
  CalendarCheck,
  Minus,
  Plus,
  QrCode,
  ShieldCheck,
  ShoppingBag,
  Smartphone,
  Truck,
  WifiOff,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { MarketingLayout } from '../components/MarketingLayout';
import { InteractiveProductShowcase } from '../components/InteractiveProductShowcase';
import { PublicReservationModal } from '../components/PublicReservationModal';
import { ResilientImage } from '../../components/ResilientImage';

type GuestDishCategory = 'all' | 'mains' | 'drinks';
type HeroSceneId = 'dining' | 'qr' | 'pos' | 'kitchen';
type DailyVolumeId = 'small' | 'medium' | 'high';
type ChannelMixId = 'floor' | 'omnichannel';
type SectionId = 'workflow' | 'omnichannel' | 'impact' | 'terrain';

const GUEST_DISHES = [
  {
    id: 'capitaine',
    category: 'mains' as const,
    nameFr: 'Capitaine braisé & attiéké',
    nameEn: 'Grilled sea bass & attiéké',
    descFr: 'Marinade citron vert, oignons caramélisés et sauce tomate maison',
    descEn: 'Lime marinade, caramelized onions, house tomato relish',
    price: 8500,
    prep: '18 min',
    img: '/src/assets/images/dish_capitaine_attieke_1795030466633.jpg',
  },
  {
    id: 'poulet',
    category: 'mains' as const,
    nameFr: 'Poulet braisé au feu de bois',
    nameEn: 'Wood-fired smoked chicken',
    descFr: 'Alloco croustillant, condiments verts et jus réduit',
    descEn: 'Crispy plantains, green herb relish, savory jus',
    price: 7000,
    prep: '15 min',
    img: '/src/assets/images/dish_poulet_braise_1795030475827.jpg',
  },
  {
    id: 'bissap',
    category: 'drinks' as const,
    nameFr: 'Bissap signature au gingembre',
    nameEn: 'Signature ginger hibiscus',
    descFr: 'Infusion glacée de fleurs d’hibiscus, menthe fraîche',
    descEn: 'Chilled hibiscus flower infusion with fresh mint',
    price: 2500,
    prep: '3 min',
    img: '/src/assets/images/drink_bissap_signature_1795030467101.jpg',
  },
];

export function HomePage() {
  const { i18n, t } = useTranslation();
  const isEn = i18n.language.startsWith('en');
  const [searchParams] = useSearchParams();
  const [reservationOpen, setReservationOpen] = useState(false);
  const [heroScene, setHeroScene] = useState<HeroSceneId>('dining');
  const [heroPaused, setHeroPaused] = useState(false);
  const [activeSection, setActiveSection] = useState<SectionId>('workflow');
  const [dishFilter, setDishFilter] = useState<GuestDishCategory>('all');
  const [simCart, setSimCart] = useState<Record<string, number>>({ capitaine: 1 });
  const [dailyVolume, setDailyVolume] = useState<DailyVolumeId>('medium');
  const [channelMix, setChannelMix] = useState<ChannelMixId>('omnichannel');

  useEffect(() => {
    if (searchParams.get('reserver') === '1') {
      setReservationOpen(true);
    }
  }, [searchParams]);

  // Smooth auto-cycle across hero scenes until user selects or hovers
  useEffect(() => {
    if (heroPaused) return;
    const order: HeroSceneId[] = ['dining', 'qr', 'pos', 'kitchen'];
    const timer = window.setInterval(() => {
      setHeroScene((prev) => order[(order.indexOf(prev) + 1) % order.length]);
    }, 4500);
    return () => window.clearInterval(timer);
  }, [heroPaused]);

  // Track visible band for sticky quick-surf navigation bar
  useEffect(() => {
    const ids: SectionId[] = ['workflow', 'omnichannel', 'impact', 'terrain'];
    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
        if (visible?.target.id) {
          setActiveSection(visible.target.id as SectionId);
        }
      },
      { rootMargin: '-25% 0px -55% 0px', threshold: [0.1, 0.3] },
    );

    ids.forEach((id) => {
      const el = document.getElementById(id);
      if (el) observer.observe(el);
    });

    return () => observer.disconnect();
  }, []);

  const heroScenes: {
    id: HeroSceneId;
    label: string;
    eyebrow: string;
    title: string;
    meta: string;
    metricLabel: string;
    metricValue: string;
    img: string;
    alt: string;
  }[] = [
    {
      id: 'dining',
      label: isEn ? '01. Dining' : '01. Salle',
      eyebrow: t('marketing.landing.snapshotEyebrow'),
      title: t('marketing.landing.snapshotDish'),
      meta: `${t('marketing.landing.snapshotStation')} · ${t('marketing.landing.snapshotPaid')}`,
      metricLabel: isEn ? 'Active table' : 'Table active',
      metricValue: '42 500 FCFA',
      img: '/src/assets/images/editorial_abidjan_bistro_1797162683836.jpg',
      alt: t('marketing.heroImgAlt'),
    },
    {
      id: 'qr',
      label: isEn ? '02. QR Menu' : '02. Menu QR',
      eyebrow: isEn ? 'Self-service Table QR · Le Sillage' : 'Menu QR à table · Le Sillage',
      title: isEn
        ? 'Guests scan & order directly in 15 seconds'
        : 'Scannez, commandez en 15 s depuis votre table',
      meta: isEn
        ? 'No app download · Live menu synced to stock'
        : 'Sans téléchargement · Carte en direct sur les stocks',
      metricLabel: isEn ? 'QR Order' : 'Commande QR',
      metricValue: isEn ? 'Instant sync' : 'En direct',
      img: '/src/assets/images/qr_guest_scan_1797279798161.jpg',
      alt: isEn
        ? 'Guest scanning a tabletop QR code stand with a smartphone to browse the menu and order'
        : 'Cliente scannant le QR code posé sur sa table avec son smartphone pour commander',
    },
    {
      id: 'pos',
      label: isEn ? '03. POS' : '03. Caisse POS',
      eyebrow: isEn ? 'Counter · Split Wave + Cash' : 'Comptoir · Wave + Espèces',
      title: isEn ? 'Instant checkout without re-entry' : 'Encaissement rapide sans ressaisie',
      meta: isEn ? 'Server-verified totals · 80mm receipt' : 'Totaux vérifiés serveur · Ticket 80 mm',
      metricLabel: isEn ? 'Split settled' : 'Encaissement',
      metricValue: '76 000 FCFA',
      img: '/src/assets/images/showcase_pos_counter_1795030467222.jpg',
      alt: isEn ? 'POS counter service' : 'Comptoir et caisse POS Resto’MAX',
    },
    {
      id: 'kitchen',
      label: isEn ? '04. Kitchen' : '04. Cuisine',
      eyebrow: isEn ? 'Hot Pass · Synchronized Queue' : 'Passe Cuisine · File synchronisée',
      title: isEn ? 'Every ticket timed cleanly' : 'Chaque plat chronométré à la seconde',
      meta: isEn ? 'Auto-routed between kitchen & bar' : 'Routage automatique cuisine & bar',
      metricLabel: isEn ? 'Prep timer' : 'Temps passe',
      metricValue: '03 min 18 s',
      img: '/src/assets/images/kitchen_pass_service_1797162683974.jpg',
      alt: isEn ? 'Kitchen pass service' : 'Passe cuisine en service sur écran KDS',
    },
  ];

  const activeScene = heroScenes.find((s) => s.id === heroScene) || heroScenes[0];

  const visibleDishes =
    dishFilter === 'all'
      ? GUEST_DISHES
      : GUEST_DISHES.filter((d) => d.category === dishFilter);

  const adjustSimDish = (id: string, delta: number) => {
    setSimCart((prev) => {
      const nextQty = Math.max(0, (prev[id] || 0) + delta);
      return { ...prev, [id]: nextQty };
    });
  };

  const simItemCount = Object.values(simCart).reduce((acc, qty) => acc + qty, 0);
  const simTotalXof = GUEST_DISHES.reduce(
    (sum, dish) => sum + (simCart[dish.id] || 0) * dish.price,
    0,
  );

  const estimatorMetrics = (() => {
    const covers = dailyVolume === 'small' ? 35 : dailyVolume === 'medium' ? 85 : 180;
    const stations = channelMix === 'omnichannel' ? 4 : 2;
    const minutesSaved = Math.round(covers * (channelMix === 'omnichannel' ? 0.65 : 0.45));
    const planLabel =
      dailyVolume === 'small' && channelMix === 'floor'
        ? isEn
          ? 'Essentiel · Single room setup'
          : 'Formule Essentiel · Salle & Caisse'
        : dailyVolume === 'high'
          ? isEn
            ? 'Premium · Multi-station & FNE'
            : 'Formule Premium · Multi-postes & FNE'
          : isEn
            ? 'Pro · POS, KDS & QR Ordering'
            : 'Formule Pro · Caisse, KDS & Menu QR';
    return { covers, stations, minutesSaved, planLabel };
  })();

  const scrollToSection = (id: SectionId) => {
    setActiveSection(id);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const surfLinks: { id: SectionId; label: string }[] = [
    { id: 'workflow', label: isEn ? '01. Live Workflow' : '01. Parcours Salle → Caisse' },
    { id: 'omnichannel', label: isEn ? '02. QR & Delivery' : '02. Carte QR & Livraison' },
    { id: 'impact', label: isEn ? '03. Volume Estimator' : '03. Simulateur' },
    { id: 'terrain', label: isEn ? '04. Field Scenarios' : '04. Retours terrain' },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <MarketingLayout>
        {/* Band 1: High-Contrast Midnight Hero Stage */}
        <section className="bg-[#0F172A] text-white border-b border-white/10">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-12 lg:pt-14 lg:pb-16">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
              {/* Left Narrative Column */}
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-6 flex flex-col justify-center"
              >
                <p className="text-xs font-semibold text-[#14B8A6] mb-3">
                  {t('marketing.landing.heroKicker')}
                </p>

                <h1 className="text-[clamp(2.25rem,4.3vw,3.75rem)] font-extrabold text-white tracking-[-0.03em] leading-[1.06] text-balance">
                  {isEn ? (
                    <>
                      The <span className="text-[#FF8738]">next-generation</span> platform
                      built to run your restaurant with confidence.
                    </>
                  ) : (
                    <>
                      La plateforme <span className="text-[#FF8738]">nouvelle génération</span>{' '}
                      qui pilote votre restaurant en toute confiance.
                    </>
                  )}
                </h1>

                <p className="mt-5 text-base sm:text-[17px] text-slate-300 leading-[1.6] max-w-xl">
                  {t('marketing.landing.heroLead')}
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-5">
                  <Link
                    to="/inscription"
                    className="group inline-flex items-center gap-2.5 px-6 py-3.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white font-semibold text-sm transition-all duration-150 shadow-sm hover:-translate-y-0.5 whitespace-nowrap shrink-0"
                  >
                    <span>{t('marketing.landing.heroPrimaryCta')}</span>
                    <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => scrollToSection('workflow')}
                    className="inline-flex items-center gap-2 text-sm font-semibold text-slate-200 hover:text-[#FF8738] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span>{t('marketing.landing.heroSecondaryCta')}</span>
                    <ArrowDown className="w-4 h-4" />
                  </button>
                </div>

                {/* Compact 3-Point Proof Line */}
                <div className="mt-8 pt-6 border-t border-white/10 grid grid-cols-3 gap-4">
                  <div>
                    <p className="font-mono text-lg sm:text-xl font-extrabold text-white tabular-nums">
                      {isEn ? '6 roles' : '6 rôles'}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {isEn ? 'Room to owner' : 'Salle au gérant'}
                    </p>
                  </div>
                  <div>
                    <p className="font-mono text-lg sm:text-xl font-extrabold text-[#14B8A6] tabular-nums">
                      FCFA
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {isEn ? 'Wave, OM & Cash' : 'Wave, OM & Espèces'}
                    </p>
                  </div>
                  <div>
                    <p className="font-mono text-lg sm:text-xl font-extrabold text-[#FF8738] tabular-nums">
                      {isEn ? 'Offline' : 'Hors-ligne'}
                    </p>
                    <p className="text-xs text-slate-400 mt-0.5">
                      {isEn ? 'Zero lost tickets' : 'Zéro bon perdu'}
                    </p>
                  </div>
                </div>
              </motion.div>

              {/* Right Interactive Visual Stage (Auto-Cycles & Click-Switchable) */}
              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
                onMouseEnter={() => setHeroPaused(true)}
                onMouseLeave={() => setHeroPaused(false)}
                className="lg:col-span-6 flex flex-col"
              >
                <div className="relative h-[380px] sm:h-[440px] lg:h-[480px] rounded-2xl overflow-hidden bg-[#182333] border border-white/15 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.55)]">
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={activeScene.id}
                      initial={{ opacity: 0.55, scale: 1.02 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0.55 }}
                      transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute inset-0"
                    >
                      <ResilientImage
                        src={activeScene.img}
                        alt={activeScene.alt}
                        className="w-full h-full object-cover"
                        fallbackTitle={t('marketing.heroImgFallback')}
                      />
                    </motion.div>
                  </AnimatePresence>

                  <div className="absolute inset-0 bg-gradient-to-t from-[#0B111E] via-[#0B111E]/35 to-transparent pointer-events-none" />

                  <div className="absolute bottom-4 left-4 right-4 sm:bottom-5 sm:left-5 sm:right-5 space-y-3">
                    <div className="flex items-end justify-between gap-4 text-white">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#FF8738]">
                          {activeScene.eyebrow}
                        </p>
                        <p className="text-lg sm:text-xl font-bold tracking-tight mt-0.5 truncate">
                          {activeScene.title}
                        </p>
                        <p className="text-xs text-slate-300 mt-0.5 truncate">
                          {activeScene.meta}
                        </p>
                      </div>
                      <div className="hidden sm:block text-right shrink-0">
                        <p className="text-[11px] text-slate-400">{activeScene.metricLabel}</p>
                        <p className="font-mono text-base font-extrabold text-[#14B8A6] tabular-nums">
                          {activeScene.metricValue}
                        </p>
                      </div>
                    </div>

                    {/* Interactive Scene Switcher Inside Stage */}
                    <div
                      role="tablist"
                      aria-label={isEn ? 'Preview workspace stations' : 'Aperçu des postes'}
                      className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 p-1 rounded-xl bg-[#0F172A]/90 backdrop-blur-md border border-white/15"
                    >
                      {heroScenes.map((scene) => {
                        const active = scene.id === heroScene;
                        return (
                          <button
                            key={scene.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => {
                              setHeroPaused(true);
                              setHeroScene(scene.id);
                            }}
                            className={`py-2 px-2.5 rounded-lg text-xs font-semibold transition-colors duration-150 whitespace-nowrap truncate cursor-pointer ${
                              active
                                ? 'bg-[#FF8738] text-white'
                                : 'text-slate-300 hover:text-white hover:bg-white/10'
                            }`}
                          >
                            {scene.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </motion.div>
            </div>
          </div>
        </section>

        {/* Sticky Quick-Surf Section Bar & Direct Guest Shortcuts */}
        <div className="sticky top-16 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <nav
              aria-label={isEn ? 'Page sections' : 'Navigation rapide de la page'}
              className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs font-semibold"
            >
              {surfLinks.map((item) => {
                const isActive = activeSection === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => scrollToSection(item.id)}
                    className={`relative py-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      isActive
                        ? 'text-[#182333] after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-[#FF8738]'
                        : 'text-[#526071] hover:text-[#182333]'
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>

            {/* Direct Guest Actions (Preserves E2E Test Hooks) */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Link
                to="/commander"
                data-testid="open-click-collect-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F7FA] border border-slate-200 hover:border-[#FF8738] text-xs font-semibold text-[#182333] transition-colors whitespace-nowrap shrink-0"
              >
                <ShoppingBag className="w-3.5 h-3.5 text-[#C2410C]" />
                <span>{t('marketing.landing.guestClickCollect')}</span>
              </Link>

              <Link
                to="/commander?mode=delivery"
                data-testid="open-delivery-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F5F7FA] border border-slate-200 hover:border-[#0D9488] text-xs font-semibold text-[#182333] transition-colors whitespace-nowrap shrink-0"
              >
                <Truck className="w-3.5 h-3.5 text-[#0F766E]" />
                <span>{t('marketing.landing.guestDelivery')}</span>
              </Link>

              <button
                type="button"
                onClick={() => setReservationOpen(true)}
                data-testid="open-reservation-modal-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#182333] hover:bg-[#0F172A] text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <CalendarCheck className="w-3.5 h-3.5 text-[#FF8738]" />
                <span>{t('marketing.landing.guestReserve')}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Band 2: Interactive Connected 4-Station Service Flow */}
        <InteractiveProductShowcase />

        {/* Band 3: Dynamic Omnichannel Menu & Live Cart Preview */}
        <section id="omnichannel" className="bg-[#111926] text-white py-20 lg:py-24 scroll-mt-32">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-14 items-center">
              {/* Left Narrative */}
              <div className="lg:col-span-5 space-y-6">
                <p className="text-xs font-semibold text-[#FF8738]">
                  {t('marketing.landing.omnichannelEyebrow')}
                </p>
                <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight leading-[1.12] text-balance">
                  {t('marketing.landing.omnichannelTitle')}
                </h2>
                <p className="text-slate-300 text-base leading-relaxed">
                  {t('marketing.landing.omnichannelDesc')}
                </p>

                <div className="pt-2 space-y-4 border-t border-white/10">
                  <div className="flex items-start gap-3 pt-3">
                    <QrCode className="w-5 h-5 text-[#FF8738] shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-bold text-white">
                        {isEn ? 'Fixed Table QR Menu' : 'Menu QR fixe à table'}
                      </p>
                      <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                        {isEn
                          ? 'Guests order extra rounds directly from their seat without waiting.'
                          : 'Vos convives ajoutent boissons et desserts sans attendre la disponibilité du serveur.'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3">
                    <ShoppingBag className="w-5 h-5 text-[#14B8A6] shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-bold text-white">
                        {isEn ? 'Click & Collect & Local Delivery' : 'Click & Collect & Livraison'}
                      </p>
                      <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">
                        {isEn
                          ? 'Accept online orders settled directly to your restaurant account.'
                          : 'Recevez des commandes à emporter ou à livrer avec paiement Mobile Money direct.'}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="pt-2 flex flex-wrap items-center gap-5">
                  <Link
                    to="/q/sillage-table-01-v1"
                    className="group inline-flex items-center gap-2 px-5 py-3 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-sm font-semibold transition-all duration-150 whitespace-nowrap"
                  >
                    <span>{t('marketing.mod2Cta')}</span>
                    <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
                  </Link>
                  <Link
                    to="/commander"
                    className="text-sm font-semibold text-slate-200 hover:text-white underline underline-offset-4 whitespace-nowrap"
                  >
                    {isEn ? 'Open Click & Collect' : 'Voir le Click & Collect'}
                  </Link>
                </div>
              </div>

              {/* Right Interactive Guest Order Preview */}
              <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-12 gap-5 items-stretch">
                <div className="sm:col-span-5 rounded-2xl overflow-hidden bg-[#182333] border border-white/10 min-h-[260px]">
                  <ResilientImage
                    src="/src/assets/images/qr_table_terrace_1797162681080.jpg"
                    alt="Chevalet de table et boisson bissap en terrasse"
                    className="w-full h-full object-cover"
                    fallbackTitle="Menu QR Terrace"
                  />
                </div>

                <div className="sm:col-span-7 rounded-2xl bg-[#182333] border border-white/10 p-5 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between gap-2 pb-3 border-b border-white/10">
                      <div>
                        <p className="text-xs font-mono text-[#14B8A6]">
                          {isEn ? 'Table T01 · Terrace' : 'Table T01 · Terrasse'}
                        </p>
                        <p className="text-sm font-bold text-white mt-0.5">
                          Le Sillage Lagune
                        </p>
                      </div>
                      <div className="inline-flex rounded-lg bg-white/6 p-0.5 text-xs font-semibold">
                        {(
                          [
                            { id: 'all', label: isEn ? 'All' : 'Tout' },
                            { id: 'mains', label: isEn ? 'Mains' : 'Plats' },
                            { id: 'drinks', label: isEn ? 'Drinks' : 'Boissons' },
                          ] as const
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            onClick={() => setDishFilter(tab.id)}
                            className={`px-2.5 py-1 rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                              dishFilter === tab.id
                                ? 'bg-[#FF8738] text-white'
                                : 'text-slate-300 hover:text-white'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="mt-4 space-y-3">
                      {visibleDishes.map((dish) => {
                        const qty = simCart[dish.id] || 0;
                        return (
                          <div
                            key={dish.id}
                            className="flex items-center gap-3 p-2.5 rounded-xl bg-white/[0.04] border border-white/8"
                          >
                            <div className="w-14 h-14 rounded-lg overflow-hidden shrink-0 bg-[#111926]">
                              <ResilientImage
                                src={dish.img}
                                alt={isEn ? dish.nameEn : dish.nameFr}
                                className="w-full h-full object-cover"
                                fallbackTitle={dish.nameFr}
                              />
                            </div>
                            <div className="flex-1 min-w-0">
                              <p className="text-sm font-bold text-white truncate">
                                {isEn ? dish.nameEn : dish.nameFr}
                              </p>
                              <p className="text-xs text-slate-400 truncate mt-0.5">
                                {dish.prep} ·{' '}
                                <span className="font-mono font-semibold text-[#FF8738] tabular-nums">
                                  {dish.price.toLocaleString('fr-FR')} FCFA
                                </span>
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {qty > 0 && (
                                <button
                                  type="button"
                                  aria-label={isEn ? 'Remove one' : 'Retirer'}
                                  onClick={() => adjustSimDish(dish.id, -1)}
                                  className="w-7 h-7 rounded-md bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors cursor-pointer"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {qty > 0 && (
                                <span className="w-5 text-center font-mono text-xs font-bold tabular-nums text-white">
                                  {qty}
                                </span>
                              )}
                              <button
                                type="button"
                                aria-label={isEn ? 'Add to preview order' : 'Ajouter à la simulation'}
                                onClick={() => adjustSimDish(dish.id, 1)}
                                className="w-7 h-7 rounded-md bg-[#FF8738] hover:bg-[#F07322] text-white flex items-center justify-center transition-colors cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Interactive Cart Summary Bar */}
                  <div className="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-xs">
                      <p className="text-slate-400">
                        {simItemCount > 0
                          ? isEn
                            ? `${simItemCount} item(s) in preview`
                            : `${simItemCount} article(s) sélectionnés`
                          : isEn
                            ? 'Tap + to test live ordering'
                            : 'Cliquez sur + pour simuler une commande'}
                      </p>
                      <p className="font-mono text-sm font-bold text-white tabular-nums mt-0.5">
                        {simTotalXof.toLocaleString('fr-FR')} FCFA
                      </p>
                    </div>
                    <Link
                      to="/q/sillage-table-01-v1"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#14B8A6] hover:bg-[#0D9488] text-[#111926] font-bold text-xs transition-colors whitespace-nowrap shrink-0"
                    >
                      <span>{isEn ? 'Open live QR menu' : 'Ouvrir le menu QR réel'}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </Link>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Band 4: Interactive Service Estimator + Field Scenarios & Reliability */}
        <section id="impact" className="py-20 lg:py-24 bg-[#F5F7FA] scroll-mt-32">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-20">
            {/* Interactive Service Estimator */}
            <div className="bg-white rounded-2xl border border-slate-200 p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
              <div className="lg:col-span-6 space-y-5">
                <div>
                  <p className="text-xs font-semibold text-[#C2410C]">
                    {isEn ? 'Configuration sizing' : 'Dimensionnement rapide'}
                  </p>
                  <h2 className="text-2xl sm:text-3xl font-extrabold text-[#182333] tracking-tight mt-1 text-balance">
                    {isEn
                      ? 'Estimate your setup in two clicks'
                      : 'Configurez votre rythme de service en deux clics'}
                  </h2>
                </div>

                <div className="space-y-4">
                  <div>
                    <p className="text-xs font-semibold text-[#526071] mb-2">
                      {isEn ? 'Daily covers' : 'Couverts par jour'}
                    </p>
                    <div className="inline-flex flex-wrap gap-1.5 p-1 rounded-xl bg-[#F5F7FA] border border-slate-200">
                      {(
                        [
                          { id: 'small', label: isEn ? '20–50 / day' : '20–50 / jour' },
                          { id: 'medium', label: isEn ? '50–120 / day' : '50–120 / jour' },
                          { id: 'high', label: isEn ? '120+ / day' : '120+ / jour' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setDailyVolume(opt.id)}
                          className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                            dailyVolume === opt.id
                              ? 'bg-[#182333] text-white'
                              : 'text-[#526071] hover:text-[#182333]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <p className="text-xs font-semibold text-[#526071] mb-2">
                      {isEn ? 'Sales channels' : 'Canaux actifs'}
                    </p>
                    <div className="inline-flex flex-wrap gap-1.5 p-1 rounded-xl bg-[#F5F7FA] border border-slate-200">
                      {(
                        [
                          { id: 'floor', label: isEn ? 'Dining room + Counter' : 'Salle + Comptoir' },
                          { id: 'omnichannel', label: isEn ? 'Dining + QR + Delivery' : 'Salle + QR + Livraison' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setChannelMix(opt.id)}
                          className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                            channelMix === opt.id
                              ? 'bg-[#FF8738] text-white'
                              : 'text-[#526071] hover:text-[#182333]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="lg:col-span-6 bg-[#182333] text-white rounded-xl p-6 sm:p-8 flex flex-col justify-between gap-6">
                <div className="grid grid-cols-2 gap-6">
                  <div>
                    <p className="text-xs text-slate-400">
                      {isEn ? 'Daily rush time saved' : 'Temps gagné par jour'}
                    </p>
                    <p className="font-mono text-3xl font-extrabold text-[#FF8738] tabular-nums mt-1">
                      {estimatorMetrics.minutesSaved} min
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-400">
                      {isEn ? 'Synced stations' : 'Postes synchronisés'}
                    </p>
                    <p className="font-mono text-3xl font-extrabold text-[#14B8A6] tabular-nums mt-1">
                      {estimatorMetrics.stations} {isEn ? 'posts' : 'postes'}
                    </p>
                  </div>
                </div>

                <div className="pt-5 border-t border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                  <div>
                    <p className="text-xs text-slate-400">
                      {isEn ? 'Recommended plan' : 'Offre recommandée'}
                    </p>
                    <p className="text-sm font-bold text-white mt-0.5">
                      {estimatorMetrics.planLabel}
                    </p>
                  </div>
                  <Link
                    to="/tarifs"
                    className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-white hover:bg-slate-100 text-[#182333] text-xs font-bold transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>{t('marketing.pricingOffers')}</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </div>
            </div>

            {/* Field Scenarios & Zero-Hardware Deployment */}
            <div id="terrain" className="scroll-mt-32">
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-10 border-b border-slate-200">
                <div>
                  <h2 className="text-3xl font-extrabold text-[#182333] tracking-tight">
                    {t('marketing.landing.fieldVoicesTitle')}
                  </h2>
                  <p className="text-sm text-[#526071] mt-2 max-w-xl">
                    {t('marketing.landing.fieldVoicesNote')}
                  </p>
                </div>
                <Link
                  to="/demonstration"
                  className="inline-flex items-center gap-2 text-sm font-semibold text-[#182333] hover:text-[#C2410C] transition-colors whitespace-nowrap shrink-0"
                >
                  <span>{t('marketing.guidedDemo')}</span>
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>

              {/* Asymmetric 1 + 2 Editorial Quotes */}
              <div className="mt-12 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
                <div className="lg:col-span-6 lg:pr-8">
                  <blockquote className="font-display text-2xl sm:text-[26px] font-bold text-[#182333] leading-[1.35] tracking-tight">
                    {isEn
                      ? '“Before Resto’MAX, paper tickets were misplaced during peak hours. Now our kitchen sees every dish live with real prep timers.”'
                      : '« Avant Resto’MAX, les bons papier se perdaient aux heures de pointe. Désormais nos cuisiniers voient chaque plat en direct avec le temps d’attente. »'}
                  </blockquote>
                  <div className="mt-6 pt-5 border-t border-slate-200">
                    <p className="text-sm font-bold text-[#182333]">
                      Awa Touré · {isEn ? 'Demo Profile' : 'Scénario démo'}
                    </p>
                    <p className="text-xs text-[#526071] mt-0.5">
                      {isEn
                        ? 'Manager · Le Sillage Lagune, Abidjan'
                        : 'Gérante · Le Sillage Lagune, Abidjan'}
                    </p>
                  </div>
                </div>

                <div className="lg:col-span-6 divide-y divide-slate-200 border-y lg:border-t-0 border-slate-200">
                  <div className="py-6 lg:pt-0">
                    <p className="text-base text-[#182333] leading-relaxed">
                      {isEn
                        ? '“Clear permission separation between server, cashier, and manager gives us complete visibility across Wave and cash payments.”'
                        : '« La séparation entre les droits du serveur, du caissier et du manager nous donne une visibilité nette sur chaque encaissement Wave et espèces. »'}
                    </p>
                    <p className="mt-3 text-xs font-semibold text-[#526071]">
                      Jean-Marc Kouassi ({isEn ? 'Demo Profile' : 'Scénario démo'}) ·{' '}
                      {isEn
                        ? 'Floor Director, Brasserie Plateau'
                        : 'Directeur de salle · Brasserie fictive Plateau'}
                    </p>
                  </div>

                  <div className="py-6">
                    <p className="text-base text-[#182333] leading-relaxed">
                      {isEn
                        ? '“Guests scan the tabletop QR code on the terrace to order another round without waiting for a server.”'
                        : '« Les clients scannent le QR sur la terrasse sans attendre qu’un serveur se libère pour commander une boisson supplémentaire. »'}
                    </p>
                    <p className="mt-3 text-xs font-semibold text-[#526071]">
                      Fatoumata Coulibaly ({isEn ? 'Demo Profile' : 'Scénario démo'}) ·{' '}
                      {isEn
                        ? 'Founder, La Terrasse du Plateau'
                        : 'Fondatrice · La Terrasse du Plateau'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Quiet 3-column Hardware & Reliability Guarantees */}
              <div className="mt-14 pt-10 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-8">
                <div className="flex items-start gap-3.5">
                  <Smartphone className="w-5 h-5 text-[#C2410C] shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-[#182333]">
                      {isEn ? 'Works on existing hardware' : 'Compatible avec vos tablettes & PC'}
                    </h3>
                    <p className="text-xs text-[#526071] mt-1 leading-relaxed">
                      {isEn
                        ? 'Run POS and kitchen displays from any Android tablet, iPad, or desktop browser.'
                        : 'Aucune caisse propriétaire imposée : lancez le service sur tablette, PC ou mobile.'}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3.5">
                  <WifiOff className="w-5 h-5 text-[#0F766E] shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-[#182333]">
                      {isEn ? 'Offline POS queue' : 'Continuité en cas de coupure réseau'}
                    </h3>
                    <p className="text-xs text-[#526071] mt-1 leading-relaxed">
                      {isEn
                        ? 'Keep taking orders if Wi-Fi drops; queued tickets sync safely when online.'
                        : 'Continuez l’encaissement et la prise de commande même si la connexion flanche.'}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3.5">
                  <ShieldCheck className="w-5 h-5 text-[#182333] shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-bold text-[#182333]">
                      {isEn ? 'Server-verified accounting' : 'Calculs & totaux sécurisés serveur'}
                    </h3>
                    <p className="text-xs text-[#526071] mt-1 leading-relaxed">
                      {isEn
                        ? 'Every discount, VAT line, and cash register close is logged with full traceability.'
                        : 'Remises, TVA paramétrable et clôture de caisse tracées sans manipulation possible.'}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Closing Editorial CTA */}
        <section className="bg-[#182333] text-white py-20 lg:py-24 border-t border-white/10">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
            <div className="max-w-xl">
              <h2 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-balance">
                {t('marketing.landing.closingHeadline')}
              </h2>
              <p className="mt-3 text-slate-300 text-base leading-relaxed">
                {t('marketing.landing.closingDesc')}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-4 shrink-0">
              <Link
                to="/inscription"
                className="group inline-flex items-center gap-2 px-6 py-3.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white font-semibold text-sm transition-colors whitespace-nowrap"
              >
                <span>{t('marketing.ctaCreate')}</span>
                <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-0.5" />
              </Link>
              <Link
                to="/contact"
                className="px-6 py-3.5 rounded-lg border border-white/25 hover:bg-white/10 text-white font-semibold text-sm transition-colors whitespace-nowrap"
              >
                {t('marketing.ctaContact')}
              </Link>
            </div>
          </div>
        </section>

        <PublicReservationModal
          open={reservationOpen}
          onClose={() => setReservationOpen(false)}
        />
      </MarketingLayout>
    </MotionConfig>
  );
}
