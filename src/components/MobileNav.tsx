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
    <nav className="mobile-tabs" aria-label={hi ? 'मुख्य नेविगेशन' : 'Main tabs'}>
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
