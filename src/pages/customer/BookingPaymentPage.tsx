import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, FileText, UploadCloud } from 'lucide-react';
import { apiFetch, formatInrFromPaise, formatIstDateTime, getBookingStatusDisplay } from '../../lib/api';
import { PaymentAccountInfo, UpiPaymentDetailsCard } from '../../components/UpiPaymentDetailsCard';
import { PaymentHelpCard } from '../../components/PaymentHelpCard';

interface PaymentSummary {
  publicReference: string;
  subtotalPaise?: string;
  deliveryChargePaise?: string | null;
  deliveryChargeStatus?: string;
  deliveryPreference?: string;
  packedWeightKg?: string | null;
  isWeightEstimated?: boolean;
  balancePaymentEligible?: boolean;
  totalPaise: string;
  requiredAdvancePaise: string;
  netVerifiedPaise: string;
  outstandingPaise: string;
}

interface BookingContext {
  bookingStatus: string;
  operationalHoldReason?: string | null;
  reservationExpiresAt?: string;
  payments?: Array<{
    id: string;
    publicReference: string;
    status: string;
    claimedAmountPaise: string;
    currentlyCreditedPaise: string;
    verificationNotes?: string | null;
    clarificationReason?: string | null;
  }>;
}

interface CompanyData {
  paymentAccounts: Array<{
    id: string;
    label: string;
    upiId: string | null;
    bankName: string | null;
    accountName: string | null;
    accountNumber: string | null;
    ifscCode: string | null;
  }>;
}

