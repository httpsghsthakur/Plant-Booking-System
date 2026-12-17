import { useLayoutEffect, useRef } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Boxes,
  CalendarRange,
  ClipboardList,
  House,
  LayoutDashboard,
  Plus,
  Sprout,
  Truck,
  UserRound,
  type LucideIcon,
} from 'lucide-react';

type Tab = [string, string, string, LucideIcon, boolean?];
const staffTabs: Tab[] = [
  ['/admin', 'Overview', 'सारांश', LayoutDashboard, true],
  ['/admin/bookings', 'Bookings', 'बुकिंग', ClipboardList],
  ['/admin/inventory', 'Stock', 'स्टॉक', Boxes],
  ['/admin/dispatch', 'Dispatch', 'प्रेषण', Truck],
  ['/admin/seasons', 'Seasons', 'सीज़न', CalendarRange],
];

export function MobileNav({ admin, signedIn }: { admin?: boolean; signedIn?: boolean }) {
  const hi = useTranslation().i18n.language === 'hi';
  const { pathname } = useLocation();
  const bar = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = bar.current;
    if (!nav) return;
    const position = () => {
      const active = nav.querySelector<HTMLElement>('a[aria-current] span');
      const pill = nav.querySelector<HTMLElement>('.tab-glider');
      if (!pill) return;
      pill.hidden = !active;
      if (!active) return;
      pill.style.width = active.offsetWidth + 'px';
      pill.style.transform = 'translate3d(' + active.offsetLeft + 'px,' + active.offsetTop + 'px,0)';
    };
    position();
    const observer = new ResizeObserver(position);
    observer.observe(nav);
    return () => observer.disconnect();
  }, [pathname, signedIn, admin, hi]);
  const tabs: Tab[] = admin
    ? staffTabs
    : [
        [signedIn ? '/account' : '/', 'Home', 'होम', House, true],
        ['/plants', 'Plants', 'पौधे', Sprout],
        ['/booking/checkout', 'Book', 'बुक करें', Plus],
        ['/account/bookings', 'Bookings', 'बुकिंग', ClipboardList],
        [
          signedIn ? '/account/profile' : '/login',
          signedIn ? 'Profile' : 'Sign in',
          signedIn ? 'प्रोफ़ाइल' : 'लॉगिन',
          UserRound,
        ],
      ];
  return (
    <nav ref={bar} className="mobile-tabs" aria-label={hi ? 'मुख्य नेविगेशन' : 'Main tabs'}>
      <span aria-hidden="true" className="tab-glider" />
      {tabs.map(([to, en, hindi, Icon, end]) => (
        <NavLink
          key={to}
          to={to}
          end={end}
          onClick={(event) => {
            if (pathname === to && !event.ctrlKey && !event.metaKey) {
              event.preventDefault();
              window.scrollTo(0, 0);
            }
          }}
          className={to === '/booking/checkout' ? 'book-tab' : undefined}
        >
          <span>
            <Icon aria-hidden="true" size={22} strokeWidth={1.9} />
          </span>
          {hi ? hindi : en}
        </NavLink>
      ))}
    </nav>
  );
}

export function PageFallback() {
  const hi = useTranslation().i18n.language === 'hi';
  return (
    <div className="wrap py-6 space-y-4" role="status">
      <span className="sr-only">{hi ? 'लोड हो रहा है…' : 'Loading…'}</span>
      <div className="h-7 w-2/5 rounded-lg bg-stone-200 motion-safe:animate-pulse" />
      <div className="skeleton" />
    </div>
  );
}
