import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Bell,
  Boxes,
  CalendarRange,
  CheckSquare,
  Download,
  FileSpreadsheet,
  Plus,
  Search,
  Send,
  Truck,
} from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';

interface DashboardData {
  kpis: {
    totalBookings: number;
    confirmedBookings: number;
    pendingBookings: number;
    fullyPaidBookings: number;
    totalCustomers: number;
    plantsBooked: number;
    plantsAvailable: number;
    plantsDispatched: number;
    totalBookingValuePaise: string;
    netVerifiedPaymentsPaise: string;
    outstandingBalancePaise: string;
    refundsCompletedPaise: string;
  };
  alerts: {
    paymentsAwaitingVerification: number;
    pendingCancellations: number;
    duplicateTransactionReferences: number;
  };
}

interface SeasonItem {
  id: string;
  code: string;
  name: string;
  financialYear: string;
  status: string;
  dispatchStatus: string;
  bookingOpensAt: string;
  bookingClosesAt: string;
  expectedDispatchStart: string;
  expectedDispatchEnd: string;
}

interface BookingRow {
  id: string;
  publicReference: string;
  bookingStatus: string;
  paymentStatus: string;
  totalPaise: string;
  customer: { fullName: string; mobile: string };
  items: Array<{ quantity: number }>;
}

interface InventoryRow {
  id: string;
  physicalQty: number;
  reservedQty: number;
  allocatedQty: number;
  qualityApprovedQty: number;
  safetyBufferQty: number;
  plantVariety: { name: string };
}

