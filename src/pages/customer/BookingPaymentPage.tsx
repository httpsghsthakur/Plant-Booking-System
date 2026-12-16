import { copy } from '../../i18n/copy';
import { BookingProgress, HoldClock } from '../../components/BookingProgress';
import { Retry } from '../../components/Feedback';
import { parseRupees, paymentInput } from '../../lib/amount';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, FileText, UploadCloud } from 'lucide-react';
import { apiFetch, formatInrFromPaise, getBookingStatusDisplay } from '../../lib/api';
import { PaymentAccountInfo, UpiPaymentDetailsCard } from '../../components/UpiPaymentDetailsCard';
import { PaymentHelpCard } from '../../components/PaymentHelpCard';

interface PaymentSummary {
  publicReference: string;
  pendingVerificationPaise?: string;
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
  const { t, i18n } = useTranslation();
  const hi = i18n.language === 'hi';
  const [failed, setFailed] = useState(false);
  const [paymentId, setPaymentId] = useState<string>();
  const [companyFailed, setCompanyFailed] = useState(false);
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
  const [bookingCtx, setBookingCtx] = useState<BookingContext | null>(null);
  const [company, setCompany] = useState<CompanyData | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'UPI' | 'BANK_TRANSFER'>('UPI');
  const [amountInr, setAmountInr] = useState('');
  const [transactionReference, setTransactionReference] = useState('');
  const [paymentDate, setPaymentDate] = useState(
    new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Kolkata' }),
  );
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
        setAmountInr(paymentInput(suggestedPaise));
      })
      .catch(() => setFailed(true));
    apiFetch<CompanyData>('/company', { cache: 'no-store' })
      .then(setCompany)
      .catch(() => setCompanyFailed(true));
  }, [bookingId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || success) return;
    if (transactionReference.trim().length < 4) {
      setError(copy('Enter a valid transaction reference.', 'मान्य लेनदेन संदर्भ भरें।'));
      return;
    }
    if (file && file.size > 10 * 1024 * 1024) {
      setError(hi ? 'फ़ाइल 10 MB से बड़ी है।' : 'Choose a file up to 10 MB.');
      return;
    }
    if (!bookingId || !file) {
      setError(t('payment.screenshotLabel'));
      return;
    }
    setError('');
    setSubmitting(true);

    try {
      const claimedAmountPaise = parseRupees(amountInr).toString();
      if (claimedAmountPaise === '0')
        throw new Error(hi ? 'सही राशि भरें।' : 'Enter a positive rupee amount with up to two decimal places.');
      const payment = paymentId
        ? { id: paymentId }
        : await apiFetch<{ id: string }>(`/bookings/${bookingId}/payments`, {
            method: 'POST',
            body: JSON.stringify({
              paymentMethod,
              claimedAmountPaise,
              transactionReference,
              paymentDate,
            }),
          });

      setPaymentId(payment.id);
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

  if (failed) return <Retry />;
  if (!summary) return <div className="skeleton" />;
  const account = company?.paymentAccounts[0];
  const needsUpdate = bookingCtx?.payments?.find(
    (p) => p.status === 'NEEDS_CLARIFICATION' || p.status === 'REJECTED',
  );
  const statusDisp = bookingCtx
    ? getBookingStatusDisplay(bookingCtx.bookingStatus, bookingCtx.operationalHoldReason)
    : null;
  const isBlockedStatus = bookingCtx
    ? ['EXPIRED', 'CANCELLED', 'COMPLETED'].includes(bookingCtx.bookingStatus)
    : false;
  const outstandingBig = BigInt(summary.outstandingPaise || '0');
  const balanceEligible = summary.balancePaymentEligible !== false;
  const isEligibleForPayment = Boolean(bookingCtx) && !isBlockedStatus && outstandingBig > 0n && balanceEligible;

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <BookingProgress step={success ? 5 : 4} />
      {companyFailed && <Retry />}
      {summary.pendingVerificationPaise && BigInt(summary.pendingVerificationPaise) > 0n && (
        <div className="rounded-lg p-4 bg-amber-50 border border-amber-200" role="status">
          {formatInrFromPaise(summary.pendingVerificationPaise)} ·{' '}
          {copy(
            'Reported, awaiting verification. Do not pay the same amount twice.',
            'भुगतान दर्ज है। सत्यापन बाकी है। उसी राशि का दोबारा भुगतान न करें।',
          )}
        </div>
      )}
      <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold text-[#14452B]">
            {success
              ? copy('Payment proof', 'भुगतान प्रमाण')
              : BigInt(summary.netVerifiedPaise) < BigInt(summary.requiredAdvancePaise)
                ? hi
                  ? 'अग्रिम भुगतान'
                  : 'Pay advance'
                : hi
                  ? 'शेष भुगतान'
                  : 'Pay remaining balance'}
          </h1>
          {statusDisp && (
            <span className="px-3 py-1 rounded-full bg-[#F6F4EC] border border-stone-200 text-xs font-bold">
              {statusDisp.label}
            </span>
          )}
        </div>
        <p className="text-sm text-[#17231C]/75">
          {t('payment.bookingRef')} <span className="font-semibold text-[#17231C]">{summary.publicReference}</span>
          {bookingCtx?.reservationExpiresAt && bookingCtx.bookingStatus === 'AWAITING_ADVANCE' && (
            <HoldClock expires={bookingCtx.reservationExpiresAt} />
          )}
        </p>

        <p className="font-bold">
          {hi ? 'आवश्यक अग्रिम' : 'Required advance'} · {formatInrFromPaise(summary.requiredAdvancePaise)}
        </p>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-[#F6F4EC] p-4 rounded-xl text-sm">
          <div>
            <p className="text-xs text-[#17231C]/65">{copy('Plant Subtotal', 'पौधों की कुल राशि')}</p>
            <p className="font-bold">{formatInrFromPaise(summary.subtotalPaise || summary.totalPaise)}</p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">{copy('Delivery Charge', 'परिवहन शुल्क')}</p>
            <p className="font-bold">
              {summary.deliveryPreference === 'SELF_PICKUP'
                ? copy('Self-Pickup (₹0)', 'स्वयं लें (₹0)')
                : summary.deliveryChargeStatus === 'PENDING_QUOTE' ||
                    summary.deliveryChargeStatus === 'NEEDS_REVIEW' ||
                    summary.deliveryChargePaise == null
                  ? copy('Delivery charge pending', 'परिवहन शुल्क तय होना बाकी')
                  : formatInrFromPaise(summary.deliveryChargePaise)}
            </p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">{copy('Final Order Total', 'कुल राशि')}</p>
            <p className="font-bold">{formatInrFromPaise(summary.totalPaise)}</p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">{copy('Net Verified Credit', 'सत्यापित जमा')}</p>
            <p className="font-bold text-emerald-800">{formatInrFromPaise(summary.netVerifiedPaise)}</p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">{copy('Remaining Balance', 'शेष राशि')}</p>
            <p className="font-bold text-amber-800">{formatInrFromPaise(summary.outstandingPaise)}</p>
          </div>
        </div>

        <p className="text-xs text-[#17231C]/75 font-medium">
          {formatInrFromPaise(summary.netVerifiedPaise)} {copy('verified ·', 'सत्यापित ·')}{' '}
          {formatInrFromPaise(summary.outstandingPaise)}{' '}
          {copy('remaining · Full payment required before dispatch.', 'शेष · प्रेषण से पहले पूरा भुगतान आवश्यक है।')}
        </p>

        {bookingCtx?.bookingStatus === 'CONFIRMED' && (
          <div className="p-4 rounded-xl bg-emerald-50 border-2 border-emerald-400 flex flex-wrap items-center justify-between gap-3 shadow-xs">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-sm text-emerald-950">{copy('Booking confirmed', 'बुकिंग पक्की है')}</p>
                <p className="text-xs text-emerald-800">
                  {copy(
                    'View issued documents and verified payments in your booking.',
                    'जारी दस्तावेज़ और सत्यापित भुगतान अपनी बुकिंग में देखें।',
                  )}
                </p>
              </div>
            </div>
            <Link
              to={`/account/bookings/${bookingId}`}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822] shadow-xs"
            >
              <FileText className="w-4 h-4" />
              {copy('View booking →', 'बुकिंग देखें →')}
            </Link>
          </div>
        )}

        {needsUpdate && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-1">
            <p className="font-bold">
              {needsUpdate.status === 'NEEDS_CLARIFICATION'
                ? copy('Clarification requested', 'स्पष्टीकरण आवश्यक')
                : copy('Previous proof rejected', 'पिछला प्रमाण अस्वीकृत')}{' '}
              ({needsUpdate.publicReference})
            </p>
            <p>
              {copy('Reason:', 'कारण')}{' '}
              {needsUpdate.clarificationReason ??
                needsUpdate.verificationNotes ??
                'Please upload a clearer transfer proof.'}
            </p>
            <p className="font-semibold">
              {copy('Submit your updated payment proof below.', 'नीचे नया भुगतान प्रमाण भेजें।')}
            </p>
          </div>
        )}

        {success ? null : isEligibleForPayment ? (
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
              ? copy(
                  'This 24-hour reservation hold has expired. Payment instructions are disabled — please create a new reservation when bookings are open.',
                  '24 घंटे की अवधि समाप्त हुई। बुकिंग खुलने पर नया आरक्षण करें।',
                )
              : bookingCtx?.bookingStatus === 'CANCELLED'
                ? copy(
                    'This booking has been cancelled. Payment instructions are disabled.',
                    'बुकिंग रद्द है। भुगतान न करें।',
                  )
                : !balanceEligible
                  ? copy(
                      'Delivery charge pending — our nursery team is quoting delivery based on packed shipment weight and destination. Final-balance payment instructions will unlock once your delivery charge is saved.',
                      'पैक किए गए पौधों के वज़न और गंतव्य के आधार पर परिवहन शुल्क तय होने के बाद शेष राशि चुकाएँ।',
                    )
                  : copy(
                      'This booking has ₹0 remaining balance due. No further payment is required.',
                      'शेष राशि शून्य है। और भुगतान आवश्यक नहीं है।',
                    )}
          </div>
        )}

        <PaymentHelpCard bookingReference={summary.publicReference} />
      </div>

      {!isEligibleForPayment ? null : success ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-6 space-y-3">
          <h2 className="text-lg font-bold text-emerald-900">
            {hi ? 'प्रमाण मिला। सत्यापन बाकी है।' : 'Proof received · Verification pending'}
          </h2>
          <p className="text-sm text-emerald-800">
            {hi
              ? 'हमारी टीम बैंक या यूपीआई से भुगतान की जाँच करेगी। केवल प्रमाण भेजने से भुगतान सत्यापित नहीं होता।'
              : 'The nursery will check the transfer against its bank or UPI statement. The amount is credited only after verification.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => navigate(`/account/bookings/${bookingId}`)}
              className="px-4 py-2 rounded-lg bg-[#14452B] text-white text-sm font-semibold"
            >
              {t('payment.viewStatus')}
            </button>
            <Link
              to="/account"
              className="px-4 py-2 rounded-lg border border-emerald-300 text-emerald-900 text-sm font-semibold"
            >
              {copy('Back to Account', 'खाते पर लौटें')}
            </Link>
          </div>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4">
          <h2 className="font-bold text-lg text-[#14452B]">
            {needsUpdate
              ? copy('Update payment proof', 'प्रमाण बदलें')
              : copy('Submit payment proof', 'भुगतान का प्रमाण भेजें')}
          </h2>
          {error && (
            <div role="alert" className="p-3 rounded-lg bg-red-50 text-red-800 text-sm">
              {error}
            </div>
          )}
          {paymentId && (
            <p role="status">
              {hi ? 'भुगतान दर्ज है। केवल फ़ाइल फिर भेजें।' : 'Transfer recorded. Retry the file upload for this payment.'}
            </p>
          )}
          <fieldset disabled={!!paymentId || submitting} className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <label htmlFor="bookingpaymentpage-1" className="block font-medium mb-1">
                {t('payment.method')}
              </label>
              <select
                id="bookingpaymentpage-1"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as 'UPI' | 'BANK_TRANSFER')}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              >
                <option value="UPI">{t('payment.upi')}</option>
                <option value="BANK_TRANSFER">{t('payment.bankTransfer')}</option>
              </select>
            </div>
            <div>
              <label htmlFor="bookingpaymentpage-2" className="block font-medium mb-1">
                {t('payment.amountPaid')}
              </label>
              <input
                id="bookingpaymentpage-2"
                type="number"
                required
                min="0.01"
                inputMode="decimal"
                step="0.01"
                value={amountInr}
                onChange={(e) => setAmountInr(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
            <div>
              <label htmlFor="bookingpaymentpage-3" className="block font-medium mb-1">
                {t('payment.utr')}
              </label>
              <input
                id="bookingpaymentpage-3"
                type="text"
                required
                placeholder="429812345678"
                value={transactionReference}
                onChange={(e) => setTransactionReference(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
            <div>
              <label htmlFor="bookingpaymentpage-4" className="block font-medium mb-1">
                {t('payment.payDate')}
              </label>
              <input
                id="bookingpaymentpage-4"
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
          </fieldset>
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
                    {file
                      ? file.name
                      : copy('Select payment screenshot or PDF receipt', 'भुगतान का स्क्रीनशॉट या पीडीएफ चुनें')}
                  </p>
                  <p className="text-xs text-[#17231C]/70">
                    {file
                      ? `${Math.max(1, Math.round(file.size / 1024))} KB selected`
                      : 'JPG, PNG, WEBP, or PDF (Max 10 MB)'}
                  </p>
                </div>
              </div>
              <span className="px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold shadow-xs shrink-0">
                {file ? copy('Change File', 'फ़ाइल बदलें') : copy('Choose File', 'फ़ाइल चुनें')}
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
            type="submit" aria-busy={submitting}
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
