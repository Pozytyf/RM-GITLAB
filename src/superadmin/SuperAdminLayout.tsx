import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Megaphone,
  CreditCard,
  FileText,
  Gauge,
  LayoutDashboard,
  LifeBuoy,
  Receipt,
  Settings,
  Stethoscope,
  Store,
  Users,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useRestaurantTheme } from '../app/hooks/useRestaurantTheme';
import { AppShell, type NavItem } from '../components/AppShell';
import { apiFetch } from '../services/api';
import { useWebSocketRoom } from '../hooks/useWebSocket';
import { formatTimeFr } from '../utils/format';

const SUPERADMIN_NAV_DEF: Array<{
  to: string;
  labelKey: string;
  icon: NavItem['icon'];
  end?: boolean;
}> = [
  { to: '/superadmin', labelKey: 'nav.saOverview', icon: LayoutDashboard, end: true },
  { to: '/superadmin/restaurants', labelKey: 'nav.saRestaurants', icon: Store },
  { to: '/superadmin/subscriptions', labelKey: 'nav.saSubscriptions', icon: CreditCard },
  { to: '/superadmin/billing', labelKey: 'nav.saBilling', icon: Receipt },
  { to: '/superadmin/users', labelKey: 'nav.saUsers', icon: Users },
  { to: '/superadmin/support', labelKey: 'nav.saSupport', icon: LifeBuoy },
  { to: '/superadmin/audit', labelKey: 'nav.saAudit', icon: FileText },
  { to: '/superadmin/observability', labelKey: 'nav.saObservability', icon: Gauge },
  { to: '/superadmin/diagnostic', labelKey: 'nav.saDiagnostic', icon: Stethoscope },
  { to: '/superadmin/settings', labelKey: 'nav.saSettings', icon: Settings },
];

export function SuperAdminLayout({
  title,
  actions,
  onRealtimeEvent,
  children,
}: {
  title: string;
  actions?: React.ReactNode;
  onRealtimeEvent?: (eventType: string) => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { theme, toggleTheme } = useRestaurantTheme();
  const [alerts, setAlerts] = useState<
    Array<{ id: string; text: string; time: string }>
  >([]);
  const [platformNotice, setPlatformNotice] = useState<{
    maintenance: boolean;
    announcement: string;
  }>({ maintenance: false, announcement: '' });

  useEffect(() => {
    apiFetch<{ settings: Record<string, string> }>('/api/public/settings')
      .then((res) => {
        setPlatformNotice({
          maintenance: res.settings?.maintenance_mode === 'true',
          announcement: (res.settings?.platform_announcement || '').trim(),
        });
      })
      .catch((err) => {
        console.warn('[SuperAdminLayout] Failed to load public settings:', err);
      });
  }, []);

  const handleWs = useCallback(
    (msg: { type: string; timestamp?: string }) => {
      if (msg.type === 'connection:ready') return;
      setAlerts((prev) => [
        {
          id: `${Date.now()}`,
          text: t('alerts.platformEvent', { type: msg.type }),
          time: msg.timestamp ? formatTimeFr(msg.timestamp) : t('alerts.justNow'),
        },
        ...prev.slice(0, 10),
      ]);
      if (onRealtimeEvent) onRealtimeEvent(msg.type);
    },
    [onRealtimeEvent, t],
  );

  useWebSocketRoom('superadmin', handleWs);

  const navItems: NavItem[] = SUPERADMIN_NAV_DEF.map((item) => ({
    to: item.to,
    label: t(item.labelKey),
    icon: item.icon,
    end: item.end,
  }));

  return (
    <AppShell
      title={title}
      breadcrumb={t('superadmin.breadcrumb')}
      navItems={navItems}
      alerts={alerts}
      themeToggle={{ theme, onToggle: toggleTheme }}
      actions={
        actions || (
          <span className="hidden sm:inline-flex items-center gap-1.5 text-xs font-semibold text-[#14B8A6] whitespace-nowrap shrink-0">
            <Activity className="w-3.5 h-3.5" />
            <span>{t('superadmin.platformOperational')}</span>
          </span>
        )
      }
    >
      <div className="space-y-4">
        {(platformNotice.maintenance || platformNotice.announcement) && (
          <div className="rounded-xl border border-[var(--rm-border)] bg-[var(--rm-surface)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0">
              {platformNotice.maintenance ? (
                <AlertTriangle className="w-4 h-4 text-[#E5A32A] shrink-0" />
              ) : (
                <Megaphone className="w-4 h-4 text-[#FF8738] shrink-0" />
              )}
              <span className="font-semibold text-[var(--rm-ink)] truncate">
                {platformNotice.maintenance
                  ? t('uiMenus.superadmin.maintenanceActive')
                  : t('uiMenus.superadmin.platformAnnouncement')}
              </span>
              {platformNotice.announcement && (
                <>
                  <span className="text-[var(--rm-ink-muted)]">·</span>
                  <span className="text-[var(--rm-ink-muted)] truncate">
                    {platformNotice.announcement}
                  </span>
                </>
              )}
            </div>
          </div>
        )}
        {children}
      </div>
    </AppShell>
  );
}
