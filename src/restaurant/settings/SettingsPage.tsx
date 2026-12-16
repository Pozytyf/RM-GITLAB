import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Settings, Sparkles, Stethoscope } from 'lucide-react';
import { RestaurantLayout } from '../RestaurantLayout';
import { apiFetch } from '../../services/api';
import { useToast } from '../../components/Toast';
import { LoadErrorBanner } from '../../components/LoadErrorBanner';
import { SystemDiagnosticPanel } from '../../components/SystemDiagnosticPanel';
import { SubscriptionPage } from '../subscription/SubscriptionPage';
import { formatFcfa } from '../../utils/format';
import type { ThermalPrintResponse } from '../../utils/thermalPrint';
import type { PrinterSettings, Restaurant } from '../../types';
import {
  DEFAULT_PRINTER,
  type BillingCycle,
  type PaymentGatewayKeysInput,
  type SubPayMethod,
  type SubscriptionPortalData,
  type SubscriptionSummary,
  type SupportTicketRow,
  type TicketFormState,
  type WhatsappLogRow,
} from './settingsTypes';
import {
  GeneralProfileSection,
  ReservationAndStockPolicySection,
} from './GeneralAndReservationSettingsSection';
import { PaymentsAndWhatsappSettingsSection } from './PaymentsAndWhatsappSettingsSection';
import { PrinterEscposSettingsSection } from './PrinterEscposSettingsSection';
import { DeliveryAndClickCollectSettingsSection } from './DeliveryAndClickCollectSettingsSection';
import { SubscriptionAndSupportSidebar } from './SubscriptionAndSupportSidebar';
import { AuditChainSettingsSection } from './AuditChainSettingsSection';
import { useAuth } from '../../app/providers/AuthProvider';

export type SettingsHubTab = 'general' | 'subscription' | 'diagnostic';

function resolveSettingsTab(
  candidate: string | null | undefined,
): SettingsHubTab {
  if (candidate === 'subscription') return 'subscription';
  if (candidate === 'diagnostic') return 'diagnostic';
  return 'general';
}