export function BookingPaymentPage() {
  const { bookingId } = useParams<{ bookingId: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [bookingCtx, setBookingCtx] = useState<BookingContext | null>(null);
  const [company, setCompany] = useState<CompanyData | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'UPI' | 'BANK_TRANSFER'>('UPI');
  const [amountInr, setAmountInr] = useState('');
  const [transactionReference, setTransactionReference] = useState('');
  const [paymentDate, setPaymentDate] = useState(new Date().toISOString().slice(0, 10));
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    if (!bookingId) return;
    apiFetch<{ booking: BookingContext; paymentSummary: PaymentSummary }>(`/bookings/${bookingId}`)
      .then((res) => {
        setBookingCtx(res.booking);
        setSummary(res.paymentSummary);
        const suggestedPaise =
          BigInt(res.paymentSummary.netVerifiedPaise) < BigInt(res.paymentSummary.requiredAdvancePaise)
            ? BigInt(res.paymentSummary.requiredAdvancePaise) - BigInt(res.paymentSummary.netVerifiedPaise)
            : BigInt(res.paymentSummary.outstandingPaise);
        setAmountInr((Number(suggestedPaise > 0n ? suggestedPaise : 0n) / 100).toString());
      })
      .catch(() => {
        apiFetch<PaymentSummary>(`/bookings/${bookingId}/payment-summary`).then(setSummary);
      });
    apiFetch<CompanyData>('/company').then(setCompany);
  }, [bookingId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingId || !file) {
      setError(t('payment.screenshotLabel'));
      return;
    }
    setError('');
    setSubmitting(true);

    try {
      const claimedAmountPaise = Math.round(Number(amountInr) * 100);
      const payment = await apiFetch<{ id: string }>(`/bookings/${bookingId}/payments`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod,
          claimedAmountPaise,
          transactionReference,
          paymentDate,
        }),
      });

      const base64Data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? '');
          resolve(result.split(',')[1] ?? '');
        };
        reader.onerror = () => reject(new Error('Failed to read file'));
        reader.readAsDataURL(file);
      });

      await apiFetch(`/payments/${payment.id}/proofs/upload`, {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          contentType: file.type || 'image/png',
          base64Data,
        }),
      });

      setSuccess(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Payment proof submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  if (!summary) return <div className="max-w-3xl mx-auto p-6 text-sm">Loading...</div>;
  const account = company?.paymentAccounts[0];
  const needsUpdate = bookingCtx?.payments?.find((p) => p.status === 'NEEDS_CLARIFICATION' || p.status === 'REJECTED');
  const statusDisp = bookingCtx ? getBookingStatusDisplay(bookingCtx.bookingStatus, bookingCtx.operationalHoldReason) : null;
  const isBlockedStatus = bookingCtx
    ? ['EXPIRED', 'CANCELLED', 'COMPLETED'].includes(bookingCtx.bookingStatus)
    : false;
  const outstandingBig = BigInt(summary.outstandingPaise || '0');
  const balanceEligible = summary.balancePaymentEligible !== false;
  const isEligibleForPayment = Boolean(bookingCtx) && !isBlockedStatus && outstandingBig > 0n && balanceEligible;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold text-[#14452B]">
            {BigInt(summary.netVerifiedPaise) < BigInt(summary.requiredAdvancePaise) ? 'Pay advance' : 'Pay remaining balance'}
          </h1>
          {statusDisp && (
            <span className="px-3 py-1 rounded-full bg-[#F6F4EC] border border-stone-200 text-xs font-bold">
              {statusDisp.label}
            </span>
          )}
        </div>
        <p className="text-sm text-[#17231C]/75">
          {t('payment.bookingRef')} <span className="font-semibold text-[#17231C]">{summary.publicReference}</span>
          {bookingCtx?.reservationExpiresAt && bookingCtx.bookingStatus !== 'CONFIRMED' && (
            <span className="ml-3 text-xs font-semibold text-amber-800">
              • 24h Hold expires: {formatIstDateTime(bookingCtx.reservationExpiresAt)}
            </span>
          )}
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-[#F6F4EC] p-4 rounded-xl text-sm">
          <div>
            <p className="text-xs text-[#17231C]/65">Plant Subtotal</p>
            <p className="font-bold">{formatInrFromPaise(summary.subtotalPaise || summary.totalPaise)}</p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">Delivery Charge</p>
            <p className="font-bold">
              {summary.deliveryPreference === 'SELF_PICKUP'
                ? 'Self-Pickup (₹0)'
                : summary.deliveryChargeStatus === 'PENDING_QUOTE' || summary.deliveryChargeStatus === 'NEEDS_REVIEW' || summary.deliveryChargePaise == null
                  ? 'Delivery charge pending'
                  : formatInrFromPaise(summary.deliveryChargePaise)}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">Final Order Total</p>
            <p className="font-bold">{formatInrFromPaise(summary.totalPaise)}</p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">Net Verified Credit</p>
            <p className="font-bold text-emerald-800">{formatInrFromPaise(summary.netVerifiedPaise)}</p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">Remaining Balance</p>
            <p className="font-bold text-amber-800">{formatInrFromPaise(summary.outstandingPaise)}</p>
          </div>
        </div>

        <p className="text-xs text-[#17231C]/75 font-medium">
          {formatInrFromPaise(summary.netVerifiedPaise)} verified · {formatInrFromPaise(summary.outstandingPaise)} remaining · Full payment required before dispatch.
        </p>

        {bookingCtx?.bookingStatus === 'CONFIRMED' && (
          <div className="p-4 rounded-xl bg-emerald-50 border-2 border-emerald-400 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-sm text-emerald-950">
                  Booking Confirmed! Your Temporary 10% Advance Receipt is ready.
                </p>
                <p className="text-xs text-emerald-800">
                  Download or print your official temporary receipt from your booking details page.
                </p>
              </div>
            </div>
            <Link
              to={`/account/bookings/${bookingId}`}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822] shadow-xs"
            >
              <FileText className="w-4 h-4" />
              Download Temporary Receipt →
            </Link>
          </div>
        )}

        {needsUpdate && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-1">
            <p className="font-bold">
              {needsUpdate.status === 'NEEDS_CLARIFICATION' ? 'Clarification requested' : 'Previous proof rejected'} ({needsUpdate.publicReference})
            </p>
            <p>Reason: {needsUpdate.clarificationReason ?? needsUpdate.verificationNotes ?? 'Please upload a clearer transfer proof.'}</p>
            <p className="font-semibold">Submit your updated payment proof below.</p>
          </div>
        )}

        {isEligibleForPayment ? (
          <UpiPaymentDetailsCard
            account={account as PaymentAccountInfo | undefined}
            amountPaise={
              BigInt(summary.netVerifiedPaise) < BigInt(summary.requiredAdvancePaise)
                ? BigInt(summary.requiredAdvancePaise) - BigInt(summary.netVerifiedPaise)
                : outstandingBig
            }
            bookingReference={summary.publicReference}
            title={t('payment.officialDetails')}
          />
        ) : (
          <div className="p-4 rounded-xl bg-stone-100 border border-stone-300 text-xs text-[#17231C]/80 font-medium">
            {bookingCtx?.bookingStatus === 'EXPIRED'
              ? 'This 24-hour reservation hold has expired. Payment instructions are disabled — please create a new reservation when bookings are open.'
              : bookingCtx?.bookingStatus === 'CANCELLED'
                ? 'This booking has been cancelled. Payment instructions are disabled.'
                : !balanceEligible
                  ? 'Delivery charge pending — our nursery team is quoting delivery based on packed shipment weight and destination. Final-balance payment instructions will unlock once your delivery charge is saved.'
                  : 'This booking has ₹0 remaining balance due. No further payment is required.'}
          </div>
        )}

        <PaymentHelpCard bookingReference={summary.publicReference} />
      </div>

      {!isEligibleForPayment ? null : success ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-6 space-y-3">
          <h2 className="text-lg font-bold text-emerald-900">Proof received.</h2>
          <p className="text-sm text-emerald-800">
            Your booking is not confirmed until we verify the transfer against our bank/UPI statement. Uploading proof does not extend the 24-hour hold.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => navigate(`/account/bookings/${bookingId}`)}
              className="px-4 py-2 rounded-lg bg-[#14452B] text-white text-sm font-semibold"
            >
              {t('payment.viewStatus')}
            </button>
            <Link to="/account" className="px-4 py-2 rounded-lg border border-emerald-300 text-emerald-900 text-sm font-semibold">
              Back to Account
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
          <h2 className="font-bold text-lg text-[#14452B]">
            {needsUpdate ? 'Update payment proof' : 'Submit payment proof'}
          </h2>
          {error && <div className="p-3 rounded-lg bg-red-50 text-red-800 text-sm">{error}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <label className="block font-medium mb-1">{t('payment.method')}</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as 'UPI' | 'BANK_TRANSFER')}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              >
                <option value="UPI">{t('payment.upi')}</option>
                <option value="BANK_TRANSFER">{t('payment.bankTransfer')}</option>
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">{t('payment.amountPaid')}</label>
              <input type="number" required min="1" step="0.01" value={amountInr} onChange={(e) => setAmountInr(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300" />
            </div>
            <div>
              <label className="block font-medium mb-1">{t('payment.utr')}</label>
              <input type="text" required placeholder="429812345678" value={transactionReference} onChange={(e) => setTransactionReference(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300" />
            </div>
            <div>
              <label className="block font-medium mb-1">{t('payment.payDate')}</label>
              <input type="date" required value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300" />
            </div>
          </div>

          <div className="space-y-2">
            <label htmlFor="proof-file-upload" className="block text-sm font-bold text-[#14452B]">
              {t('payment.screenshotLabel')}
            </label>
            <label
              htmlFor="proof-file-upload"
              className="flex flex-col sm:flex-row items-center justify-between gap-3 p-4 rounded-xl border-2 border-dashed border-[#14452B]/40 bg-[#F6F4EC] hover:bg-[#EBF2ED] cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-3">
                <span className="w-10 h-10 rounded-xl bg-[#14452B] text-white flex items-center justify-center shrink-0 shadow-xs">
                  <UploadCloud className="w-5 h-5" />
                </span>
                <div className="text-left">
                  <p className="text-sm font-bold text-[#14452B]">
                    {file ? file.name : 'Select payment screenshot or PDF receipt'}
                  </p>
                  <p className="text-xs text-[#17231C]/70">
                    {file
                      ? `${Math.max(1, Math.round(file.size / 1024))} KB selected`
                      : 'JPG, PNG, WEBP, or PDF (Max 10 MB)'}
                  </p>
                </div>
              </div>
              <span className="px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold shadow-xs shrink-0">
                {file ? 'Change File' : 'Choose File'}
              </span>
            </label>
            <input
              id="proof-file-upload"
              type="file"
              required
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="sr-only"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-[#14452B] text-white font-semibold hover:bg-[#0F3822] disabled:opacity-60"
          >
            {submitting ? t('payment.uploading') : t('payment.submitBtn')}
          </button>
        </form>
      )}
    </div>
  );
}
