import React, { useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CreditCard, FileText, Home, Leaf, LogOut, MapPin, Menu, ShieldCheck, Sprout, User, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { LanguageSwitcher } from './LanguageSwitcher';

function WalnutCrest({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="url(#kgnCrestGrad)" />
      <path
        d="M20 8C14.5 11.2 12 16 12 20.5C12 25.5 15.6 29.5 20 31.2C24.4 29.5 28 25.5 28 20.5C28 16 25.5 11.2 20 8Z"
        stroke="#0B2618"
        strokeWidth="1.8"
        fill="#F6F3EA"
        fillOpacity="0.92"
      />
      <path d="M20 11.5V29.5" stroke="#0B2618" strokeWidth="1.6" strokeLinecap="round" />
      <path d="M20 17.5C17.8 16.5 16.2 15.2 15.3 13.8" stroke="#0B2618" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M20 22.5C22.4 21.3 24 19.8 24.8 18.2" stroke="#0B2618" strokeWidth="1.4" strokeLinecap="round" />
      <defs>
        <linearGradient id="kgnCrestGrad" x1="0" y1="0" x2="40" y2="40" gradientUnits="userSpaceOnUse">
          <stop stopColor="#DFC085" />
          <stop offset="1" stopColor="#B88E46" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function CustomerLayout() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navLinks = user
    ? [
        { to: '/account', label: t('nav.account') },
        { to: '/plants', label: t('nav.plants') },
        { to: '/booking/checkout', label: t('nav.bookNow') },
        { to: '/policies', label: t('nav.policies') },
        { to: '/contact', label: t('nav.contact') },
      ]
    : [
        { to: '/', label: t('nav.home') },
        { to: '/plants', label: t('nav.plants') },
        { to: '/booking/checkout', label: t('nav.bookNow') },
        { to: '/policies', label: t('nav.policies') },
        { to: '/contact', label: t('nav.contact') },
      ];

  const brandHref = user ? (user.isStaff ? '/admin' : '/account') : '/';

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F3EA] text-[#17231C] pb-16 md:pb-0">
      {/* Heritage Origin Strip */}
      <div className="bg-[#081F13] text-[#E6DFC8]/85 text-[11px] border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-8 flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5 truncate">
            <MapPin className="w-3 h-3 text-[#C69D58] shrink-0" />
            <span className="truncate">Kishtwar, Jammu &amp; Kashmir • High-Altitude Grafted Walnut Nursery</span>
          </span>
          <span className="hidden sm:inline text-[#C69D58] font-medium tracking-wide">
            10% Advance Reservation • Dec–Jan Dispatch
          </span>
        </div>
      </div>

      <header className="sticky top-0 z-30 bg-[#0E3320]/95 backdrop-blur-md text-white border-b border-white/10 shadow-xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4 min-w-0">
          <Link to={brandHref} className="flex items-center gap-2 sm:gap-3 group min-w-0">
            <WalnutCrest className="w-8 h-8 sm:w-9 sm:h-9 shrink-0 transition-transform duration-200 group-hover:scale-[1.03]" />
            <div className="leading-tight min-w-0">
              <span className="block font-display font-bold text-xs sm:text-lg tracking-tight text-[#FDFCF8] truncate">
                {t('brand')}
              </span>
              <span className="hidden sm:block text-[11px] text-[#C69D58] font-medium tracking-wide truncate">
                {t('brandSub')}
              </span>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-1 text-sm">
            {navLinks.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`relative px-3.5 py-2 rounded-lg transition-colors ${
                    active
                      ? 'text-[#DFC085] font-semibold'
                      : 'text-white/80 hover:text-white hover:bg-white/[0.07]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-3.5 -bottom-[13px] h-[2px] bg-[#C69D58] rounded-full" />
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <LanguageSwitcher />

            {user ? (
              <>
                {user.isStaff && (
                  <Link
                    to="/admin"
                    className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#C69D58] text-[#0B2618] text-xs font-bold hover:bg-[#d6b273] transition-colors active:scale-[0.98]"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t('nav.admin')}</span>
                  </Link>
                )}
                <Link
                  to="/account/profile"
                  className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-white/12 hover:bg-white/20 text-xs sm:text-sm font-semibold transition-colors"
                >
                  <User className="w-4 h-4" />
                  <span className="hidden sm:inline">My Profile</span>
                </Link>
                <button
                  type="button"
                  onClick={logout}
                  className="p-1.5 sm:p-2 rounded-lg hover:bg-white/15 text-white/80 hover:text-white transition-colors"
                  title={t('nav.logout')}
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </>
            ) : (
              <div className="flex items-center gap-1.5 sm:gap-2">
                <Link
                  to="/login"
                  className="px-2 sm:px-3.5 py-1.5 rounded-lg text-[11px] sm:text-sm font-medium text-white/90 hover:bg-white/10 transition-colors whitespace-nowrap"
                >
                  {t('nav.login')}
                </Link>
                <Link
                  to="/register"
                  className="px-2.5 sm:px-3.5 py-1.5 rounded-lg bg-[#C69D58] text-[#0B2618] text-[11px] sm:text-sm font-bold hover:bg-[#d6b273] transition-colors shadow-xs active:scale-[0.98] whitespace-nowrap"
                >
                  {t('nav.register')}
                </Link>
              </div>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((o) => !o)}
              aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={mobileMenuOpen}
              className="md:hidden p-1.5 rounded-lg hover:bg-white/10 text-white"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>
          </div>
        </div>
        {mobileMenuOpen && (
          <div className="md:hidden border-t border-white/10 bg-[#0B2618] px-4 py-3 space-y-1 text-sm">
            {navLinks.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileMenuOpen(false)}
                  className={`block px-3 py-2 rounded-lg ${
                    active ? 'bg-white/15 text-[#DFC085] font-semibold' : 'text-white/85 hover:bg-white/10'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        )}
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="bg-[#0B2216] text-white/80 py-12 mt-16 border-t border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-4 gap-8 text-sm">
          <div className="md:col-span-2 space-y-3">
            <div className="flex items-center gap-3 text-white font-display font-bold text-lg">
              <WalnutCrest className="w-8 h-8" />
              <span>{t('brand')}</span>
            </div>
            <p className="text-white/70 max-w-md leading-relaxed text-sm">{t('tagline')}</p>
            <p className="text-xs text-[#C69D58]/90 pt-1 font-medium">
              {t('footer.rulesLine')}
            </p>
          </div>
          <div className="space-y-2.5">
            <p className="font-semibold text-white text-xs uppercase tracking-wider">{t('footer.platform')}</p>
            <Link to="/plants" className="block text-white/70 hover:text-[#DFC085] transition-colors">{t('nav.plants')}</Link>
            <Link to="/booking/checkout" className="block text-white/70 hover:text-[#DFC085] transition-colors">{t('nav.bookNow')}</Link>
            <Link to="/policies" className="block text-white/70 hover:text-[#DFC085] transition-colors">{t('nav.policies')}</Link>
          </div>
          <div className="space-y-2.5">
            <p className="font-semibold text-white text-xs uppercase tracking-wider">{t('nav.contact')}</p>
            <p className="text-white/70 leading-relaxed">{t('footer.address')}</p>
            <Link to="/contact" className="inline-block text-[#C69D58] font-medium hover:underline">
              {t('footer.contactLink')}
            </Link>
          </div>
        </div>
        <div className="max-w-7xl mx-auto px-4 sm:px-6 mt-10 pt-6 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-white/45">
          <span>© {new Date().getFullYear()} Kishtwar Gold Nuts LLP. All rights reserved.</span>
          <span>Kishtwar, Jammu &amp; Kashmir • India</span>
        </div>
      </footer>

      {/* Fixed Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 bg-[#0E3320]/95 backdrop-blur-md text-white border-t border-white/15 grid grid-cols-5 text-[10px] py-2 z-40">
        <Link
          to={brandHref}
          className={`flex flex-col items-center gap-0.5 ${
            location.pathname === brandHref ? 'text-[#DFC085] font-semibold' : 'text-white/80'
          }`}
        >
          <Home className="w-4 h-4" />
          <span>{user ? t('nav.dashboard') : t('nav.home')}</span>
        </Link>
        <Link
          to="/plants"
          className={`flex flex-col items-center gap-0.5 ${
            location.pathname.startsWith('/plants') ? 'text-[#DFC085] font-semibold' : 'text-white/80'
          }`}
        >
          <Sprout className="w-4 h-4" />
          <span>{t('nav.plantsShort')}</span>
        </Link>
        <Link
          to="/booking/checkout"
          className={`flex flex-col items-center gap-0.5 ${
            location.pathname.startsWith('/booking') ? 'text-[#DFC085] font-semibold' : 'text-white/80'
          }`}
        >
          <Leaf className="w-4 h-4" />
          <span>{t('nav.bookShort')}</span>
        </Link>
        <Link
          to={user ? '/account' : '/login'}
          className={`flex flex-col items-center gap-0.5 ${
            location.pathname === '/account' || location.pathname === '/login'
              ? 'text-[#DFC085] font-semibold'
              : 'text-white/80'
          }`}
        >
          <FileText className="w-4 h-4" />
          <span>{user ? t('nav.bookingsShort') : t('nav.login')}</span>
        </Link>
        <Link
          to="/policies"
          className={`flex flex-col items-center gap-0.5 ${
            location.pathname === '/policies' ? 'text-[#DFC085] font-semibold' : 'text-white/80'
          }`}
        >
          <CreditCard className="w-4 h-4" />
          <span>{t('nav.policies')}</span>
        </Link>
      </nav>
    </div>
  );
}
