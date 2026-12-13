import { prefetchApi } from './api';

// Only preload code and public catalogue reads. Financial and account requests
// stay behind the route's normal authentication and freshness checks.
function warm(path: string) {
  if (path === '/' || path === '/plants') prefetchApi('/plants');
  if (path === '/') prefetchApi('/seasons');
  if (path.startsWith('/plants/')) prefetchApi(path);
  if (path === '/plants' || path.startsWith('/plants/')) return import('../pages/customer/CataloguePages');
  if (path === '/login' || path === '/register') return import('../pages/customer/AuthPages');
  if (path === '/booking/checkout') return import('../pages/customer/BookingCheckoutPage');
  if (path.startsWith('/account')) return import('../pages/customer/AccountPages');
  if (path === '/admin') return import('../pages/admin/AdminDashboardPage');
  if (path === '/admin/bookings') return import('../pages/admin/AdminBookingsPage');
  if (path === '/admin/inventory' || path === '/admin/dispatch')
    return import('../pages/admin/AdminOperationsPages');
  if (path === '/admin/seasons') return import('../pages/admin/AdminSeasonsPage');
}

export function prepareNavigation() {
  const path = location.pathname;
  if (!path.startsWith('/admin')) prefetchApi('/company');
  void warm(path)?.catch(() => {});
  const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } })
    .connection;
  if (network?.saveData || network?.effectiveType?.includes('2g')) return;
  const prepare = (event: Event) => {
    const link = event.target instanceof Element && event.target.closest('a');
    if (link instanceof HTMLAnchorElement && link.origin === location.origin && !link.hash) {
      void warm(link.pathname)?.catch(() => {});
    }
  };
  document.addEventListener('pointerdown', prepare, { passive: true });
  document.addEventListener('focusin', prepare);
  document.addEventListener('pointerover', prepare, { passive: true });
  if (path === '/' && 'requestIdleCallback' in window) {
    window.requestIdleCallback(() => {
      void import('../pages/customer/CataloguePages').catch(() => {});
    });
  }
}
