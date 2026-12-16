import { Suspense } from 'react';
import { MobileNav, PageFallback } from './MobileNav';
import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Menu, UserRound, ArrowUpRight, LogOut } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BrandLogo, useCompanyProfile } from './BrandLogo';
import { LanguageSwitcher } from './LanguageSwitcher';
import { Modal } from './Modal';

export function CustomerLayout() {
  const { t, i18n } = useTranslation(),
    hi = i18n.language === 'hi';
  const { user, logout } = useAuth(),
    company = useCompanyProfile();
  const [menu, setMenu] = useState<HTMLButtonElement | null>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    setMenu(null);
  }, [pathname]);
  const links: Array<[string, string]> = [
    [user ? '/account' : '/', user ? t('nav.dashboard') : t('nav.home')],
    ['/plants', hi ? 'पौधे देखें' : 'Explore plants'],
    ['/account/bookings', hi ? 'बुकिंग ट्रैक करें' : 'Track booking'],
    ['/policies', t('nav.policies')],
    ['/contact', t('nav.contact')],
  ];
  const account = user ? '/account/profile' : '/login';
  const name = user ? (hi ? 'प्रोफ़ाइल' : 'Profile') : hi ? 'साइन इन' : 'Sign in';
  const navigation = links.map(([to, label]) => (
    <NavLink end key={to} to={to}>
      {label}
    </NavLink>
  ));
  const session = (
    <>
      {user?.isStaff && <Link to="/admin">{t('nav.admin')}</Link>}
      {user ? (
        <button onClick={logout}>
          <LogOut size={17} />
          {t('nav.logout')}
        </button>
      ) : (
        <Link to="/register">{t('nav.register')}</Link>
      )}
    </>
  );
  const brand = (
    <Link className="wordmark" to={user?.isStaff ? '/admin' : '/'}>
      <BrandLogo className="size-10" />
      <span>{t('brand')}</span>
    </Link>
  );
  return (
    <div className="store">
      <a href="#content" className="skip">
        {hi ? 'मुख्य भाग' : 'Skip to content'}
      </a>
      <header className="mast">
        <div className="wrap">
          {brand}
          <nav>{navigation}</nav>
          <div className="tools">
            <LanguageSwitcher />
            <Link className="identity" to={account} aria-label={name}>
              <UserRound size={18} />
              <span>{name}</span>
            </Link>
            <Link className="action" to="/booking/checkout">
              {t('nav.bookNow')}
              <ArrowUpRight size={16} />
            </Link>
            <button aria-label={hi ? 'मेन्यू' : 'Menu'} className="drawer" aria-expanded={!!menu} aria-haspopup="dialog" onClick={event => setMenu(event.currentTarget)}>
              <Menu />
            </button>
          </div>
        </div>
      </header>
      <Modal open={!!menu} origin={menu} onClose={() => setMenu(null)} title={t('brand')}>
        <nav className="menu-list" onClick={() => setMenu(null)}>
          {navigation}
          <Link to="/booking/checkout">{t('nav.bookNow')}</Link>
          <Link to={account}>{name}</Link>
          {session}
        </nav>
      </Modal>
      <main id="content" tabIndex={-1}>
        <Suspense fallback={<PageFallback />}><Outlet /></Suspense>
      </main>
      <MobileNav signedIn={!!user} />
      <footer>
        <div className="wrap">
          <div>
            {brand}
            <p>{(hi && company?.addressHi) || company?.address || t('brandSub')}</p>
            {company?.email && <a href={'mailto:' + company.email}>{company.email}</a>}
          </div>
          <nav>{navigation}</nav>
          <nav>
            <Link to="/booking/checkout">{t('nav.bookNow')}</Link>
            <Link to={account}>{name}</Link>
            {session}
          </nav>
          <div>
            <h2>{hi ? 'नर्सरी से बात करें' : 'Nursery support'}</h2>
            {company?.phone && <a href={'tel:' + company.phone}>{company.phone}</a>}
            <Link to="/contact">{hi ? 'संदेश भेजें' : 'Send an enquiry'} ↗</Link>
          </div>
        </div>
        <small className="wrap">
          © {new Date().getFullYear()} {t('brand')}
        </small>
      </footer>
    </div>
  );
}
