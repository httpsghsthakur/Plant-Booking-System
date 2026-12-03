import React, { useState } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  BarChart3,
  Bell,
  Boxes,
  CalendarRange,
  CheckSquare,
  ClipboardList,
  FileSpreadsheet,
  Globe,
  LayoutDashboard,
  Leaf,
  Menu,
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

const ADMIN_LINKS = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/admin/seasons', label: 'Seasons & Booking', icon: CalendarRange },
  { to: '/admin/bookings', label: 'Bookings', icon: ClipboardList },
  { to: '/admin/payments/verification', label: 'Payments', icon: CheckSquare },
  { to: '/admin/inventory', label: 'Inventory', icon: Boxes },
  { to: '/admin/dispatch', label: 'Dispatch & Delivery', icon: Truck },
  { to: '/admin/refunds', label: 'Cancellations & Refunds', icon: RotateCcw },
  { to: '/admin/customers', label: 'Customers (CRM)', icon: Users },
  { to: '/admin/analytics', label: 'Reports & Analytics', icon: BarChart3 },
  { to: '/admin/imports', label: 'Imports (CSV/Excel)', icon: FileSpreadsheet },
  { to: '/admin/audit-logs', label: 'Audit Logs', icon: ShieldAlert },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
];

export function AdminLayout() {
  const { user, loading } = useAuth();
  const { t } = useTranslation();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(true);

  if (loading) return <div className="p-8 text-sm">Loading...</div>;
  if (!user || !user.isStaff) {
    return <Navigate to="/login" replace />;
  }

  const adminLinks = [
    { to: '/admin', label: t('admin.dashboard'), icon: LayoutDashboard },
    { to: '/admin/seasons', label: t('admin.seasons'), icon: CalendarRange },
    { to: '/admin/bookings', label: t('admin.bookings'), icon: ClipboardList },
    { to: '/admin/varieties', label: 'Plant Varieties', icon: Sprout },
    { to: '/admin/payments/verification', label: t('admin.payments'), icon: CheckSquare },
    { to: '/admin/inventory', label: t('admin.inventory'), icon: Boxes },
    { to: '/admin/dispatch', label: t('admin.dispatch'), icon: Truck },
    { to: '/admin/refunds', label: t('admin.refunds'), icon: RotateCcw },
    { to: '/admin/customers', label: t('admin.customers'), icon: Users },
    { to: '/admin/notifications', label: 'Notifications', icon: Bell },
    { to: '/admin/languages', label: 'Languages', icon: Globe },
    { to: '/admin/team', label: 'Team & Roles', icon: UserCheck },
    { to: '/admin/analytics', label: t('admin.analytics'), icon: BarChart3 },
    { to: '/admin/imports', label: t('admin.imports'), icon: FileSpreadsheet },
    { to: '/admin/audit-logs', label: t('admin.auditLogs'), icon: ShieldAlert },
    { to: '/admin/settings', label: t('admin.settings'), icon: Settings },
  ];

  return (
    <div className="min-h-screen flex bg-[#F5F7F5] text-[#17231C] pb-20 md:pb-0">
      {/* Desktop Deep Forest Green Sidebar */}
      <aside
        className={`hidden md:flex ${
          sidebarOpen ? 'w-64' : 'w-16'
        } bg-[#0F3822] text-white flex-col transition-all shrink-0`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-white/10">
          {sidebarOpen && (
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded bg-[#C5A46B] text-[#0F3822] flex items-center justify-center">
                <Leaf className="w-4 h-4" />
              </span>
              <div className="leading-tight">
                <span className="block font-bold text-xs text-white">{t('brand')}</span>
                <span className="block text-[10px] text-[#C5A46B]">{t('admin.portal')}</span>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="p-1.5 rounded hover:bg-white/10"
            aria-label="Toggle sidebar"
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 py-4 space-y-1 px-2">
          {adminLinks.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                  active ? 'bg-white/15 text-white' : 'text-white/75 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {sidebarOpen && <span>{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/10 text-xs text-white/70 space-y-2">
          {sidebarOpen && (
            <>
              <LanguageSwitcher className="w-full justify-between" />
              <p className="font-semibold text-white truncate">{user.fullName}</p>
              <p className="truncate text-[11px]">{user.roles.join(', ')}</p>
              <Link to="/" className="inline-block mt-1 text-[#C5A46B] hover:underline">
                ← Customer Storefront
              </Link>
            </>
          )}
        </div>
      </aside>

      <main className="flex-1 p-4 sm:p-6 lg:p-8 overflow-x-auto max-w-[1440px] mx-auto w-full">
        <Outlet />
      </main>

      {/* Fixed Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 bg-[#0F3822] text-white border-t border-white/10 grid grid-cols-5 text-[10px] py-2 z-40">
        <Link to="/admin" className="flex flex-col items-center gap-0.5 text-[#C5A46B] font-semibold">
          <LayoutDashboard className="w-4 h-4" />
          <span>Dashboard</span>
        </Link>
        <Link to="/admin/bookings" className="flex flex-col items-center gap-0.5 text-white/80">
          <ClipboardList className="w-4 h-4" />
          <span>Bookings</span>
        </Link>
        <Link to="/admin/inventory" className="flex flex-col items-center gap-0.5 text-white/80">
          <Boxes className="w-4 h-4" />
          <span>Inventory</span>
        </Link>
        <Link to="/admin/dispatch" className="flex flex-col items-center gap-0.5 text-white/80">
          <Truck className="w-4 h-4" />
          <span>Dispatch</span>
        </Link>
        <Link to="/admin/seasons" className="flex flex-col items-center gap-0.5 text-white/80">
          <CalendarRange className="w-4 h-4" />
          <span>Seasons</span>
        </Link>
      </nav>
    </div>
  );
}
