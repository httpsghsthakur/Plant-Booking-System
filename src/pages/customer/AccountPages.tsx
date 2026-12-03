import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { apiFetch, formatInrFromPaise } from '../../lib/api';

interface CustomerBooking {
  id: string;
  publicReference: string;
  bookingStatus: string;
  paymentStatus: string;
  fulfilmentStatus: string;
  totalPaise: string;
  createdAt: string;
  season: { name: string };
  items: Array<{ id: string; varietyNameSnapshot: string; quantity: number }>;
}

export function AccountDashboardPage() {
  const [bookings, setBookings] = useState<CustomerBooking[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<CustomerBooking[]>('/bookings')
      .then(setBookings)
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-[#214B35]">My Plant Bookings</h1>
        <Link
          to="/booking/checkout"
          className="px-4 py-2 rounded-lg bg-[#214B35] text-white text-sm font-semibold"
        >
          New Booking
        </Link>
      </div>

      {loading ? (
        <p className="text-sm">Loading bookings...</p>
      ) : bookings.length === 0 ? (
        <div className="bg-white rounded-xl border border-[#214B35]/15 p-8 text-center space-y-3">
          <p className="text-[#17231C]/75">You have no bookings yet.</p>
          <Link to="/plants" className="inline-block px-4 py-2 rounded-lg bg-[#214B35] text-white text-sm">
            Browse Walnut Plants
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {bookings.map((b) => (
            <div key={b.id} className="bg-white rounded-xl border border-[#214B35]/15 p-5 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-bold text-[#214B35]">{b.publicReference}</p>
                <p className="text-xs text-[#17231C]/70">
                  {b.season.name} • {b.items.reduce((s, i) => s + i.quantity, 0)} plants
                </p>
                <div className="flex flex-wrap gap-2 mt-2 text-xs">
                  <span className="px-2 py-0.5 rounded bg-[#F7F5EE] font-medium">{b.bookingStatus}</span>
                  <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-800 font-medium">{b.paymentStatus}</span>
                  <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-800 font-medium">{b.fulfilmentStatus}</span>
                </div>
              </div>
              <div className="text-right space-y-2">
                <p className="text-lg font-bold">{formatInrFromPaise(b.totalPaise)}</p>
                <Link
                  to={`/account/bookings/${b.id}`}
                  className="inline-block px-4 py-1.5 rounded-lg bg-[#214B35] text-white text-xs font-semibold"
                >
                  View Details &amp; Pay
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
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

  if (!data) return <div className="max-w-4xl mx-auto p-6">Loading booking details...</div>;
  const { booking, paymentSummary } = data;
  const remainingPct = Math.max(0, 100 - paymentSummary.paidPercent);

  const requestCancellation = async () => {
    if (!cancelReason.trim()) return;
    await apiFetch(`/bookings/${booking.id}/cancellation-request`, {
      method: 'POST',
      body: JSON.stringify({ reason: cancelReason }),
    });
    setCancelMsg('Cancellation request submitted for administrative review.');
  };

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="bg-white rounded-2xl border border-[#214B35]/15 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold text-[#214B35]">{booking.publicReference}</h1>
          <span className="px-3 py-1 rounded-full bg-[#F7F5EE] text-xs font-semibold">
            {booking.bookingStatus}
          </span>
        </div>

        {/* Mandatory Prominent Payment Status Card */}
        {paymentSummary.dispatchFinanciallyEligible ? (
          <div className="p-5 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1">
            <p className="font-bold text-emerald-900">{t('booking.fullPaymentVerified')}</p>
            <p className="text-sm text-emerald-800">{t('booking.clearedForDispatch')}</p>
          </div>
        ) : (
          <div className="p-5 rounded-xl bg-[#F7F5EE] border border-[#214B35]/20 space-y-3">
            {booking.bookingStatus === 'CONFIRMED' && (
              <p className="font-bold text-[#214B35]">{t('booking.bookedBanner')}</p>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm">
              <div>
                <p className="text-xs text-[#17231C]/65">{t('booking.totalAmount')}</p>
                <p className="font-bold text-base">{formatInrFromPaise(paymentSummary.totalPaise)}</p>
              </div>
              <div>
                <p className="text-xs text-[#17231C]/65">{t('booking.advancePaid')}</p>
                <p className="font-bold text-base text-[#214B35]">
                  {formatInrFromPaise(paymentSummary.netVerifiedPaise)}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#17231C]/65">{t('booking.remainingPayment')}</p>
                <p className="font-bold text-base text-amber-800">
                  {formatInrFromPaise(paymentSummary.outstandingPaise)}
                </p>
              </div>
            </div>

            <div>
              <div className="flex justify-between text-xs font-semibold mb-1">
                <span>
                  {paymentSummary.paidPercent}% paid — {remainingPct}% remaining
                </span>
                {BigInt(paymentSummary.pendingVerificationPaise) > 0n && (
                  <span className="text-amber-700">
                    Pending verification: {formatInrFromPaise(paymentSummary.pendingVerificationPaise)}
                  </span>
                )}
              </div>
              <div className="w-full h-3 rounded-full bg-white border border-[#214B35]/15 overflow-hidden">
                <div
                  className="h-full bg-[#214B35] transition-all"
                  style={{ width: `${paymentSummary.paidPercent}%` }}
                />
              </div>
            </div>

            <p className="text-xs text-[#17231C]/75">
              {t('booking.completeBeforeDispatch')}
              {booking.season?.expectedDispatchStart && (
                <>
                  {' '}
                  Seasonal dispatch window:{' '}
                  <strong>
                    {new Date(booking.season.expectedDispatchStart).toLocaleDateString('en-IN')} –{' '}
                    {new Date(booking.season.expectedDispatchEnd).toLocaleDateString('en-IN')}
                  </strong>
                  {booking.season.finalPaymentDeadline && (
                    <>
                      {' '}(Final payment due by{' '}
                      <strong>{new Date(booking.season.finalPaymentDeadline).toLocaleDateString('en-IN')}</strong>)
                    </>
                  )}
                  .
                </>
              )}
            </p>

            {BigInt(paymentSummary.outstandingPaise) > 0n && (
              <Link
                to={`/booking/payment/${booking.id}`}
                className="inline-block px-5 py-2.5 rounded-lg bg-[#214B35] text-white text-sm font-semibold hover:bg-[#1a3c2a]"
              >
                {t('booking.payRemaining')}
              </Link>
            )}
          </div>
        )}

        {/* Line items */}
        <div className="pt-2">
          <h2 className="font-bold text-sm text-[#214B35] mb-2">Plants Booked</h2>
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

        {/* Dispatch info */}
        {booking.dispatches.length > 0 && (
          <div className="pt-2">
            <h2 className="font-bold text-sm text-[#214B35] mb-2">Dispatch Details</h2>
            {booking.dispatches.map((d) => (
              <div key={d.id} className="p-3 rounded-lg bg-[#F7F5EE] text-xs space-y-1">
                <p className="font-semibold">{d.publicReference}</p>
                {d.vehicleNumber && <p>Vehicle: {d.vehicleNumber}</p>}
                {d.trackingReference && <p>Tracking: {d.trackingReference}</p>}
              </div>
            ))}
          </div>
        )}

        {/* Cancellation request */}
        {booking.bookingStatus !== 'CANCELLED' && booking.bookingStatus !== 'COMPLETED' && (
          <div className="pt-4 border-t border-[#214B35]/10 space-y-2">
            <h2 className="font-bold text-sm text-[#214B35]">Request Cancellation</h2>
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
