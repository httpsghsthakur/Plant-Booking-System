import { seasonLabel } from '../../lib/seasonYear';
import { copy } from '../../i18n/copy';
import { Retry } from '../../components/Feedback';
import { HoldClock } from '../../components/BookingProgress';
import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Bell,
  Calendar,
  CheckCircle2,
  CreditCard,
  FileText,
  Headphones,
  Home,
  MapPin,
  Megaphone,
  Plus,
  Sprout,
  Truck,
  UploadCloud,
  User,
} from 'lucide-react';
import {
  apiFetch,
  formatInrFromPaise,
  formatIstDateTime,
  getBookingStatusDisplay,
  getFulfilmentStatusDisplay,
  getPaymentStatusDisplay,
} from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

import { BookingDocumentModal, BookingDocumentRecord } from '../../components/BookingDocumentModal';
import { PaymentHelpCard } from '../../components/PaymentHelpCard';

interface CustomerBooking {
  outstandingPaise?: string;
  netVerifiedPaise?: string;
  id: string;
  publicReference: string;
  bookingStatus: string;
  paymentStatus: string;
  fulfilmentStatus: string;
  totalPaise: string;
  requiredAdvancePaise?: string;
  createdAt: string;
  season: {
    financialYear?: string;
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
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const [failed, setFailed] = useState(false);
  const [allBookings, setBookings] = useState<CustomerBooking[]>([]);
  const [year,setYear] = useState('');
  const bookingYear = (row: CustomerBooking) => row.season?.financialYear?.match(/[0-9]{4}/)?.[0] ?? '';
  const years = [...new Set(allBookings.map(bookingYear).filter(Boolean))].sort().reverse();
  const bookings = year ? allBookings.filter(row=>bookingYear(row)===year) : allBookings;
  const [seasons, setSeasons] = useState<SeasonInfo[]>([]);
  const [tab, setTab] = useState<'ACTIVE' | 'COMPLETED' | 'CANCELLED'>('ACTIVE');
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();

  useEffect(() => {
    void apiFetch<SeasonInfo[]>('/seasons')
      .then(setSeasons)
      .catch(() => setSeasons([]));
    apiFetch<CustomerBooking[]>('/bookings')
      .then(setBookings)
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  }, []);

  if (failed) return <Retry />;
  const activeSeason = seasons[0];
  const activeBookings = bookings.filter(
    (b) =>
      b.bookingStatus !== 'COMPLETED' && b.bookingStatus !== 'CANCELLED' && b.bookingStatus !== 'EXPIRED',
  );
  const completedBookings = bookings.filter((b) => b.bookingStatus === 'COMPLETED');
  const cancelledBookings = bookings.filter(
    (b) => b.bookingStatus === 'CANCELLED' || b.bookingStatus === 'EXPIRED',
  );
  const visibleBookings =
    tab === 'ACTIVE' ? activeBookings : tab === 'COMPLETED' ? completedBookings : cancelledBookings;

  const totalPlants = bookings.reduce(
    (sum, b) => sum + b.items.reduce((s, i) => s + Number(i.quantity || 0), 0),
    0,
  );
  const totalValuePaise = bookings.reduce((sum, b) => sum + BigInt(b.totalPaise || '0'), 0n);

  const locale = i18n.language === 'hi' ? 'hi-IN' : 'en-IN';

  const sidebarItems = [
    { to: '/account', label: t('nav.dashboard'), icon: Home },
    { to: '/account/bookings', label: t('nav.account'), icon: Sprout },
    { to: '/account/profile', label: copy('My Profile', 'मेरी प्रोफ़ाइल'), icon: User },
    { to: '/booking/checkout', label: t('nav.bookNow'), icon: Plus },
    { to: '/policies', label: t('nav.policies'), icon: FileText },
    { to: '/contact', label: t('nav.contact'), icon: Headphones },
  ];

  return (
    <div className="min-h-[calc(100vh-4rem)] flex bg-[#F5F7F5]">
      {/* Desktop Deep Forest Green Sidebar */}
      <aside className="hidden lg:flex w-64 flex-col bg-[#0F3822] text-white shrink-0 justify-between">
        <div className="p-4 space-y-6">
          <div className="px-2 py-1 border-b border-white/10 pb-4">
            <p className="text-xs text-[#C5A46B] font-semibold uppercase tracking-wider">
              {t('account.portalTitle')}
            </p>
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
          <p className="font-semibold text-white">{copy('Quality Walnut Plants', 'अखरोट के पौधे')}</p>
          <p>{copy('from Kishtwar, J&K', 'किश्तवाड़, जम्मू और कश्मीर से')}</p>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl mx-auto w-full space-y-6">
        {location.pathname !== '/account/bookings' && (
          <>
            {/* Top Greeting & Season Pill */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl sm:text-2xl font-bold text-[#17231C]">{t('account.dashboard')}</h1>
                <p className="text-xs sm:text-sm text-[#17231C]/70">
                  {t('account.welcome')} {user?.fullName ?? ''}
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
                    {copy(
                      'Confirm plants with 10% verified advance.',
                      '10% अग्रिम के सत्यापन पर बुकिंग पक्की होती है।',
                    )}
                    {activeSeason && (
                      <>
                        {' '}
                        {copy('| Booking:', '· बुकिंग')}{' '}
                        {new Date(activeSeason.bookingOpensAt).toLocaleDateString('en-IN')} –{' '}
                        {new Date(activeSeason.bookingClosesAt).toLocaleDateString('en-IN')}{' '}
                        {copy('| Dispatch:', '· प्रेषण')}{' '}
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
                {t('account.bookMore')}
              </Link>
            </div>

            {/* 5 KPI Cards */}
            {loading ? (
              <div className="skeleton" aria-busy="true" />
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 sm:gap-4">
                <div className="bg-white rounded-xl border border-[#214B35]/10 p-4">
                  <p className="text-xs text-[#17231C]/65">{t('account.totalBookings')}</p>
                  <p className="text-2xl font-bold text-[#17231C] mt-1 tabular-nums">{bookings.length}</p>
                  <p className="text-[11px] text-[#214B35] mt-0.5">
                    {bookings.filter((b) => b.bookingStatus === 'CONFIRMED').length} {t('account.confirmed')}
                  </p>
                </div>
                <div className="bg-white rounded-xl border border-[#214B35]/10 p-4">
                  <p className="text-xs text-[#17231C]/65">{t('account.totalPlants')}</p>
                  <p className="text-2xl font-bold text-[#17231C] mt-1 tabular-nums">
                    {totalPlants.toLocaleString(locale)}
                  </p>
                  <p className="text-[11px] text-[#17231C]/60 mt-0.5">{t('account.acrossBookings')}</p>
                </div>
                <div className="bg-white rounded-xl border border-[#214B35]/10 p-4">
                  <p className="text-xs text-[#17231C]/65">{t('account.totalValue')}</p>
                  <p className="text-2xl font-bold text-[#17231C] mt-1 tabular-nums">
                    {formatInrFromPaise(totalValuePaise)}
                  </p>
                  <p className="text-[11px] text-[#17231C]/60 mt-0.5">{t('account.fixedPricing')}</p>
                </div>
                <div className="bg-white rounded-xl border border-[#214B35]/10 p-4">
                  <p className="text-xs text-[#17231C]/65">{t('account.activeBookings')}</p>
                  <p className="text-2xl font-bold text-[#214B35] mt-1 tabular-nums">
                    {activeBookings.length}
                  </p>
                  <p className="text-[11px] text-[#17231C]/60 mt-0.5">{t('account.clickView')}</p>
                </div>
                <div className="bg-white rounded-xl border border-[#214B35]/10 p-4 col-span-2 sm:col-span-1">
                  <p className="text-xs text-[#17231C]/65">{t('account.nextDispatch')}</p>
                  <p className="text-sm font-bold text-[#17231C] mt-1.5">
                    {activeSeason
                      ? `${new Date(activeSeason.expectedDispatchStart).toLocaleDateString(locale, { month: 'short', day: 'numeric' })} – ${new Date(activeSeason.expectedDispatchEnd).toLocaleDateString(locale, { month: 'short', day: 'numeric' })}`
                      : '—'}
                  </p>
                  <p className="text-[11px] text-[#17231C]/60 mt-0.5">{activeSeason?.name ?? '—'}</p>
                </div>
              </div>
            )}
          </>
        )}
        {/* Main Grid: My Bookings + Season Progress */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
          <div className="xl:col-span-8 bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {location.pathname === '/account/bookings' ? (
                <h1 className="text-2xl font-bold">{copy('My Bookings', 'मेरी बुकिंग')}</h1>
              ) : (
                <h2 className="font-bold text-base text-[#17231C]">{copy('My Bookings', 'मेरी बुकिंग')}</h2>
              )}
              <div className="flex flex-wrap gap-2 text-xs">
                {years.length > 0 && <select className="rounded-lg border bg-white px-2 py-2" aria-label={copy('Season year','सीज़न वर्ष')} value={year} onChange={e=>setYear(e.target.value)}>
                  <option value="">{copy('All years','सभी वर्ष')}</option>
                  {years.map(y=><option key={y} value={y}>{seasonLabel(Number(y))}</option>)}
                </select>}
                {(['ACTIVE', 'COMPLETED', 'CANCELLED'] as const).map((tKey) => (
                  <button
                    key={tKey}
                    type="button"
                    onClick={() => setTab(tKey)}
                    aria-pressed={tab === tKey}
                    className={`px-3 min-h-11 py-1 rounded-full font-medium ${
                      tab === tKey ? 'bg-[#14452B] text-white' : 'bg-[#F5F7F5] text-[#17231C]/75'
                    }`}
                  >
                    {tKey === 'ACTIVE'
                      ? `${copy('Active', 'सक्रिय')} (${activeBookings.length})`
                      : tKey === 'COMPLETED'
                        ? `${copy('Completed', 'पूर्ण')} (${completedBookings.length})`
                        : `${copy('Cancelled / expired', 'रद्द / समाप्त')} (${cancelledBookings.length})`}
                  </button>
                ))}
              </div>
            </div>

            {loading ? (
              <p className="text-sm text-[#17231C]/60">{copy('Loading bookings...', 'बुकिंग लोड हो रही हैं…')}</p>
            ) : visibleBookings.length === 0 ? (
              <div className="p-8 text-center bg-[#F5F7F5] rounded-xl space-y-3">
                <p className="text-sm text-[#17231C]/70">
                  {copy('No bookings in this view.', 'यहाँ कोई बुकिंग नहीं है।')}
                </p>
                <Link
                  to="/plants"
                  className="inline-block px-4 py-2 rounded-lg bg-[#14452B] text-white text-xs font-semibold"
                >
                  {copy('Browse Walnut Plants', 'अखरोट के पौधे देखें')}
                </Link>
              </div>
            ) : (
              <div className="space-y-3">
                {visibleBookings.map((b) => {
                  const qty = b.items.reduce((s, i) => s + Number(i.quantity || 0), 0);
                  const plantReadiness =
                    b.fulfilmentStatus === 'READY'
                      ? copy('Plants ready', 'पौधे तैयार')
                      : b.fulfilmentStatus === 'DISPATCHED' ||
                          b.fulfilmentStatus === 'DELIVERED' ||
                          b.fulfilmentStatus === 'COLLECTED' ||
                          b.fulfilmentStatus === 'COMPLETED'
                        ? b.fulfilmentStatus
                        : copy('Plants not ready', 'पौधे तैयार नहीं हैं');
                  const needsAdvance = b.bookingStatus === 'AWAITING_ADVANCE' && b.paymentStatus === 'UNPAID';
                  const needsBalance =
                    b.bookingStatus === 'CONFIRMED' &&
                    b.paymentStatus !== 'FULLY_PAID' &&
                    b.paymentStatus !== 'PAID_IN_FULL';

                  return (
                    <div
                      key={b.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate(`/account/bookings/${b.id}`)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          navigate(`/account/bookings/${b.id}`);
                        }
                      }}
                      className="kgn-card-interactive rounded-xl p-4 space-y-3 cursor-pointer hover:border-[#14452B]/45 focus:outline-none focus:ring-2 focus:ring-[#14452B]"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E0D3] pb-2.5">
                        <div>
                          <p className="font-bold text-sm text-[#123B26]">{b.publicReference}</p>
                          <p className="text-[11px] text-[#17231C]/65">
                            {b.season.name} • {qty.toLocaleString()} {copy('plants', 'पौधे')}
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-extrabold text-sm text-[#17231C] tabular-nums">
                            {formatInrFromPaise(b.totalPaise)}
                          </p>
                          {b.outstandingPaise != null && (
                            <p className="text-xs">
                              {i18n.language === 'hi' ? 'शेष' : 'Outstanding'} ·{' '}
                              {formatInrFromPaise(b.outstandingPaise)}
                            </p>
                          )}
                          <span className="text-xs font-bold text-[#183D2B]">
                            {getBookingStatusDisplay(b.bookingStatus).label}
                          </span>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 text-[11px]">
                        <div className="bg-[#F6F3EA] rounded-lg px-2.5 py-1.5">
                          <p className="text-[#17231C]/60">{copy('Payment', 'भुगतान')}</p>
                          <p className="font-bold text-[#17231C]">
                            {getPaymentStatusDisplay(b.paymentStatus)}
                          </p>
                        </div>
                        <div className="bg-[#F6F3EA] rounded-lg px-2.5 py-1.5">
                          <p className="text-[#17231C]/60">{copy('Plant Readiness', 'पौधों की तैयारी')}</p>
                          <p className="font-bold text-[#17231C]">{plantReadiness}</p>
                        </div>
                        <div className="bg-[#F6F3EA] rounded-lg px-2.5 py-1.5 col-span-2 sm:col-span-1">
                          <p className="text-[#17231C]/60">{copy('Dispatch / Pickup', 'प्रेषण / स्वयं लें')}</p>
                          <p className="font-bold text-[#17231C]">
                            {getFulfilmentStatusDisplay(b.fulfilmentStatus)}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <Link
                          to={`/account/bookings/${b.id}`}
                          className="text-xs font-semibold text-[#123B26] hover:underline"
                        >
                          {copy('View tracker & ledger →', 'स्थिति और लेनदेन देखें →')}
                        </Link>
                        {needsAdvance ? (
                          <Link
                            to={`/booking/payment/${b.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="px-3.5 py-1.5 rounded-lg bg-[#123B26] text-white text-xs font-bold hover:bg-[#0B2618]"
                          >
                            {copy('Upload advance proof', 'अग्रिम का प्रमाण भेजें')}
                          </Link>
                        ) : needsBalance ? (
                          <Link
                            to={`/booking/payment/${b.id}`}
                            onClick={(e) => e.stopPropagation()}
                            className="px-3.5 py-1.5 rounded-lg bg-[#C69D58] text-[#0B2618] text-xs font-bold hover:bg-[#d6b273]"
                          >
                            {copy('Pay remaining balance', 'शेष राशि चुकाएँ')}
                          </Link>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <div className="xl:col-span-4 space-y-4">
            <div className="bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
              <h2 className="font-bold text-sm text-[#17231C] flex items-center gap-2">
                <Calendar className="w-4 h-4 text-[#14452B]" />
                {copy('Season Progress', 'सत्र की प्रगति')}
              </h2>
              <div className="grid grid-cols-3 gap-2 text-center text-[11px] pt-2">
                <div className="p-2 rounded-lg bg-[#E7F2EA] text-[#14452B] font-semibold">
                  {copy('1. Pre-Booking', '1. प्री-बुकिंग')}
                  <div className="font-normal mt-0.5">{activeSeason?.status ?? '—'}</div>
                </div>
                <div className="p-2 rounded-lg bg-[#F5F7F5] text-[#17231C]/75 font-semibold">
                  {copy('2. Preparation', '2. तैयारी')}
                  <div className="font-normal mt-0.5">{copy('Quality Check', 'गुणवत्ता जाँच')}</div>
                </div>
                <div className="p-2 rounded-lg bg-[#F5F7F5] text-[#17231C]/75 font-semibold">
                  {copy('3. Dispatch', '3. प्रेषण')}
                  <div className="font-normal mt-0.5">{copy('100% Paid', 'पूरा भुगतान')}</div>
                </div>
              </div>
            </div>

            <div className="bg-white rounded-xl border border-[#214B35]/10 p-5 space-y-3">
              <h2 className="font-bold text-sm text-[#17231C]">{copy('Need Help?', 'मदद चाहिए?')}</h2>
              <p className="text-xs text-[#17231C]/70">
                {copy(
                  'For booking, payment verification, or delivery queries, contact Kishtwar Gold Nuts LLP support.',
                  'बुकिंग, भुगतान सत्यापन या वितरण के लिए नर्सरी से संपर्क करें।',
                )}
              </p>
              <Link
                to="/contact"
                className="block text-center w-full py-2 rounded-lg border border-[#214B35]/20 text-xs font-semibold text-[#14452B] hover:bg-[#F5F7F5]"
              >
                {copy('Contact Support', 'सहायता लें')}
              </Link>
            </div>
          </div>
        </div>
      </div>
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
    createdAt?: string;
    confirmedAt?: string;
    refundStatus?: string;
    operationalHoldReason?: string | null;
    reservationExpiresAt?: string;
    deliveryPreference?: string;
    totalPaise: string;
    requiredAdvancePaise: string;
    season: {
      name: string;
      finalPaymentDeadline: string | null;
      expectedDispatchStart: string;
      expectedDispatchEnd: string;
    };
    policyVersion?: {
      id?: string | null;
      versionCode?: string | null;
      title?: string | null;
      titleHi?: string | null;
    } | null;
    items: Array<{
      id: string;
      varietyNameSnapshot: string;
      quantity: number;
      unitPricePaise: string;
      lineTotalPaise: string;
    }>;
    paymentAllocations?: Array<{
      allocatedPaise: string;
      payment: NonNullable<BookingDetailResponse['booking']['payments']>[number] & {
        verifiedAmountPaise?: string;
      };
    }>;
    payments?: Array<{
      id: string;
      publicReference: string;
      paymentMethod?: string;
      transactionReference?: string;
      status: string;
      claimedAmountPaise: string;
      currentlyCreditedPaise: string;
      verifiedAt?: string;
      verificationNotes?: string | null;
      clarificationReason?: string | null;
      paymentDate?: string;
      createdAt: string;
    }>;
    documents: BookingDocumentRecord[];
    dispatches: Array<{
      dispatchDate?: string;
      id: string;
      publicReference: string;
      deliveryMethod: string;
      carrierName?: string | null;
      trackingReference: string | null;
      vehicleNumber: string | null;
    }>;
  };
  paymentSummary: {
    subtotalPaise?: string;
    deliveryChargePaise?: string | null;
    deliveryChargeStatus?: string;
    deliveryPreference?: string;
    packedWeightKg?: string | null;
    isWeightEstimated?: boolean;
    balancePaymentEligible?: boolean;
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
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [data, setData] = useState<BookingDetailResponse | null>(null);
  const hi = i18n.language === 'hi';
  const [failed, setFailed] = useState(false);
  const [cancelError, setCancelError] = useState('');
  const [busy, setBusy] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelMsg, setCancelMsg] = useState('');
  const [activeDoc, setActiveDoc] = useState<BookingDocumentRecord | null>(null);

  useEffect(() => {
    if (!bookingId) return;
    apiFetch<BookingDetailResponse>(`/bookings/${bookingId}`)
      .then((result) => {
        const booking = result.booking;
        if (!booking.payments && booking.paymentAllocations) {
          booking.payments = booking.paymentAllocations.map(({ payment, allocatedPaise }) => {
            const verified = BigInt(payment.verifiedAmountPaise ?? 0);
            const credited =
              payment.status === 'VERIFIED'
                ? verified < BigInt(allocatedPaise)
                  ? verified
                  : BigInt(allocatedPaise)
                : 0n;
            return { ...payment, currentlyCreditedPaise: credited.toString() };
          });
        }
        setData(result);
      })
      .catch(() => setFailed(true));
  }, [bookingId]);

  if (failed) return <Retry />;
  if (!data) return <div className="skeleton" />;
  const { booking, paymentSummary } = data;
  const remainingPct = Math.max(0, 100 - paymentSummary.paidPercent);
  const bStatusDisp = getBookingStatusDisplay(booking.bookingStatus, booking.operationalHoldReason);
  const needsUpdatePay = booking.payments?.find(
    (p) => p.status === 'NEEDS_CLARIFICATION' || p.status === 'REJECTED',
  );

  const events = (booking.payments || []).flatMap((p) => [
    {
      id: p.id,
      at: p.createdAt,
      label: hi ? 'भुगतान दर्ज' : 'Transfer reported',
      value:
        p.publicReference +
        ' · ' +
        formatInrFromPaise(p.claimedAmountPaise) +
        ' · ' +
        p.status.replaceAll('_', ' '),
    },
    ...(p.verifiedAt
      ? [
          {
            id: p.id + '-verified',
            at: p.verifiedAt,
            label: hi ? 'भुगतान की जाँच' : 'Verification',
            value:
              p.publicReference +
              ' · ' +
              (hi ? 'वर्तमान जमा ' : 'Current credit ') +
              formatInrFromPaise(p.currentlyCreditedPaise),
          },
        ]
      : []),
  ]);
  if (booking.createdAt)
    events.push({
      id: 'created',
      at: booking.createdAt,
      label: hi ? 'आरक्षण बनाया गया' : 'Reservation created',
      value: booking.publicReference,
    });
  if (booking.confirmedAt)
    events.push({
      id: 'confirmed',
      at: booking.confirmedAt,
      label: hi ? 'बुकिंग की पुष्टि' : 'Pre-booking confirmed',
      value: booking.publicReference,
    });
  for (const d of booking.dispatches)
    if (d.dispatchDate)
      events.push({
        id: d.id,
        at: d.dispatchDate,
        label: hi ? 'प्रेषण' : 'Dispatch',
        value: [d.publicReference, d.carrierName, d.trackingReference].filter(Boolean).join(' · '),
      });
  events.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));

  const requestCancellation = async () => {
    if (
      !cancelReason.trim() ||
      busy ||
      !window.confirm(hi ? 'रद्द करने का अनुरोध भेजें?' : 'Submit this cancellation request for review?')
    )
      return;
    setBusy(true);
    setCancelError('');
    try {
      await apiFetch(`/bookings/${booking.id}/cancellation-request`, {
        method: 'POST',
        body: JSON.stringify({ reason: cancelReason }),
      });
      setCancelMsg(
        hi ? 'अनुरोध समीक्षा के लिए भेजा गया।' : 'Cancellation request submitted for administrative review.',
      );
    } catch (e) {
      setCancelError(e instanceof Error ? e.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="bg-white rounded-2xl border border-[#214B35]/15 p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-bold text-[#17231C]">
                {copy('Booking #', 'बुकिंग #')}
                {booking.publicReference}
              </h1>
              <span
                className={`px-2.5 py-0.5 rounded-full text-xs font-semibold ${
                  bStatusDisp.tone === 'emerald'
                    ? 'bg-emerald-50 text-emerald-800'
                    : bStatusDisp.tone === 'red'
                      ? 'bg-red-100 text-red-800'
                      : 'bg-amber-100 text-amber-900'
                }`}
              >
                {bStatusDisp.label}
              </span>
            </div>
            <p className="text-xs text-[#17231C]/65 mt-0.5">
              {booking.season.name}
              {booking.reservationExpiresAt && booking.bookingStatus === 'AWAITING_ADVANCE' && (
                <HoldClock expires={booking.reservationExpiresAt} />
              )}
            </p>
          </div>
          <Link to="/account" className="text-xs font-semibold text-[#14452B] hover:underline">
            {copy('← Back to Dashboard', '← डैशबोर्ड')}
          </Link>
        </div>

        {/* Three separate status indicators */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-[#F5F7F5] border border-[#214B35]/10">
            <p className="text-[#17231C]/60 uppercase font-bold text-[10px]">
              {copy('Booking Status', 'बुकिंग की स्थिति')}
            </p>
            <p className="font-bold text-sm mt-0.5">{bStatusDisp.label}</p>
          </div>
          <div className="p-3 rounded-xl bg-[#F5F7F5] border border-[#214B35]/10">
            <p className="text-[#17231C]/60 uppercase font-bold text-[10px]">
              {copy('Payment Status', 'भुगतान की स्थिति')}
            </p>
            <p className="font-bold text-sm mt-0.5">
              {getPaymentStatusDisplay(booking.paymentStatus, {
                deliveryPreference: booking.deliveryPreference,
                deliveryChargeStatus: paymentSummary?.deliveryChargeStatus,
                deliveryChargePaise: paymentSummary?.deliveryChargePaise,
              })}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-[#F5F7F5] border border-[#214B35]/10">
            <p className="text-[#17231C]/60 uppercase font-bold text-[10px]">
              {copy('Plant Readiness / Handover', 'पौधों की तैयारी / सुपुर्दगी')}
            </p>
            <p className="font-bold text-sm mt-0.5">{getFulfilmentStatusDisplay(booking.fulfilmentStatus)}</p>
          </div>
        </div>

        {/* Prominent Receipt / Permanent Invoice Banner right after Confirmation */}
        {(() => {
          const activePerm = booking.documents?.find(
            (d) => d.documentType === 'PERMANENT_INVOICE' && d.status === 'ACTIVE',
          );
          const activeTemp = booking.documents?.find(
            (d) => d.documentType === 'TEMPORARY_ADVANCE_RECEIPT' && d.status === 'ACTIVE',
          );
          const primaryDoc = activePerm || activeTemp;
          if (!primaryDoc) return null;
          const isPerm = primaryDoc.documentType === 'PERMANENT_INVOICE';
          return (
            <div
              className={`p-4 sm:p-5 rounded-2xl border-2 flex flex-wrap items-center justify-between gap-4 shadow-xs ${
                isPerm
                  ? 'bg-emerald-50 border-emerald-400 text-emerald-950'
                  : 'bg-gradient-to-r from-[#EBF2ED] to-[#FBF6E8] border-[#C69D58] text-[#14452B]'
              }`}
            >
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-xl bg-[#14452B] text-white flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5" />
                </span>
                <div>
                  <p className="font-bold text-sm sm:text-base">
                    {isPerm
                      ? '100% Payment Verified — Permanent Invoice Ready'
                      : 'Booking Confirmed — Temporary 10% Advance Receipt Ready'}
                  </p>
                  <p className="text-xs text-[#17231C]/80 mt-0.5">
                    {copy('Document', 'दस्तावेज़')}{' '}
                    <span className="font-mono font-bold">{primaryDoc.documentNumber}</span>
                    {!isPerm && ' • Permanent Invoice will be generated once 100% payment is verified.'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveDoc(primaryDoc)}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#14452B] text-white text-xs sm:text-sm font-bold hover:bg-[#0B2618] shadow-sm transition-colors"
              >
                <FileText className="w-4 h-4" />
                {isPerm ? 'Download Permanent Invoice' : 'Download Temporary Receipt'}
              </button>
            </div>
          );
        })()}

        {needsUpdatePay && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-bold">
                {needsUpdatePay.status === 'NEEDS_CLARIFICATION'
                  ? 'Clarification requested on payment proof'
                  : 'Payment proof rejected'}{' '}
                ({needsUpdatePay.publicReference})
              </p>
              <p>
                {needsUpdatePay.clarificationReason ??
                  needsUpdatePay.verificationNotes ??
                  'Please upload an updated proof.'}
              </p>
            </div>
            <Link
              to={`/booking/payment/${booking.id}`}
              className="px-3.5 py-2 rounded-lg bg-[#14452B] text-white font-semibold"
            >
              {copy('Update proof', 'प्रमाण बदलें')}
            </Link>
          </div>
        )}

        <section className="space-y-4">
          <h2 className="font-bold">{hi ? 'बुकिंग का इतिहास' : 'Booking history'}</h2>
          <ol className="timeline">
            {events.map((event) => (
              <li key={event.id}>
                <small>{formatIstDateTime(event.at)}</small>
                <strong>{event.label}</strong>
                {event.value}
              </li>
            ))}
          </ol>
          {booking.refundStatus && (
            <p>
              {hi ? 'धनवापसी' : 'Refund'} · {booking.refundStatus}
            </p>
          )}
          <p className="text-sm">
            {hi
              ? 'बुकिंग की पुष्टि और पौधों की तैयारी के बाद भी प्रेषण के लिए पूरे भुगतान का सत्यापन और नर्सरी की अनुमति आवश्यक है।'
              : 'Dispatch requires verified full payment and nursery authorisation. Booking confirmation and plant readiness are separate checks.'}
          </p>
        </section>
        {/* 3-Column Card Row: Payment Summary, Payment Proof, Dispatch & Delivery */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-xl bg-[#F5F7F5] border border-[#214B35]/10 p-4 space-y-2.5 text-sm">
            <h2 className="font-bold text-[#14452B] flex items-center gap-1.5">
              <CreditCard className="w-4 h-4" /> {copy('Payment Summary', 'भुगतान का विवरण')}
            </h2>
            <div className="flex justify-between text-xs">
              <span>{copy('Plant Subtotal', 'पौधों की कुल राशि')}</span>
              <span className="font-semibold">
                {formatInrFromPaise(paymentSummary.subtotalPaise || paymentSummary.totalPaise)}
              </span>
            </div>
            <div className="flex justify-between text-xs">
              <span>{copy('Delivery Charge', 'परिवहन शुल्क')}</span>
              <span className="font-semibold">
                {booking.deliveryPreference === 'SELF_PICKUP'
                  ? 'Self-Pickup (₹0)'
                  : paymentSummary.deliveryChargeStatus === 'PENDING_QUOTE' ||
                      paymentSummary.deliveryChargeStatus === 'NEEDS_REVIEW' ||
                      paymentSummary.deliveryChargePaise == null
                    ? 'Delivery charge pending'
                    : formatInrFromPaise(paymentSummary.deliveryChargePaise)}
              </span>
            </div>
            <div className="flex justify-between text-xs">
              <span>{t('booking.totalAmount')}</span>
              <span className="font-bold">{formatInrFromPaise(paymentSummary.totalPaise)}</span>
            </div>
            <div className="flex justify-between text-xs">
              <span>{t('booking.advancePaid')}</span>
              <span className="font-bold text-[#14452B]">
                {formatInrFromPaise(paymentSummary.netVerifiedPaise)}
              </span>
            </div>
            <div className="flex justify-between text-xs">
              <span>{t('booking.remainingPayment')}</span>
              <span className="font-bold text-amber-800">
                {formatInrFromPaise(paymentSummary.outstandingPaise)}
              </span>
            </div>
            <div className="w-full h-2.5 rounded-full bg-white overflow-hidden border border-[#214B35]/15">
              <div className="h-full bg-[#14452B]" style={{ width: `${paymentSummary.paidPercent}%` }} />
            </div>
            <p className="text-[11px] font-semibold text-[#14452B]">
              {paymentSummary.paidPercent}
              {copy('% paid —', '% भुगतान —')} {remainingPct}
              {copy('% remaining', '% शेष')}
            </p>
            {BigInt(paymentSummary.outstandingPaise) === 0n &&
              paymentSummary.balancePaymentEligible !== false &&
              booking.fulfilmentStatus !== 'DISPATCHED' &&
              booking.fulfilmentStatus !== 'DELIVERED' && (
                <p className="text-[11px] text-[#123B26] bg-[#EBF2ED] border border-[#D4E2D8] rounded-lg px-2.5 py-1.5">
                  {copy(
                    "Full payment verified. We'll notify you when your plants are ready and dispatch or pickup is authorized.",
                    'पूरा भुगतान सत्यापित है। पौधे तैयार होने और प्रेषण या स्वयं लेने की अनुमति मिलने पर सूचना मिलेगी।',
                  )}
                </p>
              )}
            {paymentSummary.balancePaymentEligible === false ? (
              <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-[11px] font-semibold text-amber-900">
                {copy(
                  'Delivery charge pending — remaining balance payment unlocks once our team quotes shipment weight & destination freight.',
                  'परिवहन शुल्क तय होने के बाद शेष भुगतान कर सकेंगे।',
                )}
              </div>
            ) : BigInt(paymentSummary.outstandingPaise) > 0n ? (
              <Link
                to={`/booking/payment/${booking.id}`}
                className="block text-center w-full py-2 rounded-lg bg-[#14452B] text-white text-xs font-semibold hover:bg-[#0F3822]"
              >
                {t('booking.payRemaining')} ({formatInrFromPaise(paymentSummary.outstandingPaise)})
              </Link>
            ) : null}
            {booking.documents && booking.documents.length > 0 ? (
              <div className="space-y-1.5 pt-1">
                {booking.documents.map((doc) => {
                  const isInv = doc.documentType === 'PERMANENT_INVOICE';
                  const isVoided = doc.status === 'VOIDED';
                  return (
                    <button
                      key={doc.id}
                      type="button"
                      onClick={() => setActiveDoc(doc)}
                      className={`w-full py-2 px-3 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 ${
                        isVoided
                          ? 'border-red-200 bg-red-50/60 text-red-800 hover:bg-red-50'
                          : isInv
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                            : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      <span>
                        {isInv ? 'Permanent Invoice (100%)' : 'Temporary 10% Advance Receipt'}
                        {isVoided ? ' (VOIDED)' : ''}
                      </span>
                      <span className="font-mono text-[11px]">{doc.documentNumber}</span>
                    </button>
                  );
                })}
              </div>
            ) : (
              <p className="text-[11px] text-[#17231C]/70 bg-white border border-stone-200 rounded-lg px-2.5 py-2">
                {copy(
                  'Temporary 10% Advance Receipt is generated only after an admin verifies your 10%+ advance payment. Permanent Invoice is issued upon 100% verification.',
                  '10% या अधिक अग्रिम के सत्यापन पर अस्थायी रसीद और पूरे भुगतान के सत्यापन पर अंतिम बिल जारी होता है।',
                )}
              </p>
            )}
          </div>

          <div className="rounded-xl bg-[#F5F7F5] border border-[#214B35]/10 p-4 flex flex-col justify-between text-xs space-y-3">
            <div>
              <h2 className="font-bold text-sm text-[#14452B] flex items-center gap-1.5 mb-1">
                <UploadCloud className="w-4 h-4" /> {copy('Payment Proof', 'भुगतान का प्रमाण')}
              </h2>
              <p className="text-[#17231C]/70">
                {BigInt(paymentSummary.outstandingPaise) <= 0n
                  ? '100% of your booking total is verified. No further payment proof is needed.'
                  : ['EXPIRED', 'CANCELLED', 'COMPLETED'].includes(booking.bookingStatus)
                    ? 'Payment proof uploads are closed for this booking.'
                    : 'Upload payment screenshot for advance or remaining instalment.'}
              </p>
            </div>
            {BigInt(paymentSummary.outstandingPaise) > 0n &&
            paymentSummary.balancePaymentEligible !== false &&
            !['EXPIRED', 'CANCELLED', 'COMPLETED'].includes(booking.bookingStatus) ? (
              <Link
                to={`/booking/payment/${booking.id}`}
                className="border-2 border-dashed border-[#214B35]/25 rounded-xl p-5 text-center hover:bg-white transition-colors space-y-1"
              >
                <UploadCloud className="w-6 h-6 mx-auto text-[#14452B]" />
                <p className="font-semibold text-[#14452B]">
                  {copy('Click to upload payment screenshot', 'भुगतान का स्क्रीनशॉट अपलोड करें')}
                </p>
                <p className="text-[11px] text-[#17231C]/60">
                  {copy('JPG, PNG, WEBP, PDF (Max 10 MB)', 'JPG, PNG, WEBP, PDF (अधिकतम 10 MB)')}
                </p>
              </Link>
            ) : (
              <div className="rounded-xl bg-white border border-[#214B35]/15 p-4 text-center text-[#14452B] font-semibold">
                {BigInt(paymentSummary.outstandingPaise) <= 0n ? 'Paid in full (₹0 due)' : 'Uploads closed'}
              </div>
            )}
          </div>

          <div className="rounded-xl bg-[#F5F7F5] border border-[#214B35]/10 p-4 space-y-2.5 text-xs">
            <h2 className="font-bold text-sm text-[#14452B] flex items-center gap-1.5">
              <Truck className="w-4 h-4" /> {copy('Dispatch & Delivery', 'प्रेषण और वितरण')}
            </h2>
            {booking.dispatches.length > 0 ? booking.dispatches.map(d => (
              <div key={d.id} className="rounded-xl border border-emerald-200 bg-white p-3 space-y-2 break-words">
                <p className="font-bold text-[#14452B]">
                  {d.deliveryMethod === 'SELF_PICKUP' ? copy('Picked up', 'स्वयं प्राप्त किया') : copy('Dispatched', 'भेज दिया गया')}
                  {d.dispatchDate && ' · ' + formatIstDateTime(d.dispatchDate)}
                </p>
                <p>{d.publicReference}</p>
                {d.deliveryMethod === 'TRANSPORTER_DELIVERY' && (
                  <>
                    {d.carrierName && <p>{copy('Carrier', 'परिवहन कंपनी')} · <strong>{d.carrierName}</strong></p>}
                    {d.trackingReference ? (
                      <div>
                        <p>{copy('Tracking number', 'ट्रैकिंग नंबर')}</p>
                        <strong className="block select-all break-all font-mono text-sm">{d.trackingReference}</strong>
                      </div>
                    ) : <p>{copy('Tracking details pending', 'ट्रैकिंग विवरण अभी उपलब्ध नहीं हैं')}</p>}
                  </>
                )}
              </div>
            )) : <>
            <div className="flex items-start gap-2">
              <Calendar className="w-4 h-4 text-[#14452B] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold">{copy('Expected Dispatch Window', 'अनुमानित प्रेषण अवधि')}</p>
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
                  <p className="font-semibold">{copy('Final Payment Deadline', 'अंतिम भुगतान की समय सीमा')}</p>
                  <p className="text-[#17231C]/75">
                    {new Date(booking.season.finalPaymentDeadline).toLocaleDateString('en-IN')}
                  </p>
                </div>
              </div>
            )}
            <div className="p-2.5 rounded-lg bg-white border border-[#214B35]/10 text-[11px] text-[#17231C]/75">
              {paymentSummary.dispatchFinanciallyEligible
                ? t('booking.clearedForDispatch')
                : copy(
                    'Dispatch will be initiated after 100% payment verification and plant readiness.',
                    'पूरा भुगतान सत्यापित होने और पौधे तैयार होने के बाद प्रेषण की अनुमति आवश्यक है।',
                  )}
            </div>
            </>}
          </div>
        </div>

        {/* Line items */}
        <div>
          <h2 className="font-bold text-sm text-[#14452B] mb-2">{copy('Plants Booked', 'बुक किए गए पौधे')}</h2>
          <div className="divide-y divide-[#214B35]/10 text-sm">
            {booking.items.map((item) => (
              <div key={item.id} className="py-2 flex justify-between">
                <span>
                  {item.varietyNameSnapshot} × {item.quantity} ({formatInrFromPaise(item.unitPricePaise)}
                  {copy('/plant)', '/पौधा)')}
                </span>
                <span className="font-semibold">{formatInrFromPaise(item.lineTotalPaise)}</span>
              </div>
            ))}
          </div>
        </div>

        <PaymentHelpCard bookingReference={booking.publicReference} />

        {/* Policy-versioned cancellation / final-booking rule */}
        {(() => {
          const pvCode = booking.policyVersion?.versionCode ?? null;
          const isV2 = pvCode === 'v2.0-2026';
          const isV1 = pvCode === 'v1.0-2026';
          const isUnknownPolicy = !pvCode || pvCode === 'UNKNOWN-NOTEBOOK';

          if (booking.bookingStatus === 'CONFIRMED' && isV2) {
            return (
              <div className="pt-4 border-t border-[#214B35]/10 space-y-1.5 text-xs text-[#17231C]/80">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-bold text-sm text-[#14452B]">
                    {i18n.language === 'hi' ? 'पुष्ट बुकिंग अंतिम है' : 'Confirmed Booking Policy'}
                  </h2>
                  <span className="px-2 py-0.5 rounded bg-stone-100 font-mono text-[11px] font-semibold">
                    {copy('Policy Accepted:', 'स्वीकृत नीति')} {pvCode}
                  </span>
                </div>
                <p className="leading-relaxed">
                  {i18n.language === 'hi'
                    ? 'एक बार जब हम आपका अग्रिम सत्यापित कर लेते हैं और आपकी बुकिंग की पुष्टि हो जाती है, तो आप मन बदलने के कारण इसे रद्द नहीं कर सकते और न ही उस कारण से रिफंड प्राप्त कर सकते हैं। यदि भुगतान में कोई समस्या है, हम आपकी बुकिंग पूरी नहीं कर सकते, या आपको गलत या क्षतिग्रस्त पौधे मिलते हैं, तो ऊपर दिए गए भुगतान एवं ऑर्डर सहायता से संपर्क करें। यह नीति आपके कानूनी अधिकारों को सीमित नहीं करती है।'
                    : 'Once we verify your advance and confirm your booking, you cannot cancel for a change of mind or get a refund for that reason. If there is a payment problem, we cannot fulfil your booking, or you receive the wrong or damaged plants, contact Payment & Order Support above. This policy does not limit your legal rights.'}
                </p>
              </div>
            );
          }

          if (
            booking.bookingStatus === 'CANCELLED' ||
            booking.bookingStatus === 'COMPLETED' ||
            booking.bookingStatus === 'EXPIRED'
          ) {
            return null;
          }

          return (
            <div className="pt-4 border-t border-[#214B35]/10 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-sm text-[#14452B]">
                  {isV1
                    ? 'Request Cancellation (v1.0 Staff Review)'
                    : isUnknownPolicy
                      ? 'Historical Order Review Request'
                      : copy('Cancel Unconfirmed Hold', 'अपुष्ट आरक्षण रद्द करें')}
                </h2>
                <span className="px-2 py-0.5 rounded bg-stone-100 font-mono text-[11px] font-semibold">
                  {copy('Policy:', 'नीति')} {pvCode ?? 'Not Recorded (Staff Review)'}
                </span>
              </div>
              <p className="text-xs text-[#17231C]/75">
                {isV1
                  ? 'This booking was placed under policy v1.0-2026. Submitting a cancellation request routes it to nursery staff for review against verified payments and plant allocation; refunds are not automatic.'
                  : isUnknownPolicy
                    ? 'No online policy acceptance version was recorded for this order. Submitting a request routes it to nursery staff for manual review.'
                    : 'Unconfirmed holds without verified 10% advance can be released below.'}
              </p>
              {cancelError && (
                <p role="alert" className="text-red-800">
                  {cancelError}
                </p>
              )}
              {cancelMsg ? (
                <p className="text-xs text-emerald-800 font-semibold">{cancelMsg}</p>
              ) : (
                <div className="flex gap-2">
                  <input
                    type="text"
                    aria-label={hi ? 'कारण' : 'Request reason'}
                    placeholder={hi ? 'कारण' : 'Reason for request...'}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    className="flex-1 px-3 py-1.5 rounded-lg border border-[#214B35]/25 text-sm"
                  />
                  <button
                    type="button"
                    onClick={requestCancellation}
                    className="px-4 py-1.5 rounded-lg border border-red-300 text-red-700 text-xs font-semibold hover:bg-red-50"
                  >
                    {copy('Submit Request', 'अनुरोध भेजें')}
                  </button>
                </div>
              )}
            </div>
          );
        })()}
      </div>
      <BookingDocumentModal
        doc={activeDoc}
        onClose={() => setActiveDoc(null)}
        bookingReference={booking.publicReference}
        customerName={user?.fullName || 'Valued Grower'}
        customerEmail={user?.email || null}
        seasonName={booking.season.name}
        dispatchWindow={`${new Date(booking.season.expectedDispatchStart).toLocaleDateString('en-IN')} – ${new Date(booking.season.expectedDispatchEnd).toLocaleDateString('en-IN')}`}
        deliveryPreference={booking.deliveryPreference}
        requiredAdvancePaise={booking.requiredAdvancePaise}
        subtotalPaise={paymentSummary.subtotalPaise}
        deliveryChargePaise={paymentSummary.deliveryChargePaise}
        packedWeightKg={paymentSummary.packedWeightKg}
        items={booking.items.map((it) => ({
          varietyName: it.varietyNameSnapshot,
          quantity: it.quantity,
          unitPricePaise: it.unitPricePaise,
          lineTotalPaise: it.lineTotalPaise,
        }))}
        verifiedPayments={(booking.payments ?? [])
          .filter((p) => p.status === 'VERIFIED' && BigInt(p.currentlyCreditedPaise || '0') > 0n)
          .map((p) => ({
            publicReference: p.publicReference,
            paymentMethod: p.paymentMethod,
            transactionReference: p.transactionReference,
            amountPaise: p.currentlyCreditedPaise,
            paymentDate: p.paymentDate ?? p.createdAt,
          }))}
        netVerifiedPaise={paymentSummary.netVerifiedPaise}
        outstandingPaise={paymentSummary.outstandingPaise}
        lang={i18n.language === 'hi' ? 'hi' : 'en'}
      />
    </div>
  );
}

interface ProfileResponse {
  userId: string;
  email: string;
  fullName: string;
  mobile: string | null;
  preferredLang: string;
  emailVerified: boolean;
  createdAt: string | null;
  isStaff: boolean;
  roles: string[];
  customer: {
    id: string;
    publicReference: string;
    fullName: string;
    email: string | null;
    mobile: string;
    whatsapp: string | null;
    category: string;
    addressLine: string | null;
    village: string | null;
    tehsil: string | null;
    district: string | null;
    state: string | null;
    pincode: string | null;
  } | null;
}

export function AccountProfilePage() {
  const { t, i18n } = useTranslation();
  const { user, refreshSession } = useAuth();
  const location = useLocation();
  const [profile, setProfile] = useState<ProfileResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [form, setForm] = useState({
    fullName: '',
    mobile: '',
    whatsapp: '',
    preferredLang: 'en',
    addressLine: '',
    village: '',
    tehsil: '',
    district: '',
    state: 'Jammu & Kashmir',
    pincode: '',
  });

  useEffect(() => {
    setLoading(true);
    apiFetch<ProfileResponse>('/account/profile')
      .then((data) => {
        setProfile(data);
        setForm({
          fullName: data.customer?.fullName || data.fullName || '',
          mobile: data.customer?.mobile || data.mobile || '',
          whatsapp: data.customer?.whatsapp || '',
          preferredLang: data.preferredLang || 'en',
          addressLine: data.customer?.addressLine || '',
          village: data.customer?.village || '',
          tehsil: data.customer?.tehsil || '',
          district: data.customer?.district || '',
          state: data.customer?.state || 'Jammu & Kashmir',
          pincode: data.customer?.pincode || '',
        });
      })
      .catch((e) => setErr(e instanceof Error ? e.message : 'Could not load profile'))
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg('');
    setErr('');
    try {
      await apiFetch('/account/profile', {
        method: 'PUT',
        body: JSON.stringify(form),
      });
      await refreshSession();
      if (form.preferredLang && form.preferredLang !== i18n.language) {
        i18n.changeLanguage(form.preferredLang);
      }
      setMsg('Profile updated successfully.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to update profile');
    } finally {
      setSaving(false);
    }
  };

  const sidebarItems = [
    { to: '/account', label: t('nav.dashboard'), icon: Home },
    { to: '/account/bookings', label: t('nav.account'), icon: Sprout },
    { to: '/account/profile', label: copy('My Profile', 'मेरी प्रोफ़ाइल'), icon: User },
    { to: '/booking/checkout', label: t('nav.bookNow'), icon: Plus },
    { to: '/policies', label: t('nav.policies'), icon: FileText },
    { to: '/contact', label: t('nav.contact'), icon: Headphones },
  ];

  return (
    <div className="min-h-[calc(100vh-4rem)] flex bg-[#F6F3EA] pb-20 md:pb-0">
      <aside className="hidden lg:flex w-64 flex-col bg-[#0B2618] text-white shrink-0 justify-between border-r border-white/10">
        <div className="p-4 space-y-6">
          <div className="px-2 py-1 border-b border-white/10 pb-4">
            <p className="text-xs text-[#C69D58] font-semibold uppercase tracking-wider">
              {t('account.portalTitle')}
            </p>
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
                    active
                      ? 'bg-[#17482E] text-[#DFC085] font-semibold'
                      : 'text-white/75 hover:bg-white/10 hover:text-white'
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
          <p className="font-semibold text-white">{copy('Quality Walnut Plants', 'अखरोट के पौधे')}</p>
          <p>{copy('from Kishtwar, J&K', 'किश्तवाड़, जम्मू और कश्मीर से')}</p>
        </div>
      </aside>

      <div className="flex-1 p-4 sm:p-6 lg:p-8 max-w-4xl mx-auto w-full space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#5C3D24]">
              {copy('Grower Account', 'बाग़वान खाता')}
            </p>
            <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#17231C]">
              {copy('My Profile', 'मेरी प्रोफ़ाइल')}
            </h1>
            <p className="text-xs sm:text-sm text-[#17231C]/70">
              {copy(
                'Manage your contact details, orchard location, and preferred language.',
                'संपर्क विवरण, बाग़ का पता और पसंदीदा भाषा बदलें।',
              )}
            </p>
          </div>
          {profile?.customer?.publicReference && (
            <span className="px-3.5 py-1.5 rounded-full bg-[#123B26] text-[#DFC085] text-xs font-bold tracking-wide">
              {copy('ID:', 'आईडी')} {profile.customer.publicReference}
            </span>
          )}
        </div>

        {msg && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{msg}</span>
          </div>
        )}
        {err && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold"
          >
            {err}
          </div>
        )}

        {loading ? (
          <div className="kgn-card rounded-2xl p-8 animate-pulse h-64" />
        ) : (
          <form onSubmit={handleSave} className="space-y-6">
            {/* Account Summary Card */}
            <div className="kgn-card rounded-2xl p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E0D3] pb-4">
                <div className="flex items-center gap-3">
                  <span className="w-11 h-11 rounded-full bg-[#E7EFE9] text-[#123B26] font-display font-bold text-lg flex items-center justify-center">
                    {(form.fullName || 'G').charAt(0).toUpperCase()}
                  </span>
                  <div>
                    <p className="font-bold text-base text-[#17231C]">{form.fullName || profile?.email}</p>
                    <p className="text-xs text-[#17231C]/65">{profile?.email}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 text-[11px]">
                  <span
                    className={`px-2.5 py-1 rounded-full font-semibold ${
                      profile?.emailVerified
                        ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                        : 'bg-amber-50 text-amber-800 border border-amber-200'
                    }`}
                  >
                    {profile?.emailVerified ? 'Email Verified' : 'Email Pending Verification'}
                  </span>
                  {profile?.customer?.category && (
                    <span className="px-2.5 py-1 rounded-full bg-[#F3EFE4] text-[#5C3D24] border border-[#E2DDD0] font-semibold">
                      {profile.customer.category.replace(/_/g, ' ')}
                    </span>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <label
                    htmlFor="profile-fullname"
                    className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                  >
                    {copy('Full Name', 'पूरा नाम')}
                  </label>
                  <input
                    id="profile-fullname"
                    type="text"
                    autoComplete="name"
                    required
                    value={form.fullName}
                    onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="profile-email"
                    className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                  >
                    {copy('Email Address', 'ईमेल पता')}
                  </label>
                  <input
                    id="profile-email"
                    type="email"
                    autoComplete="email"
                    disabled
                    value={profile?.email ?? ''}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-stone-100 border border-[#E2DDD0] text-sm text-[#17231C]/60 cursor-not-allowed"
                  />
                </div>
                <div>
                  <label
                    htmlFor="profile-mobile"
                    className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                  >
                    {copy('Mobile Number', 'मोबाइल नंबर')}
                  </label>
                  <input
                    id="profile-mobile"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    required
                    value={form.mobile}
                    onChange={(e) => setForm((f) => ({ ...f, mobile: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="profile-whatsapp"
                    className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                  >
                    {copy('WhatsApp Number', 'व्हाट्सऐप नंबर')}
                  </label>
                  <input
                    id="profile-whatsapp"
                    type="tel"
                    inputMode="tel"
                    placeholder="Same as mobile if blank"
                    value={form.whatsapp}
                    onChange={(e) => setForm((f) => ({ ...f, whatsapp: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm font-medium tabular-nums focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="profile-language"
                    className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                  >
                    {copy('Preferred Language', 'पसंदीदा भाषा')}
                  </label>
                  <select
                    id="profile-language"
                    value={form.preferredLang}
                    onChange={(e) => setForm((f) => ({ ...f, preferredLang: e.target.value }))}
                    className="w-full sm:w-64 px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  >
                    <option value="en">{copy('English (EN)', 'अंग्रेज़ी (EN)')}</option>
                    <option value="hi">{copy('हिन्दी (HI)', 'हिन्दी (HI)')}</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Orchard & Delivery Address Card */}
            <div className="kgn-card rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 border-b border-[#E5E0D3] pb-3">
                <MapPin className="w-4 h-4 text-[#123B26]" />
                <h2 className="font-display font-bold text-lg text-[#17231C]">
                  {copy('Orchard & Delivery Address', 'बाग़ और वितरण का पता')}
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="profile-address-line"
                    className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                  >
                    {copy('Address / Orchard Landmark', 'पता / बाग़ का स्थान')}
                  </label>
                  <input
                    id="profile-address-line"
                    type="text"
                    autoComplete="street-address"
                    placeholder="House / Orchard name, road or landmark"
                    value={form.addressLine}
                    onChange={(e) => setForm((f) => ({ ...f, addressLine: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="profile-village"
                    className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                  >
                    {copy('Village / Town', 'गाँव / शहर')}
                  </label>
                  <input
                    id="profile-village"
                    type="text"
                    value={form.village}
                    onChange={(e) => setForm((f) => ({ ...f, village: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="profile-tehsil"
                    className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                  >
                    {copy('Tehsil / Block', 'तहसील / ब्लॉक')}
                  </label>
                  <input
                    id="profile-tehsil"
                    type="text"
                    value={form.tehsil}
                    onChange={(e) => setForm((f) => ({ ...f, tehsil: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="profile-district"
                    className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                  >
                    {copy('District', 'ज़िला')}
                  </label>
                  <input
                    id="profile-district"
                    type="text"
                    autoComplete="address-level2"
                    placeholder="e.g. Kishtwar, Doda, Anantnag"
                    value={form.district}
                    onChange={(e) => setForm((f) => ({ ...f, district: e.target.value }))}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="profile-state"
                      className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                    >
                      {copy('State / UT', 'राज्य / केंद्रशासित प्रदेश')}
                    </label>
                    <input
                      id="profile-state"
                      type="text"
                      autoComplete="address-level1"
                      value={form.state}
                      onChange={(e) => setForm((f) => ({ ...f, state: e.target.value }))}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="profile-pincode"
                      className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
                    >
                      {copy('PIN Code', 'पिन कोड')}
                    </label>
                    <input
                      id="profile-pincode"
                      type="text"
                      inputMode="numeric"
                      autoComplete="postal-code"
                      maxLength={10}
                      value={form.pincode}
                      onChange={(e) => setForm((f) => ({ ...f, pincode: e.target.value }))}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm tabular-nums focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                    />
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-[#E5E0D3] flex justify-end">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-6 py-2.5 rounded-xl bg-[#123B26] text-white text-xs sm:text-sm font-bold hover:bg-[#0B2618] disabled:opacity-60 transition-colors active:scale-[0.98]"
                >
                  {saving ? 'Saving Profile...' : 'Save Profile Changes'}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