export function SettingsPage({
  defaultTab = 'general',
}: {
  defaultTab?: SettingsHubTab;
}) {
  const { t } = useTranslation();
  const { notify } = useToast();
  const { can, refreshUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const [activeTab, setActiveTab] = useState<SettingsHubTab>(() =>
    resolveSettingsTab(searchParams.get('tab') || defaultTab),
  );

  useEffect(() => {
    setActiveTab(resolveSettingsTab(searchParams.get('tab') || defaultTab));
  }, [defaultTab, searchParams]);

  const handleSelectTab = (next: SettingsHubTab) => {
    setActiveTab(next);
    setSearchParams({ tab: next }, { replace: true });
  };

  const canReadAudit = can('audit:read');
  const [resto, setResto] = useState<Restaurant | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [printer, setPrinter] = useState<PrinterSettings>(DEFAULT_PRINTER);
  const [sub, setSub] = useState<SubscriptionSummary | null>(null);
  const [subPortal, setSubPortal] = useState<SubscriptionPortalData | null>(
    null,
  );
  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('MONTHLY');
  const [subPayMethod, setSubPayMethod] = useState<SubPayMethod>('WAVE');
  const [checkingOutSub, setCheckingOutSub] = useState(false);

  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [whatsappTokenInput, setWhatsappTokenInput] = useState('');
  const [whatsappLogs, setWhatsappLogs] = useState<WhatsappLogRow[]>([]);

  const [paymentKeys, setPaymentKeys] = useState<PaymentGatewayKeysInput>({
    paymentPublicKey: '',
    paymentSecretKey: '',
    paymentWebhookSecret: '',
  });
  const [ticketForm, setTicketForm] = useState<TicketFormState>({
    subject: '',
    category: 'Technique',
    priority: 'MEDIUM',
    message: '',
  });
  const [testingPrint, setTestingPrint] = useState(false);
  const [testPreview, setTestPreview] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoadError(null);
    Promise.all([
      apiFetch<{ restaurant: Restaurant; subscription: SubscriptionSummary | null }>(
        '/api/restaurant/settings',
      ),
      apiFetch<{ tickets: SupportTicketRow[] }>('/api/restaurant/tickets'),
      apiFetch<SubscriptionPortalData>('/api/restaurant/subscription').catch(
        (subErr) => {
          console.warn('[Settings] Portail abonnement indisponible:', subErr);
          return null;
        },
      ),
      apiFetch<{ logs: WhatsappLogRow[] }>('/api/restaurant/whatsapp/logs').catch(
        (waErr) => {
          console.warn('[Settings] Journaux WhatsApp indisponibles:', waErr);
          return { logs: [] as WhatsappLogRow[] };
        },
      ),
    ])
      .then(([s, tk, portal, wa]) => {
        setResto(s.restaurant);
        setPaymentKeys((prev) => ({
          ...prev,
          paymentPublicKey: s.restaurant.paymentPublicKey || '',
        }));
        setPrinter({
          ...DEFAULT_PRINTER,
          ...(s.restaurant.printerSettings || {}),
        });
        setSub(s.subscription);
        setTickets(tk.tickets);
        setWhatsappLogs(wa.logs);
        if (portal) {
          setSubPortal(portal);
          setBillingCycle(portal.currentSubscription?.billingCycle || 'MONTHLY');
          setSelectedPlanId(
            (prev) =>
              prev ||
              portal.currentSubscription?.planId ||
              portal.plans[0]?.id ||
              '',
          );
        }
      })
      .catch((err) => {
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Erreur lors du chargement des paramètres.',
        );
      });
  }, []);

  useEffect(() => {
    if (activeTab === 'general') {
      load();
    }
  }, [activeTab, load]);

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resto) return;
    try {
      await apiFetch('/api/restaurant/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          name: resto.name,
          logoUrl: resto.logoUrl ?? null,
          phone: resto.phone,
          address: resto.address,
          city: resto.city,
          openingHours: resto.openingHours,
          taxRatePercent: resto.taxRatePercent,
          paymentMode: resto.paymentMode,
          paymentProvider: resto.paymentProvider || 'UNIVERSAL_API',
          paymentGatewayUrl: resto.paymentGatewayUrl || '',
          printerSettings: printer,
          whatsappEnabled: Boolean(resto.whatsappEnabled),
          whatsappPhoneNumberId: resto.whatsappPhoneNumberId || '',
          ...(whatsappTokenInput.trim()
            ? { whatsappAccessToken: whatsappTokenInput.trim() }
            : {}),
          storefrontEnabled: resto.storefrontEnabled ?? true,
          deliveryEnabled: resto.deliveryEnabled ?? true,
          latitude:
            resto.latitude !== undefined && resto.latitude !== null
              ? Number(resto.latitude)
              : null,
          longitude:
            resto.longitude !== undefined && resto.longitude !== null
              ? Number(resto.longitude)
              : null,
          deliveryBaseFeeXof: Math.max(
            0,
            Number(resto.deliveryBaseFeeXof ?? 1000),
          ),
          deliveryPerKmXof: Math.max(0, Number(resto.deliveryPerKmXof ?? 300)),
          deliveryMaxKm: Math.max(1, Number(resto.deliveryMaxKm ?? 25)),
          deliveryZones: resto.deliveryZones || [],
          pickupSlots: resto.pickupSlots || [],
          loyaltyEnabled: resto.loyaltyEnabled ?? true,
          loyaltyPointsPer1000Xof: Number(resto.loyaltyPointsPer1000Xof ?? 10),
          loyaltyXofPerPoint: Number(resto.loyaltyXofPerPoint ?? 25),
          reservationEnabled: resto.reservationEnabled ?? true,
          reservationDepositXof: Math.max(
            0,
            Number(resto.reservationDepositXof ?? 5000),
          ),
          reservationConditions: resto.reservationConditions || '',
          stockOutPolicy: resto.stockOutPolicy || 'ALLOW_NEGATIVE',
          paymentPublicKey: paymentKeys.paymentPublicKey,
          ...(paymentKeys.paymentSecretKey.trim()
            ? { paymentSecretKey: paymentKeys.paymentSecretKey.trim() }
            : {}),
          ...(paymentKeys.paymentWebhookSecret.trim()
            ? { paymentWebhookSecret: paymentKeys.paymentWebhookSecret.trim() }
            : {}),
        }),
      });
      notify(t('settings.savedToast'), 'success');
      setPaymentKeys((prev) => ({
        ...prev,
        paymentSecretKey: '',
        paymentWebhookSecret: '',
      }));
      setWhatsappTokenInput('');
      await refreshUser();
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const handleCheckoutSubscription = async () => {
    if (!selectedPlanId) return;
    setCheckingOutSub(true);
    try {
      const res = await apiFetch<{
        invoiceNumber: string;
        planName: string;
        amountXof: number;
      }>('/api/restaurant/subscription/checkout', {
        method: 'POST',
        body: JSON.stringify({
          planId: selectedPlanId,
          billingCycle,
          paymentMethod: subPayMethod,
        }),
      });
      notify(
        `Abonnement ${res.planName} activé — Facture ${res.invoiceNumber} (${formatFcfa(res.amountXof)}) réglée.`,
        'success',
      );
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    } finally {
      setCheckingOutSub(false);
    }
  };

  const handleTestPrinter = async () => {
    if (!resto) return;
    setTestingPrint(true);
    try {
      await apiFetch('/api/restaurant/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          printerSettings: printer,
        }),
      });
      const res = await apiFetch<ThermalPrintResponse>(
        '/api/restaurant/print/escpos',
        {
          method: 'POST',
          body: JSON.stringify({
            kind: 'RECEIPT',
            orderNumber: 'TEST-ESCPOS',
            totalXof: 12500,
            paidAmountXof: 12500,
            paymentMethod: 'WAVE',
            paymentReference: 'TEST-PRINTER-OK',
            items: [
              {
                name: 'Poisson Braisé Lagune',
                quantity: 1,
                lineTotalXof: 9500,
              },
              {
                name: 'Bissap Frais',
                quantity: 2,
                lineTotalXof: 3000,
              },
            ],
          }),
        },
      );
      setTestPreview(res.previewText);
      if (
        res.mode === 'NETWORK_ESCPOS' &&
        res.networkResult &&
        !res.networkResult.ok
      ) {
        notify(res.networkResult.error || t('pos.thermalPrintError'), 'info');
      } else {
        notify(t('settings.testPrinterOk', { mode: res.mode }), 'success');
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : t('pos.thermalPrintError'),
        'error',
      );
    } finally {
      setTestingPrint(false);
    }
  };

  const createTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/restaurant/tickets', {
        method: 'POST',
        body: JSON.stringify(ticketForm),
      });
      notify(t('settings.ticketSentToast'), 'success');
      setTicketForm({
        subject: '',
        category: 'Technique',
        priority: 'MEDIUM',
        message: '',
      });
      load();
    } catch (err) {
      notify(err instanceof Error ? err.message : t('menu.errorGeneric'), 'error');
    }
  };

  const pageTitle =
    activeTab === 'subscription'
      ? t('nav.subscription')
      : activeTab === 'diagnostic'
        ? t('diagnostic.ownerPageTitle')
        : t('pages.settingsTitle');

  return (
    <RestaurantLayout title={pageTitle}>
      <div className="space-y-6">
        <div
          data-testid="settings-hub-tabs"
          className="inline-flex flex-wrap p-1 rounded-xl bg-[var(--rm-surface)] border border-[var(--rm-border)] gap-1"
        >
          <button
            type="button"
            data-testid="settings-tab-general"
            onClick={() => handleSelectTab('general')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'general'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>{t('uiMenus.settingsTabs.general')}</span>
          </button>
          <button
            type="button"
            data-testid="settings-tab-subscription"
            onClick={() => handleSelectTab('subscription')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'subscription'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t('uiMenus.settingsTabs.subscription')}</span>
          </button>
          <button
            type="button"
            data-testid="settings-tab-diagnostic"
            onClick={() => handleSelectTab('diagnostic')}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
              activeTab === 'diagnostic'
                ? 'bg-[#182333] dark:bg-[#FF8738] text-white'
                : 'text-[var(--rm-ink-muted)] hover:text-[var(--rm-ink)]'
            }`}
          >
            <Stethoscope className="w-3.5 h-3.5" />
            <span>{t('uiMenus.settingsTabs.diagnostic')}</span>
          </button>
        </div>

        {activeTab === 'general' && (
          <>
            {loadError && (
              <LoadErrorBanner
                message={loadError}
                onRetry={load}
                className="mb-5"
              />
            )}
            {resto && (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                <form
                  onSubmit={saveSettings}
                  className="lg:col-span-7 bg-[var(--rm-surface)] rounded-xl border border-[var(--rm-border)] p-6 space-y-5"
                >
                  <GeneralProfileSection resto={resto} onChangeResto={setResto} />

                  <PaymentsAndWhatsappSettingsSection
                    resto={resto}
                    onChangeResto={setResto}
                    paymentKeys={paymentKeys}
                    onChangePaymentKeys={setPaymentKeys}
                    whatsappTokenInput={whatsappTokenInput}
                    onChangeWhatsappTokenInput={setWhatsappTokenInput}
                  />

                  <PrinterEscposSettingsSection
                    printer={printer}
                    onChangePrinter={setPrinter}
                    testingPrint={testingPrint}
                    testPreview={testPreview}
                    onTestPrinter={() => void handleTestPrinter()}
                  />

                  <DeliveryAndClickCollectSettingsSection
                    resto={resto}
                    onChangeResto={setResto}
                  />

                  <ReservationAndStockPolicySection
                    resto={resto}
                    onChangeResto={setResto}
                  />

                  <button
                    type="submit"
                    className="px-5 py-2.5 rounded-lg bg-[#FF8738] hover:bg-[#F07322] text-white text-xs font-semibold cursor-pointer"
                  >
                    {t('settings.saveSettingsBtn')}
                  </button>
                </form>

                <SubscriptionAndSupportSidebar
                  sub={sub}
                  subPortal={subPortal}
                  selectedPlanId={selectedPlanId}
                  onSelectPlanId={setSelectedPlanId}
                  billingCycle={billingCycle}
                  onChangeBillingCycle={setBillingCycle}
                  subPayMethod={subPayMethod}
                  onChangeSubPayMethod={setSubPayMethod}
                  checkingOutSub={checkingOutSub}
                  onCheckoutSubscription={() => void handleCheckoutSubscription()}
                  whatsappLogs={whatsappLogs}
                  tickets={tickets}
                  ticketForm={ticketForm}
                  onChangeTicketForm={setTicketForm}
                  onCreateTicket={createTicket}
                />
              </div>
            )}
            {resto && canReadAudit && <AuditChainSettingsSection />}
          </>
        )}

        {activeTab === 'subscription' && <SubscriptionPage embedded />}

        {activeTab === 'diagnostic' && <SystemDiagnosticPanel mode="OWNER" />}
      </div>
    </RestaurantLayout>
  );
}
