import React from 'react';
import { Link, Outlet } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Globe, Leaf, LogOut, ShieldCheck, User } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export function CustomerLayout() {
  const { t, i18n } = useTranslation();
  const { user, logout } = useAuth();

  const toggleLanguage = () => {
    const next = i18n.language === 'hi' ? 'en' : 'hi';
    i18n.changeLanguage(next);
    localStorage.setItem('kgn_lang', next);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F5EE] text-[#17231C]">
      <header className="sticky top-0 z-30 bg-[#214B35] text-white border-b border-[#17231C]/15">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2.5 font-semibold tracking-tight text-lg">
            <span className="w-9 h-9 rounded-lg bg-[#C5A46B] text-[#17231C] flex items-center justify-center">
              <Leaf className="w-5 h-5" />
            </span>
            <span className="leading-tight">
              <span className="block text-sm sm:text-base">{t('brand')}</span>
            </span>
          </Link>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-white/90">
            <Link to="/" className="hover:text-[#C5A46B] transition-colors">{t('nav.home')}</Link>
            <Link to="/plants" className="hover:text-[#C5A46B] transition-colors">{t('nav.plants')}</Link>
            <Link to="/booking/checkout" className="hover:text-[#C5A46B] transition-colors">{t('nav.bookNow')}</Link>
            <Link to="/policies" className="hover:text-[#C5A46B] transition-colors">{t('nav.policies')}</Link>
            <Link to="/contact" className="hover:text-[#C5A46B] transition-colors">{t('nav.contact')}</Link>
          </nav>

          <div className="flex items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={toggleLanguage}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-white/10 hover:bg-white/20 text-xs font-medium transition-colors"
              aria-label="Switch Language"
            >
              <Globe className="w-3.5 h-3.5" />
              <span>{i18n.language === 'hi' ? 'EN' : 'हिन्दी'}</span>
            </button>

            {user ? (
              <>
                {user.isStaff && (
                  <Link
                    to="/admin"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-[#C5A46B] text-[#17231C] text-xs font-semibold hover:bg-[#d2b37d]"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">{t('nav.admin')}</span>
                  </Link>
                )}
                <Link
                  to="/account"
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white/15 hover:bg-white/25 text-xs sm:text-sm font-medium"
                >
                  <User className="w-4 h-4" />
                  <span className="hidden sm:inline">{t('nav.account')}</span>
                </Link>
                <button
                  type="button"
                  onClick={logout}
                  className="p-1.5 rounded-md hover:bg-white/15 text-white/80 hover:text-white"
                  title={t('nav.logout')}
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </>
            ) : (
              <div className="flex items-center gap-2">
                <Link
                  to="/login"
                  className="px-3 py-1.5 rounded-md text-xs sm:text-sm font-medium hover:bg-white/10"
                >
                  {t('nav.login')}
                </Link>
                <Link
                  to="/register"
                  className="px-3 py-1.5 rounded-md bg-[#C5A46B] text-[#17231C] text-xs sm:text-sm font-semibold hover:bg-[#d4b67f]"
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

      <footer className="bg-[#17231C] text-white/80 py-10 mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-3 gap-8 text-sm">
          <div>
            <p className="font-semibold text-white mb-2">{t('brand')}</p>
            <p className="text-white/70">{t('tagline')}</p>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold text-white mb-2">{t('nav.plants')}</p>
            <Link to="/plants" className="block hover:text-white">{t('nav.plants')}</Link>
            <Link to="/booking/checkout" className="block hover:text-white">{t('nav.bookNow')}</Link>
            <Link to="/policies" className="block hover:text-white">{t('nav.policies')}</Link>
          </div>
          <div className="space-y-1.5">
            <p className="font-semibold text-white mb-2">{t('nav.contact')}</p>
            <p>Kishtwar, Jammu &amp; Kashmir 182204, India</p>
            <Link to="/contact" className="block text-[#C5A46B] hover:underline">
              {t('nav.contact')}
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
