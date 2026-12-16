import React, { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { Menu, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { BrandLogo } from '../../components/BrandLogo';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';

export function MarketingLayout({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation();
  const { pathname, hash } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    setMobileOpen(false);
    if (!hash) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, [pathname, hash]);

  const navLinkClass = ({ isActive }: { isActive: boolean }) =>
    `relative py-1.5 text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
      isActive
        ? 'text-[#182333] font-semibold after:absolute after:bottom-0 after:left-0 after:right-0 after:h-[2px] after:bg-[#FF8738]'
        : 'text-[#526071] hover:text-[#182333]'
    }`;

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FA] text-[#182333]">
      <header className="sticky top-0 z-40 bg-white/92 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line brand wordmark */}
          <Link
            to="/"
            className="whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF8738] rounded-md"
          >
            <BrandLogo theme="light" />
          </Link>

          {/* Zone 2: 5 concise single-line text nav links */}
          <nav
            aria-label={t('uiMenus.marketing.mainNavAria')}
            className="hidden md:flex items-center gap-7"
          >
            <NavLink to="/fonctionnalites" className={navLinkClass}>
              {t('nav.features')}
            </NavLink>
            <NavLink to="/tarifs" className={navLinkClass}>
              {t('nav.pricing')}
            </NavLink>
            <NavLink to="/demonstration" className={navLinkClass}>
              {t('nav.demo')}
            </NavLink>
            <NavLink to="/a-propos" className={navLinkClass}>
              {t('nav.about')}
            </NavLink>
            <NavLink to="/contact" className={navLinkClass}>
              {t('nav.contact')}
            </NavLink>
          </nav>

          {/* Zone 3: Language Switcher, Login link & Primary CTA */}
          <div className="hidden md:flex items-center gap-4 shrink-0">
            <LanguageSwitcher variant="light" />
            <Link
              to="/connexion"
              className="text-sm font-medium text-[#182333] hover:text-[#FF8738] transition-colors duration-150 whitespace-nowrap shrink-0"
            >
              {t('nav.login')}
            </Link>
            <Link
              to="/inscription"
              className="px-4 py-2 rounded-lg bg-[#182333] hover:bg-[#0F172A] text-white text-sm font-semibold transition-all duration-150 whitespace-nowrap shrink-0 shadow-xs hover:-translate-y-0.5"
            >
              {t('nav.tryApp')}
            </Link>
          </div>

          <div className="md:hidden flex items-center gap-2 shrink-0">
            <LanguageSwitcher variant="light" />
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#182333] hover:bg-slate-100 transition-colors cursor-pointer"
              aria-label={t('uiMenus.marketing.menuBtnAria')}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="md:hidden bg-white border-t border-slate-200 px-4 py-4 space-y-3">
            <nav className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm font-medium">
              <Link
                to="/fonctionnalites"
                onClick={() => setMobileOpen(false)}
                className="py-2.5 text-[#182333] whitespace-nowrap"
              >
                {t('nav.features')}
              </Link>
              <Link
                to="/tarifs"
                onClick={() => setMobileOpen(false)}
                className="py-2.5 text-[#182333] whitespace-nowrap"
              >
                {t('nav.pricing')}
              </Link>
              <Link
                to="/demonstration"
                onClick={() => setMobileOpen(false)}
                className="py-2.5 text-[#182333] whitespace-nowrap"
              >
                {t('nav.demo')}
              </Link>
              <Link
                to="/a-propos"
                onClick={() => setMobileOpen(false)}
                className="py-2.5 text-[#182333] whitespace-nowrap"
              >
                {t('nav.about')}
              </Link>
              <Link
                to="/contact"
                onClick={() => setMobileOpen(false)}
                className="py-2.5 text-[#182333] whitespace-nowrap"
              >
                {t('nav.contact')}
              </Link>
              <Link
                to="/faq"
                onClick={() => setMobileOpen(false)}
                className="py-2.5 text-[#182333] whitespace-nowrap"
              >
                {t('nav.faq')}
              </Link>
              <Link
                to="/commander"
                onClick={() => setMobileOpen(false)}
                className="py-2.5 font-semibold text-[#FF8738] whitespace-nowrap"
              >
                Click & Collect
              </Link>
              <Link
                to="/commander?mode=delivery"
                onClick={() => setMobileOpen(false)}
                className="py-2.5 font-semibold text-[#0D9488] whitespace-nowrap"
              >
                {t('uiMenus.marketing.delivery')}
              </Link>
            </nav>
            <div className="pt-3 border-t border-slate-200 grid grid-cols-2 gap-2.5">
              <Link
                to="/connexion"
                onClick={() => setMobileOpen(false)}
                className="text-center py-2.5 px-4 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-[#182333] whitespace-nowrap"
              >
                {t('nav.login')}
              </Link>
              <Link
                to="/inscription"
                onClick={() => setMobileOpen(false)}
                className="text-center py-2.5 px-4 rounded-lg bg-[#FF8738] text-white text-sm font-semibold whitespace-nowrap"
              >
                {t('nav.tryApp')}
              </Link>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="bg-[#111926] text-slate-300 border-t border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-10">
            <div className="md:col-span-5 space-y-4">
              <BrandLogo theme="dark" />
              <p className="text-sm text-slate-400 leading-relaxed max-w-sm">
                {t('marketing.footerDesc')}
              </p>
              <p className="text-xs font-mono text-slate-400 tracking-tight">
                {t('marketing.footerMeta')}
              </p>
            </div>

            <div className="md:col-span-2">
              <h3 className="text-xs font-semibold text-slate-400 mb-4">
                {t('marketing.productCol')}
              </h3>
              <ul className="space-y-2.5 text-sm text-slate-300">
                <li>
                  <Link to="/fonctionnalites" className="hover:text-white transition-colors">
                    {t('nav.features')}
                  </Link>
                </li>
                <li>
                  <Link to="/tarifs" className="hover:text-white transition-colors">
                    {t('marketing.pricingOffers')}
                  </Link>
                </li>
                <li>
                  <Link to="/demonstration" className="hover:text-white transition-colors">
                    {t('marketing.guidedDemo')}
                  </Link>
                </li>
                <li>
                  <Link to="/commander" className="hover:text-white transition-colors">
                    Click & Collect
                  </Link>
                </li>
                <li>
                  <Link to="/commander?mode=delivery" className="hover:text-white transition-colors">
                    {t('uiMenus.marketing.orderDelivery')}
                  </Link>
                </li>
                <li>
                  <Link to="/q/sillage-table-01-v1" className="hover:text-white transition-colors">
                    {t('marketing.testQrMenu')}
                  </Link>
                </li>
              </ul>
            </div>

            <div className="md:col-span-2">
              <h3 className="text-xs font-semibold text-slate-400 mb-4">
                {t('marketing.companyCol')}
              </h3>
              <ul className="space-y-2.5 text-sm text-slate-300">
                <li>
                  <Link to="/a-propos" className="hover:text-white transition-colors">
                    {t('nav.about')}
                  </Link>
                </li>
                <li>
                  <Link to="/faq" className="hover:text-white transition-colors">
                    {t('marketing.faqLong')}
                  </Link>
                </li>
                <li>
                  <Link to="/contact" className="hover:text-white transition-colors">
                    {t('marketing.salesContact')}
                  </Link>
                </li>
                <li>
                  <Link to="/connexion" className="hover:text-white transition-colors">
                    {t('marketing.saasAccess')}
                  </Link>
                </li>
              </ul>
            </div>

            <div className="md:col-span-3">
              <h3 className="text-xs font-semibold text-slate-400 mb-4">
                {t('marketing.legalCol')}
              </h3>
              <ul className="space-y-2.5 text-sm text-slate-300">
                <li>
                  <Link to="/mentions-legales" className="hover:text-white transition-colors">
                    {t('marketing.legalNotice')}
                  </Link>
                </li>
                <li>
                  <Link to="/confidentialite" className="hover:text-white transition-colors">
                    {t('marketing.privacy')}
                  </Link>
                </li>
                <li>
                  <Link to="/cgu" className="hover:text-white transition-colors">
                    {t('marketing.tos')}
                  </Link>
                </li>
                <li>
                  <Link to="/cgv" className="hover:text-white transition-colors">
                    {t('marketing.termsOfSale')}
                  </Link>
                </li>
                <li>
                  <Link to="/cookies" className="hover:text-white transition-colors">
                    {t('marketing.cookies')}
                  </Link>
                </li>
              </ul>
            </div>
          </div>

          <div className="mt-14 pt-8 border-t border-white/10 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-400">
            <p>{t('marketing.copyright', { year: new Date().getFullYear() })}</p>
            <p>{t('marketing.footerBottomMeta')}</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
