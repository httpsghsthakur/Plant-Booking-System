import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useEffect } from 'react';
import { NetworkNotice } from './Feedback';

export function RouteInfo() {
  const { pathname } = useLocation();
  const { t, i18n } = useTranslation();
  const hi = i18n.language === 'hi';
  const titles: Record<string, string> = {
    '/': hi ? 'किश्तवाड़ के कलमी अखरोट के पौधे' : 'Grafted walnut plants from Kishtwar',
    '/plants': t('catalogue.title'),
    '/contact': t('nav.contact'),
    '/policies': t('nav.policies'),
    '/register': t('nav.register'),
    '/login': t('nav.login'),
    '/booking/checkout': t('checkout.title'),
    '/account': t('nav.dashboard'),
    '/account/bookings': t('nav.account'),
    '/account/profile': hi ? 'प्रोफ़ाइल' : 'Profile',
    '/forgot-password': hi ? 'पासवर्ड भूल गए' : 'Password recovery',
    '/verify-email': hi ? 'ईमेल सत्यापन' : 'Verify email',
  };
  if (pathname.startsWith('/booking/payment/')) titles[pathname] = hi ? 'भुगतान का प्रमाण' : 'Payment proof';
  if (pathname.startsWith('/verify-document/')) titles[pathname] = hi ? 'दस्तावेज़ सत्यापन' : 'Document verification';
  if (pathname.startsWith('/admin/'))
    titles[pathname] =
      pathname
        .split('/')
        .slice(2, 4)
        .map((s) => s.replaceAll('-', ' '))
        .join(' · ') +
      ' | ' +
      t('admin.portal');
  const detail = pathname.startsWith('/plants/');
  const visible = detail || ['/', '/plants', '/policies', '/contact'].includes(pathname);
  const title =
    (titles[pathname] ||
      (detail
        ? pathname.slice(8).replace(/-/g, ' ')
        : pathname.startsWith('/admin')
          ? t('admin.portal')
          : t('nav.account'))) +
    ' | ' +
    t('brand');
  const url = location.origin + pathname;
  const description = hi
    ? 'किश्तवाड़ के अखरोट के पौधों की कीमत, उपलब्धता और बुकिंग की जानकारी देखें।'
    : 'Explore grafted walnut plants from Kishtwar, seasonal pricing, reservations and nursery dispatch.';
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return (
    <>
      <title>{title}</title>
      <meta name="robots" content={visible ? 'index,follow' : 'noindex,nofollow'} />
      <meta name="description" content={description} />
      {visible && (
        <>
          <link rel="canonical" href={url} />
          <meta property="og:title" content={title} />
          <meta property="og:url" content={url} />
          <meta property="og:type" content="website" />
          <meta property="og:description" content={description} />
          <meta property="og:image" content={location.origin + '/orchard.webp'} />
        </>
      )}
      <NetworkNotice />
    </>
  );
}
