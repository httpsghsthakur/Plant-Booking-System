import React, { useEffect, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Bell,
  Calendar,
  CheckCircle2,
  CreditCard,
  FileText,
  Headphones,
  Home,
  Leaf,
  MapPin,
  Megaphone,
  Plus,
  Sprout,
  Truck,
  UploadCloud,
  User,
} from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

interface CustomerBooking {
  id: string;
  publicReference: string;
  bookingStatus: string;
  paymentStatus: string;
  fulfilmentStatus: string;
  totalPaise: string;
  requiredAdvancePaise?: string;
  createdAt: string;
  season: {
    name: string;
    expectedDispatchStart?: string;
    expectedDispatchEnd?: string;
    finalPaymentDeadline?: string | null;
  };
  items: Array<{ id?: string; varietyNameSnapshot?: string; quantity: number }>;
}

interface SeasonInfo {
  id: string;
  name: string;
  status: string;
  bookingOpensAt: string;
  bookingClosesAt: string;
  expectedDispatchStart: string;
  expectedDispatchEnd: string;
  finalPaymentDeadline: string | null;
}

export function AccountDashboardPage() {
  const { user } = useAuth();
  const location = useLocation();
  const [bookings, setBookings] = useState<CustomerBooking[]>([]);
  const [seasons, setSeasons] = useState<SeasonInfo[]>([]);
  const [tab, setTab] = useState<'ACTIVE' | 'COMPLETED' | 'CANCELLED'>('ACTIVE');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      apiFetch<CustomerBooking[]>('/bookings').catch(() => []),
      apiFetch<SeasonInfo[]>('/seasons').catch(() => []),
    ])
      .then(([bList, sList]) => {
        setBookings(bList);
        setSeasons(sList);
      })
      .finally(() => setLoading(false));
  }, []);

  const activeSeason = seasons[0];
  const activeBookings = bookings.filter(
    (b) => b.bookingStatus !== 'COMPLETED' && b.bookingStatus !== 'CANCELLED' && b.bookingStatus !== 'EXPIRED'
  );
  const completedBookings = bookings.filter((b) => b.bookingStatus === 'COMPLETED');
  const cancelledBookings = bookings.filter(
    (b) => b.bookingStatus === 'CANCELLED' || b.bookingStatus === 'EXPIRED'
  );
  const visibleBookings =
    tab === 'ACTIVE' ? activeBookings : tab === 'COMPLETED' ? completedBookings : cancelledBookings;

  const totalPlants = bookings.reduce(
    (sum, b) => sum + b.items.reduce((s, i) => s + Number(i.quantity || 0), 0),
    0
  );
  const totalValuePaise = bookings.reduce((sum, b) => sum + BigInt(b.totalPaise || '0'), 0n);

  const sidebarItems = [
    { to: '/account', label: 'Dashboard', icon: Home },
    { to: '/account/bookings', label: 'My Bookings', icon: Sprout },
    { to: '/booking/checkout', label: 'Book Plants', icon: Plus },
    { to: '/policies', label: 'Policies & Receipts', icon: FileText },
    { to: '/contact', label: 'Support', icon: Headphones },
  ];

  return (
    <div className="min-h-[calc(100vh-4rem)] flex bg-[#F5F7F5] pb-20 md:pb-0">
      {/* Desktop Deep Forest Green Sidebar */}
      <aside className="hidden lg:flex w-64 flex-col bg-[#0F3822] text-white shrink-0 justify-between">
        <div className="p-4 space-y-6">
          <div className="px-2 py-1 border-b border-white/10 pb-4">
            <p className="text-xs text-[#C5A46B] font-semibold uppercase tracking-wider">Customer Portal</p>
            <p className="text-sm font-bold truncate mt-0.5">{user?.fullName ?? 'Valued Grower'}</p>
          </div>
          <nav className="space-y-1">
            {sidebarItems.map((item) => {
              const Icon = item.icon;
              const active = location.pathname === item.to;
              return (
                <Link
                  key={item.to}
                  to={item.to}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                    active ? 'bg-white/15 text-white' : 'text-white/75 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="p-4 border-t border-white/10 text-xs text-white/70">
          <p className="font-semibold text-white">Quality Walnut Plants</p>
          <p>from Kishtwar, J&amp;K</p>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full space-y-6">
        {/* Top Greeting & Season Pill */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-[#17231C]">Customer Dashboard</h1>
            <p className="text-xs sm:text-sm text-[#17231C]/70">
              Welcome back, {user?.fullName ?? 'Customer'}
            </p>
          </div>
          {activeSeason && (
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white border border-[#214B35]/15 text-xs font-semibold text-[#214B35]">
              <Calendar className="w-4 h-4" />
              <span>{activeSeason.name}</span>
            </div>
          )}
        </div>

        {/* Pre-booking Banner */}
        <div className="rounded-xl bg-[#E7F2EA] border border-[#214B35]/15 p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-white text-[#214B35] flex items-center justify-center shrink-0">
              <Megaphone className="w-5 h-5" />
            </div>
            <div>
              <p className="font-bold text-[#17231C] text-sm sm:text-base">
                {activeSeason ? `Pre-booking is ${activeSeason.status}` : 'Seasonal Walnut Pre-Booking'}
              </p>
              <p className="text-xs text-[#17231C]/75">
                Confirm plants with 10% verified advance.
                {activeSeason && (
                  <>
                    {' '}
                    | Booking: {new Date(activeSeason.bookingOpensAt).toLocaleDateString('en-IN')} –{' '}
                    {new Date(activeSeason.bookingClosesAt).toLocaleDateString('en-IN')} | Dispatch:{' '}
                    {new Date(activeSeason.expectedDispatchStart).toLocaleDateString('en-IN')} –{' '}
                    {new Date(activeSeason.expectedDispatchEnd).toLocaleDateString('en-IN')}
                  </>
                )}
              </p>
            </div>
          </div>
          <Link
            to="/booking/checkout"
            className="px-4 py-2 rounded-lg bg-[#14452B] text-white text-xs sm:text-sm font-semibold hover:bg-[#0F3822]"
          >
            Book More Plants →
          </Link>
        </div>

        {/* 5 KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
          <div className="bg-white rounded-xl border border-[#214B35]/10 p-4">
            <p className="text-xs text-[#17231C]/65">Total Bookings</p>
            <p className="text-2xl font-bold text-[#17231C] mt-1">{bookings.length}</p>
            <p className="text-[11px] text-[#214B35] mt-0.5">
              {bookings.filter((b) => b.bookingStatus === 'CONFIRMED').length} Confirmed
            </p>
          </div>
          <div className="bg-white rounded-xl border border-[#214B35]/10 p-4">
            <p className="text-xs text-[#17231C]/65">Total Plants</p>
            <p className="text-2xl font-bold text-[#17231C] mt-1">{totalPlants.toLocaleString()}</p>
            <p className="text-[11px] text-[#17231C]/60 mt-0.5">Across all bookings</p>
          </div>
          <div className="bg-white rounded-xl border border-[#214B35]/10 p-4">
            <p className="text-xs text-[#17231C]/65">Total Booking Value</p>
            <p className="text-2xl font-bold text-[#17231C] mt-1">{formatInrFromPaise(totalValuePaise)}</p>
            <p className="text-[11px] text-[#17231C]/60 mt-0.5">Fixed seasonal pricing</p>
          </div>
          <div className="bg-white rounded-xl border border-[#214B35]/10 p-4">
            <p className="text-xs text-[#17231C]/65">Active Bookings</p>
            <p className="text-2xl font-bold text-[#214B35] mt-1">{activeBookings.length}</p>
            <p className="text-[11px] text-[#17231C]/60 mt-0.5">Click View for ledger balance</p>
          </div>
          <div className="bg-white rounded-xl border border-[#214B35]/10 p-4 col-span-2 sm:col-span-1">
            <p className="text-xs text-[#17231C]/65">Next Dispatch Window</p>
            <p className="text-sm font-bold text-[#17231C] mt-1.5">
              {activeSeason
                ? `${new Date(activeSeason.expectedDispatchStart).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })} – ${new Date(activeSeason.expectedDispatchEnd).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })}`
                : 'Per Season Schedule'}
            </p>
            <p className="text-[11px] text-[#17231C]/60 mt-0.5">{activeSeason?.name ?? '—'}</p>
          </div>
        </div>

        {/* Main Grid: My Bookings + Season Progress */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-8 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-base text-[#17231C]">My Bookings</h2>
              <div className="flex gap-2 text-xs">
                {(['ACTIVE', 'COMPLETED', 'CANCELLED'] as const).map((tKey) => (
                  <button
                    key={tKey}
                    type="button"
                    onClick={() => setTab(tKey)}
                    className={`px-3 py-1 rounded-full font-medium ${
                      tab === tKey ? 'bg-[#14452B] text-white' : 'bg-[#F5F7F5] text-[#17231C]/75'
                    }`}
                  >
                    {tKey === 'ACTIVE'
                      ? `Active (${activeBookings.length})`
                      : tKey === 'COMPLETED'
                      ? `Completed (${completedBookings.length})`
                      : `Cancelled (${cancelledBookings.length})`}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <p className="text-sm text-[#17231C]/60">Loading bookings...</p>
            ) : visibleBookings.length === 0 ? (
              <div className="p-8 text-center bg-[#F5F7F5] rounded-xl space-y-3">
                <p className="text-sm text-[#17231C]/70">No bookings in this view.</p>
                <Link
                  to="/plants"
                  className="inline-block px-4 py-2 rounded-lg bg-[#14452B] text-white text-xs font-semibold"
                >
                  Browse Walnut Plants
                </Link>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#214B35]/10 text-[#17231C]/60 uppercase">
                    <tr>
                      <th className="py-2.5 pr-3">Booking ID</th>
                      <th className="py-2.5 pr-3">Plants</th>
                      <th className="py-2.5 pr-3">Total Value</th>
                      <th className="py-2.5 pr-3">Payment</th>
                      <th className="py-2.5 pr-3">Status</th>
                      <th className="py-2.5 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#214B35]/10">
                    {visibleBookings.map((b) => (
                      <tr key={b.id} className="hover:bg-[#F5F7F5]">
                        <td className="py-3 pr-3 font-bold text-[#14452B]">{b.publicReference}</td>
                        <td className="py-3 pr-3">
                          {b.items.reduce((s, i) => s + Number(i.quantity || 0), 0)} plants
                        </td>
                        <td className="py-3 pr-3 font-semibold">{formatInrFromPaise(b.totalPaise)}</td>
                        <td className="py-3 pr-3">{b.paymentStatus}</td>
                        <td className="py-3 pr-3">
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 font-semibold">
                            {b.bookingStatus}
                          </span>
                        </td>
                        <td className="py-3 text-right">
                          <Link
                            to={`/account/bookings/${b.id}`}
                            className="font-semibold text-[#14452B] hover:underline"
                          >
                            View →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="xl:col-span-4 space-y-4">
            <div className="bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
              <h2 className="font-bold text-sm text-[#17231C] flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#14452B]" />
                Season Progress
              </h2>
              <div className="grid grid-cols-3 gap-2 text-center text-[11px] pt-2">
                <div className="p-2 rounded-lg bg-[#E7F2EA] text-[#14452B] font-semibold">
                  1. Pre-Booking
                  <div className="font-normal mt-0.5">{activeSeason?.status ?? '—'}</div>
                </div>
                <div className="p-2 rounded-lg bg-[#F5F7F5] text-[#17231C]/75 font-semibold">
                  2. Preparation
                  <div className="font-normal mt-0.5">Quality Check</div>
                </div>
                <div className="p-2 rounded-lg bg-[#F5F7F5] text-[#17231C]/75 font-semibold">
                  3. Dispatch
                  <div className="font-normal mt-0.5">100% Paid</div>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
              <h2 className="font-bold text-sm text-[#17231C]">Need Help?</h2>
              <p className="text-xs text-[#17231C]/70">
                For booking, payment verification, or delivery queries, contact Kishtwar Gold Nuts LLP support.
              </p>
              <Link
                to="/contact"
                className="block text-center w-full py-2 rounded-lg border border-[#214B35]/20 text-xs font-semibold text-[#14452B] hover:bg-[#F5F7F5]"
              >
                Contact Support
              </Link>
            </div>
          </div>
        </div>
      </div>

      {/* Fixed Mobile Bottom Navigation */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 bg-[#0F3822] text-white border-t border-white/10 grid grid-cols-5 text-[10px] py-2 z-40">
        <Link to="/" className="flex flex-col items-center gap-0.5 text-white/80">
          <Home className="w-4 h-4" />
          <span>Home</span>
        </Link>
        <Link to="/booking/checkout" className="flex flex-col items-center gap-0.5 text-white/80">
          <Leaf className="w-4 h-4" />
          <span>Book Plants</span>
        </Link>
        <Link to="/account" className="flex flex-col items-center gap-0.5 text-[#C5A46B] font-semibold">
          <FileText className="w-4 h-4" />
          <span>My Bookings</span>
        </Link>
        <Link to="/policies" className="flex flex-col items-center gap-0.5 text-white/80">
          <CreditCard className="w-4 h-4" />
          <span>Policies</span>
        </Link>
        <Link to="/contact" className="flex flex-col items-center gap-0.5 text-white/80">
          <User className="w-4 h-4" />
          <span>Support</span>
        </Link>
      </nav>
    </div>
  );
}

interface BookingDetailResponse {
  booking: {
    id: string;
    publicReference: string;
    bookingStatus: string;
    paymentStatus: string;
    fulfilmentStatus: string;
    totalPaise: string;
    requiredAdvancePaise: string;
    season: {
      name: string;
      finalPaymentDeadline: string | null;
      expectedDispatchStart: string;
      expectedDispatchEnd: string;
    };
    items: Array<{ id: string; varietyNameSnapshot: string; quantity: number; unitPricePaise: string; lineTotalPaise: string }>;
    documents: Array<{ id: string; documentNumber: string; documentType: string }>;
    dispatches: Array<{ id: string; publicReference: string; trackingReference: string | null; vehicleNumber: string | null }>;
  };
  paymentSummary: {
    totalPaise: string;
    netVerifiedPaise: string;
    pendingVerificationPaise: string;
    outstandingPaise: string;
    paidPercent: number;
    dispatchFinanciallyEligible: boolean;
  };
}

export function AccountBookingDetailPage() {
  const { bookingId } = useParams<{ bookingId: string }>();
  const { t } = useTranslation();
  const [data, setData] = useState<BookingDetailResponse | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelMsg, setCancelMsg] = useState('');

  useEffect(() => {
    if (!bookingId) return;
    apiFetch<BookingDetailResponse>(`/bookings/${bookingId}`).then(setData);
  }, [bookingId]);

  if (!data) return <div className="max-w-5xl mx-auto p-6 text-sm">Loading booking details...</div>;
  const { booking, paymentSummary } = data;
  const remainingPct = Math.max(0, 100 - paymentSummary.paidPercent);

  const steps = [
    { label: 'Booked (Advance Paid)', done: booking.bookingStatus === 'CONFIRMED' || booking.bookingStatus === 'COMPLETED' },
    { label: 'Preparing Plants', done: ['PREPARING', 'READY', 'PARTIALLY_DISPATCHED', 'DISPATCHED', 'DELIVERED', 'COMPLETED'].includes(booking.fulfilmentStatus) },
    { label: 'Final Payment', done: paymentSummary.dispatchFinanciallyEligible },
    { label: 'Ready for Dispatch', done: ['READY', 'PARTIALLY_DISPATCHED', 'DISPATCHED', 'DELIVERED', 'COMPLETED'].includes(booking.fulfilmentStatus) },
    { label: 'Dispatched', done: ['DISPATCHED', 'DELIVERED', 'COLLECTED', 'COMPLETED'].includes(booking.fulfilmentStatus) },
  ];

  const requestCancellation = async () => {
    if (!cancelReason.trim()) return;
    await apiFetch(`/bookings/${booking.id}/cancellation-request`, {
      method: 'POST',
      body: JSON.stringify({ reason: cancelReason }),
    });
    setCancelMsg('Cancellation request submitted for administrative review.');
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="bg-white rounded-2xl border border-[#214B35]/15 p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold text-[#17231C]">Booking #{booking.publicReference}</h1>
              <span className="px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 text-xs font-semibold">
                {booking.bookingStatus}
              </span>
            </div>
            <p className="text-xs text-[#17231C]/65 mt-0.5">{booking.season.name}</p>
          </div>
          <Link to="/account" className="text-xs font-semibold text-[#14452B] hover:underline">
            ← Back to Dashboard
          </Link>
        </div>

        {/* 5-step horizontal progress stepper */}
        <div className="grid grid-cols-5 gap-2 text-center text-[11px]">
          {steps.map((s) => (
            <div key={s.label} className="flex flex-col items-center gap-1.5">
              <div
                className={`w-7 h-7 rounded-full flex items-center justify-center border ${
                  s.done ? 'bg-[#14452B] border-[#14452B] text-white' : 'bg-white border-[#214B35]/25 text-[#17231C]/40'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <span className={s.done ? 'font-semibold text-[#14452B]' : 'text-[#17231C]/60'}>{s.label}</span>
            </div>
          ))}
        </div>

        {/* 3-Column Card Row: Payment Summary, Payment Proof, Dispatch & Delivery */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-xl bg-[#F5F7F5] border border-[#214B35]/10 p-4 space-y-2.5 text-sm">
            <h2 className="font-bold text-[#14452B] flex items-center gap-1.5">
              <CreditCard className="w-4 h-4" /> Payment Summary
            </h2>
            <div className="flex justify-between text-xs">
              <span>{t('booking.totalAmount')}</span>
              <span className="font-bold">{formatInrFromPaise(paymentSummary.totalPaise)}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span>{t('booking.advancePaid')}</span>
              <span className="font-bold text-[#14452B]">{formatInrFromPaise(paymentSummary.netVerifiedPaise)}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span>{t('booking.remainingPayment')}</span>
              <span className="font-bold text-amber-800">{formatInrFromPaise(paymentSummary.outstandingPaise)}</span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-white overflow-hidden border border-[#214B35]/15">
              <div className="h-full bg-[#14452B]" style={{ width: `${paymentSummary.paidPercent}%` }} />
            </div>
            <p className="text-[11px] font-semibold text-[#14452B]">
              {paymentSummary.paidPercent}% paid — {remainingPct}% remaining
            </p>
            {BigInt(paymentSummary.outstandingPaise) > 0n && (
              <Link
                to={`/booking/payment/${booking.id}`}
                className="block text-center w-full py-2 rounded-lg bg-[#14452B] text-white text-xs font-semibold hover:bg-[#0F3822]"
              >
                {t('booking.payRemaining')} ({formatInrFromPaise(paymentSummary.outstandingPaise)})
              </Link>
            )}
          </div>

          <div className="rounded-xl bg-[#F5F7F5] border border-[#214B35]/10 p-4 flex flex-col justify-between text-xs space-y-3">
            <div>
              <h2 className="font-bold text-sm text-[#14452B] flex items-center gap-1.5 mb-1">
                <UploadCloud className="w-4 h-4" /> Payment Proof
              </h2>
              <p className="text-[#17231C]/70">
                Upload payment screenshot for advance or remaining instalment.
              </p>
            </div>
            <Link
              to={`/booking/payment/${booking.id}`}
              className="border-2 border-dashed border-[#214B35]/25 rounded-xl p-5 text-center hover:bg-white transition-colors space-y-1"
            >
              <UploadCloud className="w-6 h-6 mx-auto text-[#14452B]" />
              <p className="font-semibold text-[#14452B]">Click to upload payment screenshot</p>
              <p className="text-[11px] text-[#17231C]/60">JPG, PNG, WEBP, PDF (Max 10 MB)</p>
            </Link>
          </div>

          <div className="rounded-xl bg-[#F5F7F5] border border-[#214B35]/10 p-4 space-y-2.5 text-xs">
            <h2 className="font-bold text-sm text-[#14452B] flex items-center gap-1.5">
              <Truck className="w-4 h-4" /> Dispatch &amp; Delivery
            </h2>
            <div className="flex items-start gap-2">
              <Calendar className="w-4 h-4 text-[#14452B] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">Expected Dispatch Window</p>
                <p className="text-[#17231C]/75">
                  {new Date(booking.season.expectedDispatchStart).toLocaleDateString('en-IN')} –{' '}
                  {new Date(booking.season.expectedDispatchEnd).toLocaleDateString('en-IN')}
                </p>
              </div>
            </div>
            {booking.season.finalPaymentDeadline && (
              <div className="flex items-start gap-2">
                <Bell className="w-4 h-4 text-[#14452B] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">Final Payment Deadline</p>
                  <p className="text-[#17231C]/75">
                    {new Date(booking.season.finalPaymentDeadline).toLocaleDateString('en-IN')}
                  </p>
                </div>
              </div>
            )}
            <div className="p-2.5 rounded-lg bg-white border border-[#214B35]/10 text-[11px] text-[#17231C]/75">
              {paymentSummary.dispatchFinanciallyEligible
                ? t('booking.clearedForDispatch')
                : 'Dispatch will be initiated after 100% payment verification and plant readiness.'}
            </div>
          </div>
        </div>

        {/* Line items */}
        <div>
          <h2 className="font-bold text-sm text-[#14452B] mb-2">Plants Booked</h2>
          <div className="divide-y divide-[#214B35]/10 text-sm">
            {booking.items.map((item) => (
              <div key={item.id} className="py-2 flex justify-between">
                <span>
                  {item.varietyNameSnapshot} × {item.quantity} ({formatInrFromPaise(item.unitPricePaise)}/plant)
                </span>
                <span className="font-semibold">{formatInrFromPaise(item.lineTotalPaise)}</span>
              </div>
            ))}
          </div>
        </div>

        {/* Cancellation request */}
        {booking.bookingStatus !== 'CANCELLED' && booking.bookingStatus !== 'COMPLETED' && (
          <div className="pt-4 border-t border-[#214B35]/10 space-y-2">
            <h2 className="font-bold text-sm text-[#14452B]">Request Cancellation</h2>
            {cancelMsg ? (
              <p className="text-xs text-emerald-800">{cancelMsg}</p>
            ) : (
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Reason for cancellation..."
                  value={cancelReason}
                  onChange={(e) => setCancelReason(e.target.value)}
                  className="flex-1 px-3 py-1.5 rounded-lg border border-[#214B35]/25 text-sm"
                />
                <button
                  type="button"
                  onClick={requestCancellation}
                  className="px-4 py-1.5 rounded-lg border border-red-300 text-red-700 text-xs font-semibold hover:bg-red-50"
                >
                  Submit Request
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
