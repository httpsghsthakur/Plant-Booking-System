import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { AlertTriangle, Download } from 'lucide-react';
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
  recentActivity: Array<{
    id: string;
    bookingReference: string;
    machine: string;
    previousStatus: string;
    newStatus: string;
    reason: string | null;
    createdAt: string;
  }>;
}

interface VarietyDemand {
  variety: string;
  totalPlants: number;
  totalValuePaise: string;
}

export function AdminDashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [demand, setDemand] = useState<VarietyDemand[]>([]);

  useEffect(() => {
    apiFetch<DashboardData>('/admin/dashboard').then(setData);
    apiFetch<VarietyDemand[]>('/admin/analytics/varieties').then(setDemand).catch(() => {});
  }, []);

  if (!data) return <div className="text-sm">Loading dashboard metrics...</div>;

  const kpis = [
    { label: 'Total Bookings', value: data.kpis.totalBookings.toLocaleString() },
    { label: 'Confirmed Bookings', value: data.kpis.confirmedBookings.toLocaleString() },
    { label: 'Fully Paid', value: data.kpis.fullyPaidBookings.toLocaleString() },
    { label: 'Plants Booked', value: data.kpis.plantsBooked.toLocaleString() },
    { label: 'Plants Available', value: data.kpis.plantsAvailable.toLocaleString() },
    { label: 'Plants Dispatched', value: data.kpis.plantsDispatched.toLocaleString() },
    { label: 'Booking Value', value: formatInrFromPaise(data.kpis.totalBookingValuePaise) },
    { label: 'Net Verified Paid', value: formatInrFromPaise(data.kpis.netVerifiedPaymentsPaise) },
    { label: 'Outstanding Balance', value: formatInrFromPaise(data.kpis.outstandingBalancePaise) },
    { label: 'Total Customers', value: data.kpis.totalCustomers.toLocaleString() },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#214B35]">Operations &amp; Finance Dashboard</h1>
          <p className="text-xs text-[#17231C]/70">Live metrics derived directly from PostgreSQL records.</p>
        </div>
        <a
          href="/api/v1/admin/reports/export"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#214B35] text-white text-xs font-semibold hover:bg-[#1a3c2a]"
        >
          <Download className="w-4 h-4" />
          Export Safe CSV
        </a>
      </div>

      {/* Operational Alerts */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Link
          to="/admin/payments/verification"
          className="bg-amber-50 border border-amber-200 rounded-xl p-4 flex items-center gap-3 hover:bg-amber-100/70"
        >
          <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0" />
          <div>
            <p className="text-lg font-bold text-amber-900">{data.alerts.paymentsAwaitingVerification}</p>
            <p className="text-xs text-amber-800">Payments Awaiting Verification</p>
          </div>
        </Link>
        <Link
          to="/admin/refunds"
          className="bg-white border border-[#214B35]/15 rounded-xl p-4 flex items-center gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-[#214B35] shrink-0" />
          <div>
            <p className="text-lg font-bold">{data.alerts.pendingCancellations}</p>
            <p className="text-xs text-[#17231C]/70">Pending Cancellation Requests</p>
          </div>
        </Link>
        <Link
          to="/admin/payments/verification"
          className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-center gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-red-700 shrink-0" />
          <div>
            <p className="text-lg font-bold text-red-900">{data.alerts.duplicateTransactionReferences}</p>
            <p className="text-xs text-red-800">Duplicate UTR / Proof Flags</p>
          </div>
        </Link>
      </div>

      {/* KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
        {kpis.map((k) => (
          <div key={k.label} className="bg-white rounded-xl border border-[#214B35]/15 p-4">
            <p className="text-xs text-[#17231C]/65">{k.label}</p>
            <p className="text-xl font-bold text-[#214B35] mt-1">{k.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-[#214B35]/15 p-5">
          <h2 className="font-bold text-sm text-[#214B35] mb-4">Variety Demand (Plants Booked)</h2>
          <div className="h-64">
            {demand.length === 0 ? (
              <p className="text-xs text-[#17231C]/60">No booking demand data yet.</p>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={demand}>
                  <XAxis dataKey="variety" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} />
                  <Tooltip />
                  <Bar dataKey="totalPlants" fill="#214B35" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="bg-white rounded-xl border border-[#214B35]/15 p-5">
          <h2 className="font-bold text-sm text-[#214B35] mb-4">Recent Activity</h2>
          <div className="space-y-2.5 max-h-64 overflow-y-auto text-xs">
            {data.recentActivity.map((ev) => (
              <div key={ev.id} className="p-2.5 rounded-lg bg-[#F7F5EE] flex justify-between gap-2">
                <div>
                  <span className="font-semibold">{ev.bookingReference}</span>: {ev.previousStatus} →{' '}
                  <span className="font-semibold text-[#214B35]">{ev.newStatus}</span>
                  {ev.reason && <p className="text-[#17231C]/70 mt-0.5">{ev.reason}</p>}
                </div>
                <span className="text-[#17231C]/50 shrink-0">
                  {new Date(ev.createdAt).toLocaleDateString('en-IN')}
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
