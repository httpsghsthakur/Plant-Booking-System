import { useCallback } from 'react';
import { useYearUrl } from '../../lib/seasonYear';
import {Retry} from '../../components/Feedback'
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import {
  Bell,
  Boxes,
  CalendarRange,
  CheckSquare,
  FileSpreadsheet,
  Plus,
  Search,
  Send,
  Truck,
} from 'lucide-react';
import {
  apiFetch,
  formatInrFromPaise,
  formatIstDate,
  getBookingStatusDisplay,
  getPaymentStatusDisplay,
} from '../../lib/api';

interface WorkQueueTile {
  count: number;
  topBlocker: string;
}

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
  workQueue?: {
    proofsToVerify: WorkQueueTile;
    balancesDue: WorkQueueTile;
    qcPending: WorkQueueTile;
    blockedDispatch: WorkQueueTile;
    readyToLoad: WorkQueueTile;
    holdExpiring: WorkQueueTile;
  };
  dispatchSummary?: {
    needsAction: number;
    readyForHandover: number;
    handedOverToday: number;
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
  fulfilmentStatus: string;
  operationalHoldReason?: string | null;
  totalPaise: string;
  netVerifiedPaise?: string;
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
  readySellableQty?: number;
  bookableFutureQty?: number;
  plantVariety: { name: string };
}

