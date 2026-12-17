import {apiFetch} from '../lib/api';
import {SeasonYear,seasonLabel} from '../lib/seasonYear';
import {PastDispatches} from '../pages/admin/PastDispatches';
import { Suspense } from 'react';
import { MobileNav, PageFallback } from './MobileNav';
import { Modal } from './Modal';
import React, { useState } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { BrandLogo } from './BrandLogo';
import { useTranslation } from 'react-i18next';
import {
  BarChart3,
  Bell,
  Boxes,
  CalendarRange,
  CheckSquare,
  ClipboardList,
  ExternalLink,
  FileSpreadsheet,
  Globe,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  RotateCcw,
  Settings,
  ShieldAlert,
  Sprout,
  Truck,
  UserCheck,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { LanguageSwitcher } from './LanguageSwitcher';

export function AdminLayout() {
  const { user, loading, logout } = useAuth();
  const { t } = useTranslation();
  const location = useLocation();
  const [menu, setMenu] = useState<HTMLButtonElement | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);

  const [year,setYear]=useState('');
  const [years,setYears]=useState<number[]>([]);
  const page=location.pathname.slice('/admin'.length).replace(/\/$/,'');
  const showYear=['','/bookings','/dispatch','/analytics','/imports','/todays-work','/customers','/inventory','/seasons','/payments/verification','/refunds','/audit-logs','/notifications','/inquiries'].includes(page);
  const audit=['/audit-logs','/inquiries','/notifications'].includes(page);
  const imports=page==='/imports';
  React.useEffect(()=>{
    if(!user?.isStaff)return;
    const refresh=()=>apiFetch<number[]>('/admin/season-years').then(setYears).catch(()=>setYears([]));
    void refresh();
    window.addEventListener('past-dispatch-imported',refresh);
    return ()=>window.removeEventListener('past-dispatch-imported',refresh);
  },[user?.isStaff]);
  const options=Array.from(new Set([...years,...Array.from({length:10},(_,i)=>new Date().getFullYear()-i)])).sort((a,b)=>b-a);
  if (loading) return <PageFallback />;
  if (!user || !user.isStaff) {
    return <Navigate to="/login" replace />;
  }

  const navGroups = [
    {
      title: 'Operations',
      items: [
        { to: '/admin', label: t('admin.dashboard'), icon: LayoutDashboard },
        { to: '/admin/todays-work', label: "Today's work", icon: CheckSquare },
        { to: '/admin/seasons', label: t('admin.seasons'), icon: CalendarRange },
        { to: '/admin/bookings', label: t('admin.bookings'), icon: ClipboardList },
        { to: '/admin/payments/verification', label: t('admin.payments'), icon: CheckSquare },
        { to: '/admin/dispatch', label: t('admin.dispatch'), icon: Truck },
        { to: '/admin/refunds', label: t('admin.refunds'), icon: RotateCcw },
      ],
    },
    {
      title: 'Catalogue & Stock',
      items: [
        { to: '/admin/varieties', label: 'Plant Varieties', icon: Sprout },
        { to: '/admin/inventory', label: t('admin.inventory'), icon: Boxes },
      ],
    },
    {
      title: 'Customers & Comms',
      items: [
        { to: '/admin/customers', label: t('admin.customers'), icon: Users },
        { to: '/admin/inquiries', label: 'Contact Inquiries', icon: MessageSquare },
        { to: '/admin/notifications', label: 'Notifications', icon: Bell },
        { to: '/admin/analytics', label: t('admin.analytics'), icon: BarChart3 },
      ],
    },
    {
      title: 'System & Access',
      items: [
        { to: '/admin/imports', label: 'CSV Imports', icon: FileSpreadsheet },
        { to: '/admin/languages', label: 'Languages', icon: Globe },
        { to: '/admin/team', label: 'Team & Roles', icon: UserCheck },
        { to: '/admin/audit-logs', label: t('admin.auditLogs'), icon: ShieldAlert },
        { to: '/admin/settings', label: t('admin.settings'), icon: Settings },
      ],
    },
  ];

  const allItems = navGroups.flatMap((g) => g.items);
  const currentItem = allItems.find((item) => item.to === location.pathname);

  return (
    <div className="console min-h-screen flex bg-[#F4F2EA] text-[#17231C] pb-20 md:pb-0">
      <Modal open={!!menu} origin={menu} onClose={() => setMenu(null)} title={t('admin.portal')}>
        <div className="bg-[#183D2B] rounded-lg p-2">
          <LanguageSwitcher />
        </div>
        {navGroups.map((group) => (
          <section key={group.title}>
            <h2 className="kicker">{group.title}</h2>
            <nav className="menu-list">
              {group.items.map((item) => (
                <Link to={item.to} onClick={() => setMenu(null)} key={item.to} className="flex gap-2">
                  <item.icon size={18} />
                  {item.label}
                </Link>
              ))}
            </nav>
          </section>
        ))}
      </Modal>
      {/* Desktop Deep Forest Green Sidebar */}
      <aside
        className={`hidden md:flex ${
          sidebarOpen ? 'w-64' : 'w-16'
        } bg-[#0B2618] text-white flex-col transition-all duration-200 shrink-0 border-r border-white/10`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-white/10">
          {sidebarOpen && (
            <div className="flex items-center gap-2.5">
              <BrandLogo className="w-8 h-8" roundedClass="rounded-lg" />
              <div className="leading-tight">
                <span className="block font-display font-bold text-sm text-white">{t('brand')}</span>
                <span className="block text-[10px] text-[#C69D58] font-medium tracking-wide">
                  {t('admin.portal')}
                </span>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="p-1.5 rounded-lg hover:bg-white/10 transition-colors"
            aria-label="Toggle sidebar"
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 py-4 space-y-5 px-2.5 overflow-y-auto">
          {navGroups.map((group) => (
            <div key={group.title} className="space-y-1">
              {sidebarOpen && (
                <p className="px-3 text-[10px] font-bold uppercase tracking-widest text-white/40 mb-1.5">
                  {group.title}
                </p>
              )}
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = location.pathname === item.to;
                return (
                  <Link
                    key={item.to}
                    to={item.to}
                    aria-current={active ? 'page' : undefined}
                    aria-label={item.label}
                    title={item.label}
                    className={`flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                      active
                        ? 'bg-[#17482E] text-[#DFC085] font-semibold border-l-2 border-[#C69D58]'
                        : 'text-white/75 hover:bg-white/[0.07] hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {sidebarOpen && <span className="truncate">{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-white/10 text-xs text-white/70 space-y-2">
          {sidebarOpen && (
            <>
              <LanguageSwitcher className="w-full justify-between" />
              <div className="pt-1">
                <p className="font-semibold text-white truncate">{user.fullName}</p>
                <p className="truncate text-[11px] text-[#C69D58]/90">{user.roles.join(', ')}</p>
              </div>
            </>
          )}
        </div>
      </aside>

      <div className="flex-1 flex flex-col min-w-0">
        {/* Sticky Admin Workspace Topbar */}
        <header className="sticky top-0 z-20 h-14 bg-[#FDFCF8]/95 backdrop-blur-md border-b border-[#E2DDD0] px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs">
            <button className="md:hidden" aria-label="Menu" aria-expanded={!!menu} aria-haspopup="dialog" onClick={event => setMenu(event.currentTarget)}>
              <Menu size={20} />
            </button>
            <span className="text-[#17231C]/50 font-medium hidden sm:inline">{t('admin.portal')}</span>
            <span className="text-[#17231C]/35 hidden sm:inline">/</span>
            <span className="font-bold text-sm text-[#123B26] truncate">
              {currentItem?.label ?? t('admin.dashboard')}
            </span>
          </div>
          <div className="flex items-center gap-2.5 text-xs">
            <Link
              aria-label="Storefront"
              to="/plants"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#D4CEC0] bg-white font-semibold text-[#17231C] hover:bg-[#F3EFE4] transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#123B26]" />
              <span className="hidden sm:inline">Storefront</span>
            </Link>
            <button
              type="button"
              aria-label={t('nav.logout')}
              onClick={logout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#123B26] text-white font-semibold hover:bg-[#0B2618] transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t('nav.logout')}</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-x-auto max-w-[1440px] mx-auto w-full">
          <SeasonYear.Provider value={showYear?year:''}>
            {showYear && <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-3 font-semibold text-[#14452B]">
                {audit?'Calendar year (IST)':imports?'Archive season':'Season year'}
                <select aria-label={audit?'Calendar year (IST)':imports?'Archive season':'Season year'} value={year} onChange={e=>setYear(e.target.value)} className="rounded-xl bg-white border border-stone-300 px-3 py-2">
                  <option value="">All years</option>
                  {options.map(y=><option key={y} value={y}>{audit?y:seasonLabel(y)}</option>)}
                </select>
              </label>
              {imports && <span className="text-xs text-stone-600">Uploads use the season in each CSV row.</span>}
            </div>}
            {['','/analytics','/bookings','/dispatch','/imports','/customers'].includes(page)&&
              <PastDispatches key={page+year} expanded={page==='/analytics'||imports}/>}
            <Suspense fallback={<PageFallback />}><Outlet key={imports?'imports':year} /></Suspense>
          </SeasonYear.Provider>
        </main>
      </div>

      <MobileNav admin />
    </div>
  );
}
