import React, { useState } from 'react';
import { Link, Navigate, Outlet, useLocation } from 'react-router-dom';
import {
  BarChart3,
  Boxes,
  CalendarRange,
  CheckSquare,
  ClipboardList,
  FileSpreadsheet,
  LayoutDashboard,
  Menu,
  RotateCcw,
  Settings,
  ShieldAlert,
  Truck,
  Users,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';

const ADMIN_LINKS = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/admin/bookings', label: 'Bookings', icon: ClipboardList },
  { to: '/admin/seasons', label: 'Season Control', icon: CalendarRange },
  { to: '/admin/payments/verification', label: 'Payment Verification', icon: CheckSquare },
  { to: '/admin/inventory', label: 'Inventory', icon: Boxes },
  { to: '/admin/dispatch', label: 'Dispatch', icon: Truck },
  { to: '/admin/refunds', label: 'Cancellations & Refunds', icon: RotateCcw },
  { to: '/admin/customers', label: 'Customers CRM', icon: Users },
  { to: '/admin/imports', label: 'Bulk Imports', icon: FileSpreadsheet },
  { to: '/admin/analytics', label: 'Analytics', icon: BarChart3 },
  { to: '/admin/audit-logs', label: 'Audit Logs', icon: ShieldAlert },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
];

export function AdminLayout() {
  const { user, loading } = useAuth();
  const location = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(true);

  if (loading) return <div className="p-8 text-sm">Loading session...</div>;
  if (!user || !user.isStaff) {
    return <Navigate to="/login" replace />;
  }

  return (
    <div className="min-h-screen flex bg-[#F7F5EE] text-[#17231C]">
      <aside
        className={`${
          sidebarOpen ? 'w-64' : 'w-16'
        } bg-[#17231C] text-white flex flex-col transition-all shrink-0`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-white/10">
          {sidebarOpen && <span className="font-bold text-sm tracking-wide text-[#C5A46B]">KG NUTS ADMIN</span>}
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
          {ADMIN_LINKS.map((item) => {
            const Icon = item.icon;
            const active = location.pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                className={`flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                  active ? 'bg-[#214B35] text-white' : 'text-white/75 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {sidebarOpen && <span>{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/10 text-xs text-white/70">
          {sidebarOpen && (
            <>
              <p className="font-semibold text-white truncate">{user.fullName}</p>
              <p className="truncate">{user.roles.join(', ')}</p>
              <Link to="/" className="inline-block mt-2 text-[#C5A46B] hover:underline">
                ← Customer Storefront
              </Link>
            </>
          )}
        </div>
      </aside>

      <main className="flex-1 p-4 sm:p-8 overflow-x-auto">
        <Outlet />
      </main>
    </div>
  );
}