export function AdminDashboardPage() {
  const yearUrl = useYearUrl();
  const [failed,setFailed]=useState(false)
  const [data, setData] = useState<DashboardData | null>(null);
  const [seasons, setSeasons] = useState<SeasonItem[]>([]);
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [inventory, setInventory] = useState<InventoryRow[]>([]);
  const [demand, setDemand] = useState<Array<{ variety: string; totalPlants: number }>>([]);
  const [search, setSearch] = useState('');
  const [searching, setSearching] = useState(false);

  const loadAll = useCallback(() => {
    apiFetch<DashboardData>(yearUrl('/admin/dashboard')).then(setData).catch(() => setFailed(true));
    apiFetch<SeasonItem[]>(yearUrl('/admin/seasons')).then(setSeasons).catch(() => {});
    apiFetch<InventoryRow[]>(yearUrl('/admin/inventory')).then((r) => setInventory(r.slice(0, 6))).catch(() => {});
    apiFetch<Array<{ variety: string; totalPlants: number }>>(yearUrl('/admin/analytics/varieties'))
      .then(setDemand)
      .catch(() => {});
  }, [yearUrl]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    setSearching(true);
    const timer = window.setTimeout(() => {
      apiFetch<{ items: BookingRow[] }>(yearUrl(`/admin/bookings?q=${encodeURIComponent(search)}`))
        .then((r) => setBookings(r.items.slice(0, 8)))
        .catch(() => {})
        .finally(() => setSearching(false));
    }, search ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [yearUrl, search]);

  const activeSeason = seasons[0];

  if(failed)return <Retry/>
  if (!data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-8 w-48 rounded-lg bg-stone-200" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 rounded-xl bg-white border border-stone-200" />
          ))}
        </div>
      </div>
    );
  }

  const wq = data.workQueue;
  const ds = data.dispatchSummary ?? {
    needsAction: wq?.blockedDispatch?.count ?? '—',
    readyForHandover: wq?.readyToLoad?.count ?? '—',
    handedOverToday: "—",
  };
  const queueTiles = [
    {
      title: 'Proofs to verify',
      count: wq?.proofsToVerify.count ?? data.alerts.paymentsAwaitingVerification,
      blocker: wq?.proofsToVerify.topBlocker ?? 'Awaiting bank/UPI match',
      to: '/admin/payments/verification?tab=REVIEW',
      tone: 'bg-amber-50/90 border-amber-200 text-amber-950',
    },
    {
      title: 'Balances due',
      count: wq?.balancesDue?.count ?? '—',
      blocker: wq?.balancesDue.topBlocker ?? 'Full payment required before dispatch',
      to: '/admin/bookings?status=CONFIRMED',
      tone: 'bg-stone-50 border-stone-200 text-[#17231C]',
    },
    {
      title: 'Hold expiring',
      count: wq?.holdExpiring?.count ?? '—',
      blocker: wq?.holdExpiring.topBlocker ?? '24h hold expiring within 6h',
      to: '/admin/bookings?status=HOLD_EXPIRING',
      tone: 'bg-amber-50/70 border-amber-200 text-amber-950',
    },
  ];

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-[#17231C]">Nursery overview</h1>
          <p className="text-xs text-[#17231C]/65">
            Nursery Operations • {activeSeason?.name ?? 'Seasonal Control'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <label htmlFor="dashboard-booking-search" className="sr-only">
              Search bookings
            </label>
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-[#17231C]/45" />
            <input
              id="dashboard-booking-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search bookings (ref, grower, mobile)..."
              className="pl-9 pr-3 py-2 rounded-lg bg-white border border-[#214B35]/15 text-xs w-64 sm:w-72"
            />
          </div>
          <Link
            to="/admin/bookings?new=1"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#14452B] text-white text-xs font-semibold hover:bg-[#0F3822]"
          >
            <Plus className="w-3.5 h-3.5" />
            New booking
          </Link>
        </div>
      </div>

      {/* 7 KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-3">
        {[
          { label: 'Total Bookings', value: data.kpis.totalBookings.toLocaleString() },
          { label: 'Plants Booked', value: data.kpis.plantsBooked.toLocaleString() },
          { label: 'Gross Booking Value', value: formatInrFromPaise(data.kpis.totalBookingValuePaise) },
          { label: 'Net Verified Collected', value: formatInrFromPaise(data.kpis.netVerifiedPaymentsPaise) },
          { label: 'Outstanding', value: formatInrFromPaise(data.kpis.outstandingBalancePaise) },
          { label: 'Fully Paid', value: data.kpis.fullyPaidBookings.toLocaleString() },
          {label:'Plants available',value:data.kpis.plantsAvailable?.toLocaleString()??'—'},
          { label: 'Plants Dispatched', value: data.kpis.plantsDispatched.toLocaleString() },
        ].map((k) => (
          <div key={k.label} className="bg-white rounded-xl border border-[#214B35]/10 p-3.5">
            <p className="text-[11px] text-[#17231C]/65">{k.label}</p>
            <p className="text-xl font-bold text-[#183D2B] mt-1 tabular-nums">{k.value}</p>
          </div>
        ))}
      </div>

      {/* Single Dispatch Card */}
      <div className="bg-white rounded-xl border border-[#214B35]/15 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-[#14452B]" />
            <h2 className="font-bold text-sm text-[#14452B]">Dispatch</h2>
          </div>
          <Link to="/admin/dispatch" className="text-xs font-semibold text-[#14452B] hover:underline">
            Open Dispatch →
          </Link>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <Link
            to="/admin/dispatch?tab=NEEDS_ACTION"
            className="p-3.5 rounded-xl border bg-amber-50/70 border-amber-200 text-amber-950 hover:brightness-95 flex items-center justify-between"
          >
            <span className="font-bold">Needs action</span>
            <span className="text-xl font-extrabold tabular-nums">{ds.needsAction}</span>
          </Link>
          <Link
            to="/admin/dispatch?tab=READY_FOR_HANDOVER"
            className="p-3.5 rounded-xl border bg-[#E7F2EA]/80 border-[#14452B]/25 text-[#0F3822] hover:brightness-95 flex items-center justify-between"
          >
            <span className="font-bold">Ready for handover</span>
            <span className="text-xl font-extrabold tabular-nums">{ds.readyForHandover}</span>
          </Link>
          <Link
            to="/admin/dispatch?tab=DONE&today=1"
            className="p-3.5 rounded-xl border bg-stone-50 border-stone-200 text-[#17231C] hover:brightness-95 flex items-center justify-between"
          >
            <span className="font-bold">Handed over today</span>
            <span className="text-xl font-extrabold tabular-nums">{ds.handedOverToday}</span>
          </Link>
        </div>
      </div>

      {/* Work Queue */}
      <div className="bg-white rounded-xl border border-[#214B35]/15 p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-bold text-sm text-[#14452B]">Operations Work Queue</h2>
          <span className="text-[11px] text-[#17231C]/60">
            Live blockers across payment verification, 24h holds, QC &amp; dispatch
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {queueTiles.map((tile) => (
            <Link
              key={tile.title}
              to={tile.to}
              className={`p-3.5 rounded-xl border transition-colors hover:brightness-95 flex flex-col justify-between gap-2 ${tile.tone}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-bold">{tile.title}</p>
                  <p className="text-[11px] opacity-75 mt-0.5">{tile.blocker}</p>
                </div>
                <span className="text-xl font-extrabold tabular-nums">{tile.count}</span>
              </div>
              <span className="font-semibold underline text-[11px]">Open queue →</span>
            </Link>
          ))}
        </div>
      </div>

      {/* Middle Grid: Season Status (Read-Only) + Demand Chart + Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarRange className="w-4 h-4 text-[#14452B]" />
              <h2 className="font-bold text-sm text-[#17231C]">Active Season Summary</h2>
              {activeSeason && (
                <span className="px-2 py-0.5 rounded-full bg-[#E7F2EA] text-[#14452B] text-[11px] font-semibold">
                  {activeSeason.status}
                </span>
              )}
            </div>
            <Link to="/admin/seasons" className="text-xs font-semibold text-[#14452B] hover:underline">
              Seasons &amp; Booking →
            </Link>
          </div>

          {activeSeason ? (
            <div className="grid grid-cols-2 gap-3 text-xs bg-[#F5F7F5] p-3 rounded-lg">
              <div>
                <p className="text-[#17231C]/60">Booking Status</p>
                <p className="font-bold text-[#14452B]">{activeSeason.status}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Dispatch Operations</p>
                <p className="font-bold text-[#17231C]">{activeSeason.dispatchStatus}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Booking Opens</p>
                <p className="font-semibold">{formatIstDate(activeSeason.bookingOpensAt)}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Booking Closes</p>
                <p className="font-semibold">{formatIstDate(activeSeason.bookingClosesAt)}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Dispatch Start</p>
                <p className="font-semibold">{formatIstDate(activeSeason.expectedDispatchStart)}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Dispatch End</p>
                <p className="font-semibold">{formatIstDate(activeSeason.expectedDispatchEnd)}</p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-[#17231C]/65">No season configured yet.</p>
          )}
        </div>

        <div className="lg:col-span-4 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
          <h2 className="font-bold text-sm text-[#17231C]">Seasonal Variety Demand</h2>
          <div className="h-44">
            {demand.length === 0 ? (
              <p className="text-xs text-[#17231C]/60">No booking demand data yet.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={demand}>
                  <XAxis dataKey="variety" tick={{ fontSize: 10 }} />
                  <YAxis allowDecimals={false} width={42} tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="totalPlants" name="Plants" maxBarSize={56} fill="#35644b" radius={[4,4,0,0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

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
              <span>CSV Imports</span>
            </Link>
            <Link to="/admin/analytics" className="p-2.5 rounded-lg bg-[#F5F7F5] hover:bg-[#E7F2EA] flex flex-col items-center gap-1 text-center font-medium">
              <Send className="w-4 h-4 text-[#14452B]" />
              <span>Reports</span>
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

      {/* Bottom Grid: Recent Bookings Search Results + Ready vs Future Stock */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold text-sm text-[#17231C]">
                {search.trim() ? `Booking Search Results (${bookings.length})` : `Recent Bookings (${bookings.length})`}
              </h2>
              <p className="text-[11px] text-[#17231C]/60">
                Scope: active bookings by booking reference, customer name, or mobile.
              </p>
            </div>
            <Link to="/admin/bookings" className="text-xs font-semibold text-[#14452B] hover:underline">
              All Bookings →
            </Link>
          </div>

          <div className="overflow-x-auto">
            {searching ? (
              <p className="py-6 text-center text-xs text-[#17231C]/60">Searching bookings...</p>
            ) : bookings.length === 0 ? (
              <div className="py-6 text-center text-xs text-[#17231C]/65 space-y-2">
                <p>No bookings matched "{search.trim()}".</p>
                {search.trim() && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    className="px-3 py-1 rounded-lg border border-stone-300 font-semibold hover:bg-stone-50"
                  >
                    Clear search
                  </button>
                )}
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-[#214B35]/10 text-[#17231C]/60 uppercase">
                  <tr>
                    <th className="py-2 pr-3">Booking ID</th>
                    <th className="py-2 pr-3">Customer</th>
                    <th className="py-2 pr-3">Net Verified</th>
                    <th className="py-2 pr-3">Total</th>
                    <th className="py-2 pr-3">Payment</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#214B35]/10">
                  {bookings.map((b) => {
                    const disp = getBookingStatusDisplay(b.bookingStatus, b.operationalHoldReason);
                    const badgeClass =
                      disp.tone === 'emerald'
                        ? 'bg-[#E7F2EA] text-[#14452B]'
                        : disp.tone === 'red'
                          ? 'bg-red-100 text-red-800'
                          : disp.tone === 'amber'
                            ? 'bg-amber-100 text-amber-900'
                            : 'bg-stone-100 text-stone-700';
                    return (
                      <tr key={b.id}>
                        <td className="py-2.5 pr-3 font-semibold text-[#14452B]">{b.publicReference}</td>
                        <td className="py-2.5 pr-3">{b.customer.fullName}</td>
                        <td className="py-2.5 pr-3 font-semibold tabular-nums">
                          {b.netVerifiedPaise==null?'—':formatInrFromPaise(b.netVerifiedPaise)}
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums">{formatInrFromPaise(b.totalPaise)}</td>
                        <td className="py-2.5 pr-3">{getPaymentStatusDisplay(b.paymentStatus)}</td>
                        <td className="py-2.5">
                          <span className={`px-2 py-0.5 rounded-full font-semibold ${badgeClass}`}>
                            {disp.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-bold text-sm text-[#17231C]">Stock Readiness</h2>
            <Link to="/admin/inventory" className="text-xs font-semibold text-[#14452B] hover:underline">
              Manage Lots →
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#214B35]/10 text-[#17231C]/60 uppercase">
                <tr>
                  <th className="py-2 pr-2">Variety</th>
                  <th className="py-2 pr-2">Sellable Now</th>
                  <th className="py-2 pr-2">Future</th>
                  <th className="py-2">Reserved</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#214B35]/10">
                {inventory.map((inv) => {
                  const readyNow =
                    inv.readySellableQty ??
                    Math.max(0, inv.qualityApprovedQty - inv.safetyBufferQty - inv.reservedQty - inv.allocatedQty);
                  return (
                    <tr key={inv.id}>
                      <td className="py-2.5 pr-2 font-medium">{inv.plantVariety.name}</td>
                      <td className="py-2.5 pr-2 font-semibold text-[#14452B]">{readyNow.toLocaleString()}</td>
                      <td className="py-2.5 pr-2 text-[#17231C]/75">{(inv.bookableFutureQty ?? 0).toLocaleString()}</td>
                      <td className="py-2.5">{inv.reservedQty.toLocaleString()}</td>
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
