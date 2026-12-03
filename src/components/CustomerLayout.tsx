import React from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CreditCard, FileText, Home, Leaf, LogOut, ShieldCheck, Sprout, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { LanguageSwitcher } from './LanguageSwitcher';

export function CustomerLayout() {
  const { t } = useTranslation();
  const { user, logout } = useAuth();
  const location = useLocation();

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
    <div className="min-h-screen flex flex-col bg-[#F6F4EC] text-[#17231C] pb-16 md:pb-0">
      <header className="sticky top-0 z-30 bg-[#0F3822] text-white shadow-sm border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to={brandHref} className="flex items-center gap-3 group">
            <span className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#D7B77B] to-[#B6914F] text-[#0F3822] flex items-center justify-center shadow-inner">
              <Sprout className="w-5 h-5" />
            </span>
            <div className="leading-tight">
              <span className="block font-bold text-sm sm:text-base tracking-tight">{t('brand')}</span>
              <span className="hidden sm:block text-[11px] text-[#D7B77B]/90 font-medium">
                Kishtwar, J&amp;K • Grafted Walnut Nursery
              </span>
            </div>
          </Link>

          <nav className="hidden md:flex items-center gap-1 text-sm font-medium">
            {navLinks.map((item) => {
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`px-3.5 py-2 rounded-lg transition-colors ${
                    active
                      ? 'bg-white/15 text-white font-semibold'
                      : 'text-white/80 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 sm:gap-2.5">
            <LanguageSwitcher />

            {user ? (
              <>
                {user.isStaff && (
                  <Link
                    to="/admin"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#D7B77B] text-[#0F3822] text-xs font-bold hover:bg-[#e1c692] transition-colors"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t('nav.admin')}</span>
                  </Link>
                )}
                <Link
                  to="/account"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs sm:text-sm font-semibold transition-colors"
                >
                  <User className="w-4 h-4" />
                  <span className="hidden sm:inline">{t('nav.account')}</span>
                </Link>
                <button
                  type="button"
                  onClick={logout}
                  className="p-2 rounded-lg hover:bg-white/15 text-white/80 hover:text-white transition-colors"
                  title={t('nav.logout')}
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  to="/login"
                  className="px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium text-white/90 hover:bg-white/10 transition-colors"
                >
                  {t('nav.login')}
                </Link>
                <Link
                  to="/register"
                  className="px-3.5 py-1.5 rounded-lg bg-[#D7B77B] text-[#0F3822] text-xs sm:text-sm font-bold hover:bg-[#e1c692] transition-colors shadow-xs"
                >
                  {t('nav.register')}
                </Link>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        <Outlet />
      </main>

      <footer className="bg-[#0F2418] text-white/80 py-12 mt-16 border-t border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-4 gap-8 text-sm">
          <div className="md:col-span-2 space-y-2">
            <div className="flex items-center gap-2.5 text-white font-bold text-base">
              <Sprout className="w-5 h-5 text-[#D7B77B]" />
              <span>{t('brand')}</span>
            </div>
            <p className="text-white/65 max-w-md leading-relaxed">{t('tagline')}</p>
            <p className="text-xs text-white/50 pt-2">
              10% Verified Advance Confirms Booking • 100% Verified Payment Required Before Dispatch
            </p>
          </div>
          <div className="space-y-2">
            <p className="font-semibold text-white">Platform</p>
            <Link to="/plants" className="block text-white/70 hover:text-white">{t('nav.plants')}</Link>
            <Link to="/booking/checkout" className="block text-white/70 hover:text-white">{t('nav.bookNow')}</Link>
            <Link to="/policies" className="block text-white/70 hover:text-white">{t('nav.policies')}</Link>
          </div>
          <div className="space-y-2">
            <p className="font-semibold text-white">{t('nav.contact')}</p>
            <p className="text-white/70">Kishtwar, Jammu &amp; Kashmir 182204, India</p>
            <Link to="/contact" className="inline-block text-[#D7B77B] font-medium hover:underline">
              Contact &amp; Nursery Details →
            </Link>
          </div>
        </div>
      </footer>

      {/* Fixed Mobile Bottom Navigation (no footer overlap due to pb-16 on wrapper) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 bg-[#0F3822] text-white border-t border-white/15 grid grid-cols-5 text-[10px] py-2 z-40">
        <Link to={brandHref} className="flex flex-col items-center gap-0.5 text-white/85">
          <Home className="w-4 h-4" />
          <span>{user ? 'Dashboard' : 'Home'}</span>
        </Link>
        <Link to="/plants" className="flex flex-col items-center gap-0.5 text-white/85">
          <Sprout className="w-4 h-4" />
          <span>Plants</span>
        </Link>
        <Link to="/booking/checkout" className="flex flex-col items-center gap-0.5 text-white/85">
          <Leaf className="w-4 h-4" />
          <span>Book</span>
        </Link>
        <Link to={user ? '/account' : '/login'} className="flex flex-col items-center gap-0.5 text-[#D7B77B] font-semibold">
          <FileText className="w-4 h-4" />
          <span>{user ? 'Bookings' : 'Login'}</span>
        </Link>
        <Link to="/policies" className="flex flex-col items-center gap-0.5 text-white/85">
          <CreditCard className="w-4 h-4" />
          <span>Policies</span>
        </Link>
      </nav>
    </div>
  );
}
