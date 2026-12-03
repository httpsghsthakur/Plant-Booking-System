import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { apiFetch, formatInrFromPaise } from '../../lib/api';

interface PaymentSummary {
  publicReference: string;
  totalPaise: string;
  requiredAdvancePaise: string;
  netVerifiedPaise: string;
  outstandingPaise: string;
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
  const [summary, setSummary] = useState<PaymentSummary | null>(null);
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
    apiFetch<PaymentSummary>(`/bookings/${bookingId}/payment-summary`).then((s) => {
      setSummary(s);
      const suggestedPaise = BigInt(s.netVerifiedPaise) === 0n ? BigInt(s.requiredAdvancePaise) : BigInt(s.outstandingPaise);
      setAmountInr((Number(suggestedPaise) / 100).toString());
    });
    apiFetch<CompanyData>('/company').then(setCompany);
  }, [bookingId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingId || !file) {
      setError('Please select a payment screenshot or PDF receipt.');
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

  if (!summary) return <div className="max-w-3xl mx-auto p-6">Loading payment instructions...</div>;
  const account = company?.paymentAccounts[0];

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="bg-white rounded-2xl border border-[#214B35]/15 p-6 space-y-4">
        <h1 className="text-2xl font-bold text-[#214B35]">Manual UPI / Bank Payment</h1>
        <p className="text-sm text-[#17231C]/75">
          Booking Reference: <span className="font-semibold text-[#17231C]">{summary.publicReference}</span>
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#F7F5EE] p-4 rounded-xl text-sm">
          <div>
            <p className="text-xs text-[#17231C]/65">Total Value</p>
            <p className="font-bold">{formatInrFromPaise(summary.totalPaise)}</p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">Min 10% Advance</p>
            <p className="font-bold text-[#214B35]">{formatInrFromPaise(summary.requiredAdvancePaise)}</p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">Verified Paid</p>
            <p className="font-bold">{formatInrFromPaise(summary.netVerifiedPaise)}</p>
          </div>
          <div>
            <p className="text-xs text-[#17231C]/65">Outstanding</p>
            <p className="font-bold text-amber-800">{formatInrFromPaise(summary.outstandingPaise)}</p>
          </div>
        </div>

        {account && (
          <div className="border border-[#C5A46B] bg-[#C5A46B]/10 rounded-xl p-4 text-sm space-y-1">
            <p className="font-bold text-[#214B35]">Official Payment Details — {account.label}</p>
            {account.upiId && <p>UPI ID: <span className="font-mono font-semibold">{account.upiId}</span></p>}
            {account.bankName && <p>Bank: {account.bankName}</p>}
            {account.accountName && <p>Account Name: {account.accountName}</p>}
            {account.accountNumber && <p>Account No: <span className="font-mono">{account.accountNumber}</span></p>}
            {account.ifscCode && <p>IFSC: <span className="font-mono">{account.ifscCode}</span></p>}
          </div>
        )}
      </div>

      {success ? (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-6 space-y-3">
          <h2 className="text-lg font-bold text-emerald-900">Payment Proof Submitted for Verification</h2>
          <p className="text-sm text-emerald-800">
            Uploading a screenshot does not automatically confirm your booking. Our finance team will verify the
            receipt in our bank/UPI account and update your booking status.
          </p>
          <button
            type="button"
            onClick={() => navigate(`/account/bookings/${bookingId}`)}
            className="px-4 py-2 rounded-lg bg-[#214B35] text-white text-sm font-semibold"
          >
            View Booking Status
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="bg-white rounded-2xl border border-[#214B35]/15 p-6 space-y-4">
          <h2 className="font-bold text-lg text-[#214B35]">Submit Payment Proof</h2>
          {error && <div className="p-3 rounded-lg bg-red-50 text-red-800 text-sm">{error}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <label className="block font-medium mb-1">Payment Method</label>
              <select
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value as 'UPI' | 'BANK_TRANSFER')}
                className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25"
              >
                <option value="UPI">UPI</option>
                <option value="BANK_TRANSFER">Bank Transfer (NEFT/RTGS/IMPS)</option>
              </select>
            </div>
            <div>
              <label className="block font-medium mb-1">Amount Paid (₹)</label>
              <input
                type="number"
                required
                min="1"
                step="0.01"
                value={amountInr}
                onChange={(e) => setAmountInr(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">UTR / Transaction Reference</label>
              <input
                type="text"
                required
                placeholder="e.g. 429812345678"
                value={transactionReference}
                onChange={(e) => setTransactionReference(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
            </div>
            <div>
              <label className="block font-medium mb-1">Payment Date</label>
              <input
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">Payment Screenshot / Receipt (JPG, PNG, WEBP, PDF, max 10 MB)</label>
            <input
              type="file"
              required
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="block w-full text-sm"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-lg bg-[#214B35] text-white font-semibold hover:bg-[#1a3c2a] disabled:opacity-60"
          >
            {submitting ? 'Uploading Proof...' : 'Submit Payment Proof'}
          </button>
        </form>
      )}
    </div>
  );
}