export function AdminDashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [seasons, setSeasons] = useState<SeasonItem[]>([]);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [inventory, setInventory] = useState<InventoryRow[]>([]);
  const [demand, setDemand] = useState<Array<{ variety: string; totalPlants: number }>>([]);
  const [activeTab, setActiveTab] = useState<'BOOKINGS' | 'PAYMENTS' | 'DISPATCH'>('BOOKINGS');
  const [search, setSearch] = useState('');
  const [msg, setMsg] = useState('');

  const loadAll = () => {
    apiFetch<DashboardData>('/admin/dashboard').then(setData).catch(() => {});
    apiFetch<SeasonItem[]>('/admin/seasons').then(setSeasons).catch(() => {});
    apiFetch<{ items: BookingRow[] }>(`/admin/bookings?q=${encodeURIComponent(search)}`)
      .then((r) => setBookings(r.items.slice(0, 6)))
      .catch(() => {});
    apiFetch<InventoryRow[]>('/admin/inventory').then((r) => setInventory(r.slice(0, 6))).catch(() => {});
    apiFetch<Array<{ variety: string; totalPlants: number }>>('/admin/analytics/varieties')
      .then(setDemand)
      .catch(() => {});
  };

  useEffect(() => {
    loadAll();
  }, [search]);

  const activeSeason = seasons[0];

  const transitionBooking = async (action: 'OPEN' | 'PAUSE' | 'CLOSE') => {
    if (!activeSeason) return;
    await apiFetch(`/admin/seasons/${activeSeason.id}/booking-window`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    });
    setMsg(`Pre-booking status updated to ${action}.`);
    loadAll();
  };

  const toggleDispatch = async () => {
    if (!activeSeason) return;
    const next = activeSeason.dispatchStatus === 'OPEN' ? 'PAUSED' : 'OPEN';
    await apiFetch(`/admin/seasons/${activeSeason.id}/dispatch-status`, {
      method: 'POST',
      body: JSON.stringify({ dispatchStatus: next }),
    });
    setMsg(`Season dispatch operations set to ${next}.`);
    loadAll();
  };

  if (!data) return <div className="text-sm">Loading operations dashboard...</div>;

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17231C]">Dashboard</h1>
          <p className="text-xs text-[#17231C]/65">
            Nursery Operations • {activeSeason?.name ?? 'Seasonal Control'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-[#17231C]/45" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bookings, customers..."
              className="pl-9 pr-3 py-2 rounded-lg bg-white border border-[#214B35]/15 text-xs w-56 sm:w-64"
            />
          </div>
          <a
            href="/api/v1/admin/reports/export"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#14452B] text-white text-xs font-semibold hover:bg-[#0F3822]"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </a>
        </div>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-50 text-emerald-800 text-xs font-medium">{msg}</div>}

      {/* 7 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
        {[
          { label: 'Total Bookings', value: data.kpis.totalBookings.toLocaleString() },
          { label: 'Plants Booked', value: data.kpis.plantsBooked.toLocaleString() },
          { label: 'Total Booking Value', value: formatInrFromPaise(data.kpis.totalBookingValuePaise) },
          { label: 'Verified Collected', value: formatInrFromPaise(data.kpis.netVerifiedPaymentsPaise) },
          { label: 'Outstanding', value: formatInrFromPaise(data.kpis.outstandingBalancePaise) },
          { label: 'Fully Paid', value: data.kpis.fullyPaidBookings.toLocaleString() },
          { label: 'Plants Dispatched', value: data.kpis.plantsDispatched.toLocaleString() },
        ].map((k) => (
          <div key={k.label} className="bg-white rounded-xl border border-[#214B35]/10 p-3.5">
            <p className="text-[11px] text-[#17231C]/65">{k.label}</p>
            <p className="text-lg font-bold text-[#17231C] mt-1 truncate">{k.value}</p>
          </div>
        ))}
      </div>

      {/* Prioritized Work Queue — Leads with actionable blockers */}
      <div className="bg-white rounded-xl border border-[#214B35]/15 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-sm text-[#14452B]">Operations Work Queue — Needs Action</h2>
          <span className="text-[11px] text-[#17231C]/60">Prioritized blockers across payments, readiness &amp; refunds</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <Link
            to="/admin/payments/verification"
            className="p-3.5 rounded-xl bg-amber-50/80 border border-amber-200 hover:bg-amber-100/70 transition-colors flex flex-col justify-between gap-2"
          >
            <div>
              <p className="font-bold text-amber-900">Pending Payment Reviews</p>
              <p className="text-xl font-extrabold text-amber-950 mt-0.5 tabular-nums">
                {data.kpis.pendingVerifications}
              </p>
            </div>
            <span className="font-semibold text-amber-900 underline">Review Proofs →</span>
          </Link>

          <Link
            to="/admin/dispatch"
            className="p-3.5 rounded-xl bg-[#E7F2EA]/70 border border-[#14452B]/20 hover:bg-[#E7F2EA] transition-colors flex flex-col justify-between gap-2"
          >
            <div>
              <p className="font-bold text-[#14452B]">Fully Paid / Readiness Queue</p>
              <p className="text-xl font-extrabold text-[#0F3822] mt-0.5 tabular-nums">
                {data.kpis.fullyPaidBookings}
              </p>
            </div>
            <span className="font-semibold text-[#14452B] underline">Mark Ready / Dispatch →</span>
          </Link>

          <Link
            to="/admin/refunds"
            className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 hover:bg-stone-100 transition-colors flex flex-col justify-between gap-2"
          >
            <div>
              <p className="font-bold text-[#17231C]">Pending Cancellations / Refunds</p>
              <p className="text-xl font-extrabold text-[#17231C] mt-0.5 tabular-nums">
                {data.kpis.pendingCancellations}
              </p>
            </div>
            <span className="font-semibold text-[#14452B] underline">Review Requests →</span>
          </Link>

          <Link
            to="/admin/bookings"
            className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 hover:bg-stone-100 transition-colors flex flex-col justify-between gap-2"
          >
            <div>
              <p className="font-bold text-[#17231C]">24h Unpaid / Pending Bookings</p>
              <p className="text-xl font-extrabold text-[#17231C] mt-0.5 tabular-nums">
                {data.kpis.pendingBookings}
              </p>
            </div>
            <span className="font-semibold text-[#14452B] underline">Inspect Bookings →</span>
          </Link>
        </div>
      </div>

      {/* Middle Grid: Season Control Centre + Season Timeline + Seasonal Analytics + Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Season Control Centre */}
        <div className="lg:col-span-5 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarRange className="w-4 h-4 text-[#14452B]" />
              <h2 className="font-bold text-sm text-[#17231C]">Season Control Centre</h2>
              {activeSeason && (
                <span className="px-2 py-0.5 rounded-full bg-[#E7F2EA] text-[#14452B] text-[11px] font-semibold">
                  {activeSeason.status}
                </span>
              )}
            </div>
            <Link to="/admin/seasons" className="text-xs font-semibold text-[#14452B] hover:underline">
              Manage All →
            </Link>
          </div>

          {activeSeason ? (
            <>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => transitionBooking('OPEN')}
                  className={`py-2 rounded-lg font-semibold ${
                    activeSeason.status === 'OPEN' ? 'bg-[#14452B] text-white' : 'bg-[#F5F7F5] text-[#17231C]'
                  }`}
                >
                  ✓ Open
                </button>
                <button
                  type="button"
                  onClick={() => transitionBooking('PAUSE')}
                  className={`py-2 rounded-lg font-semibold ${
                    activeSeason.status === 'PAUSED' ? 'bg-amber-600 text-white' : 'bg-[#F5F7F5] text-[#17231C]'
                  }`}
                >
                  || Pause
                </button>
                <button
                  type="button"
                  onClick={() => transitionBooking('CLOSE')}
                  className={`py-2 rounded-lg font-semibold ${
                    activeSeason.status === 'CLOSED' ? 'bg-red-700 text-white' : 'bg-[#F5F7F5] text-[#17231C]'
                  }`}
                >
                  ■ Close
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs bg-[#F5F7F5] p-3 rounded-lg">
                <div>
                  <p className="text-[#17231C]/60">Booking Opens</p>
                  <p className="font-semibold">{new Date(activeSeason.bookingOpensAt).toLocaleDateString('en-IN')}</p>
                </div>
                <div>
                  <p className="text-[#17231C]/60">Booking Closes</p>
                  <p className="font-semibold">{new Date(activeSeason.bookingClosesAt).toLocaleDateString('en-IN')}</p>
                </div>
                <div>
                  <p className="text-[#17231C]/60">Dispatch Start</p>
                  <p className="font-semibold">{new Date(activeSeason.expectedDispatchStart).toLocaleDateString('en-IN')}</p>
                </div>
                <div>
                  <p className="text-[#17231C]/60">Dispatch End</p>
                  <p className="font-semibold">{new Date(activeSeason.expectedDispatchEnd).toLocaleDateString('en-IN')}</p>
                </div>
              </div>

              <div className="flex items-center justify-between pt-1 text-xs">
                <div>
                  <p className="font-semibold">Dispatch Operations</p>
                  <p className="text-[#17231C]/65">Status: {activeSeason.dispatchStatus}</p>
                </div>
                <button
                  type="button"
                  onClick={toggleDispatch}
                  className={`px-3 py-1.5 rounded-lg font-semibold ${
                    activeSeason.dispatchStatus === 'OPEN'
                      ? 'bg-emerald-700 text-white'
                      : 'bg-[#F5F7F5] border border-[#214B35]/20 text-[#17231C]'
                  }`}
                >
                  {activeSeason.dispatchStatus === 'OPEN' ? 'Dispatch Enabled' : 'Enable Dispatch'}
                </button>
              </div>
            </>
          ) : (
            <p className="text-xs text-[#17231C]/65">No season configured yet.</p>
          )}
        </div>

        {/* Seasonal Analytics Chart */}
        <div className="lg:col-span-4 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
          <h2 className="font-bold text-sm text-[#17231C]">Seasonal Variety Demand</h2>
          <div className="h-52">
            {demand.length === 0 ? (
              <p className="text-xs text-[#17231C]/60">No booking demand data yet.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={demand}>
                  <XAxis dataKey="variety" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Area type="monotone" dataKey="totalPlants" stroke="#14452B" fill="#E7F2EA" strokeWidth={2} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        {/* Quick Actions */}
        <div className="lg:col-span-3 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
          <h2 className="font-bold text-sm text-[#17231C]">Quick Actions</h2>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <Link to="/admin/bookings" className="p-2.5 rounded-lg bg-[#F5F7F5] hover:bg-[#E7F2EA] flex flex-col items-center gap-1 text-center font-medium">
              <Plus className="w-4 h-4 text-[#14452B]" />
              <span>Bookings</span>
            </Link>
            <Link to="/admin/payments/verification" className="p-2.5 rounded-lg bg-[#F5F7F5] hover:bg-[#E7F2EA] flex flex-col items-center gap-1 text-center font-medium">
              <CheckSquare className="w-4 h-4 text-[#14452B]" />
              <span>Verify ({data.alerts.paymentsAwaitingVerification})</span>
            </Link>
            <Link to="/admin/inventory" className="p-2.5 rounded-lg bg-[#F5F7F5] hover:bg-[#E7F2EA] flex flex-col items-center gap-1 text-center font-medium">
              <Boxes className="w-4 h-4 text-[#14452B]" />
              <span>Inventory</span>
            </Link>
            <Link to="/admin/dispatch" className="p-2.5 rounded-lg bg-[#F5F7F5] hover:bg-[#E7F2EA] flex flex-col items-center gap-1 text-center font-medium">
              <Truck className="w-4 h-4 text-[#14452B]" />
              <span>Dispatch</span>
            </Link>
            <Link to="/admin/imports" className="p-2.5 rounded-lg bg-[#F5F7F5] hover:bg-[#E7F2EA] flex flex-col items-center gap-1 text-center font-medium">
              <FileSpreadsheet className="w-4 h-4 text-[#14452B]" />
              <span>Import CSV</span>
            </Link>
            <Link to="/admin/seasons" className="p-2.5 rounded-lg bg-[#F5F7F5] hover:bg-[#E7F2EA] flex flex-col items-center gap-1 text-center font-medium">
              <Send className="w-4 h-4 text-[#14452B]" />
              <span>Reminders</span>
            </Link>
            <Link to="/admin/refunds" className="p-2.5 rounded-lg bg-[#F5F7F5] hover:bg-[#E7F2EA] flex flex-col items-center gap-1 text-center font-medium">
              <Bell className="w-4 h-4 text-[#14452B]" />
              <span>Refunds ({data.alerts.pendingCancellations})</span>
            </Link>
            <Link to="/admin/settings" className="p-2.5 rounded-lg bg-[#F5F7F5] hover:bg-[#E7F2EA] flex flex-col items-center gap-1 text-center font-medium">
              <CalendarRange className="w-4 h-4 text-[#14452B]" />
              <span>Settings</span>
            </Link>
          </div>
        </div>
      </div>

      {/* Bottom Grid: Recent Bookings Table + Inventory & Variety Availability */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-3 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setActiveTab('BOOKINGS')}
                className={activeTab === 'BOOKINGS' ? 'text-[#14452B] border-b-2 border-[#14452B] pb-1' : 'text-[#17231C]/60 pb-1'}
              >
                Recent Bookings
              </button>
              <Link to="/admin/payments/verification" className="text-[#17231C]/60 hover:text-[#14452B] pb-1">
                Payment Verification ({data.alerts.paymentsAwaitingVerification})
              </Link>
              <Link to="/admin/dispatch" className="text-[#17231C]/60 hover:text-[#14452B] pb-1">
                Dispatch Queue
              </Link>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#214B35]/10 text-[#17231C]/60 uppercase">
                <tr>
                  <th className="py-2 pr-3">Booking ID</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Qty</th>
                  <th className="py-2 pr-3">Total Value</th>
                  <th className="py-2 pr-3">Payment</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#214B35]/10">
                {bookings.map((b) => (
                  <tr key={b.id}>
                    <td className="py-2.5 pr-3 font-semibold text-[#14452B]">{b.publicReference}</td>
                    <td className="py-2.5 pr-3">{b.customer.fullName}</td>
                    <td className="py-2.5 pr-3">{b.items.reduce((s, i) => s + i.quantity, 0)}</td>
                    <td className="py-2.5 pr-3 font-semibold">{formatInrFromPaise(b.totalPaise)}</td>
                    <td className="py-2.5 pr-3">{b.paymentStatus}</td>
                    <td className="py-2.5">
                      <span className="px-2 py-0.5 rounded-full bg-[#E7F2EA] text-[#14452B] font-semibold">
                        {b.bookingStatus}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm text-[#17231C]">Inventory &amp; Variety Availability</h2>
            <Link to="/admin/inventory" className="text-xs font-semibold text-[#14452B] hover:underline">
              Manage →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#214B35]/10 text-[#17231C]/60 uppercase">
                <tr>
                  <th className="py-2 pr-2">Variety</th>
                  <th className="py-2 pr-2">Physical</th>
                  <th className="py-2 pr-2">Reserved</th>
                  <th className="py-2">Available</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#214B35]/10">
                {inventory.map((inv) => {
                  const avail = Math.max(
                    0,
                    inv.qualityApprovedQty - inv.safetyBufferQty - inv.reservedQty - inv.allocatedQty
                  );
                  return (
                    <tr key={inv.id}>
                      <td className="py-2.5 pr-2 font-medium">{inv.plantVariety.name}</td>
                      <td className="py-2.5 pr-2">{inv.physicalQty.toLocaleString()}</td>
                      <td className="py-2.5 pr-2">{inv.reservedQty.toLocaleString()}</td>
                      <td className="py-2.5 font-semibold text-[#14452B]">{avail.toLocaleString()}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
