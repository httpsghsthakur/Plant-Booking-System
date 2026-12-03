import React, { useEffect, useState } from 'react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';

interface PaymentQueueItem {
  id: string;
  publicReference: string;
  paymentMethod: string;
  claimedAmountPaise: string;
  verifiedAmountPaise: string | null;
  transactionReference: string;
  paymentDate: string;
  status: string;
  isDuplicateFlagged: boolean;
  customer: { fullName: string; mobile: string };
  proofs: Array<{ id: string; originalFilename: string; scanStatus: string }>;
  allocations: Array<{ booking: { id: string; publicReference: string; totalPaise: string } }>;
}

export function AdminPaymentsPage() {
  const [payments, setPayments] = useState<PaymentQueueItem[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = () => {
    apiFetch<PaymentQueueItem[]>('/admin/payments').then(setPayments);
  };

  useEffect(() => {
    load();
  }, []);

  const handleVerify = async (p: PaymentQueueItem) => {
    setError('');
    setMessage('');
    try {
      await apiFetch(`/admin/payments/${p.id}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          verifiedAmountPaise: p.claimedAmountPaise,
          notes: 'Verified against bank/UPI statement',
        }),
      });
      setMessage(`Payment ${p.publicReference} verified and ledger updated.`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    }
  };

  const handleReject = async (p: PaymentQueueItem) => {
    const reason = window.prompt('Enter rejection reason:');
    if (!reason) return;
    await apiFetch(`/admin/payments/${p.id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    load();
  };

  const handleReverse = async (p: PaymentQueueItem) => {
    const reason = window.prompt('Enter reversal reason (recalculates dispatch eligibility):');
    if (!reason) return;
    await apiFetch(`/admin/payments/${p.id}/reverse`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    });
    load();
  };

  const viewProof = async (paymentId: string, proofId: string) => {
    const { url } = await apiFetch<{ url: string }>(`/payments/${paymentId}/proofs/${proofId}/url`);
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-[#214B35]">Payment Verification Queue</h1>
      {message && <div className="p-3 rounded-lg bg-emerald-50 text-emerald-800 text-sm">{message}</div>}
      {error && <div className="p-3 rounded-lg bg-red-50 text-red-800 text-sm">{error}</div>}

      <div className="space-y-4">
        {payments.map((p) => (
          <div key={p.id} className="bg-white rounded-xl border border-[#214B35]/15 p-5 flex flex-wrap justify-between gap-4">
            <div className="space-y-1 text-sm">
              <div className="flex items-center gap-2">
                <span className="font-bold text-[#214B35]">{p.publicReference}</span>
                <span className="px-2 py-0.5 rounded bg-[#F7F5EE] text-xs font-semibold">{p.status}</span>
                {p.isDuplicateFlagged && (
                  <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 text-xs font-semibold">
                    DUPLICATE UTR / IMAGE FLAG
                  </span>
                )}
              </div>
              <p className="text-xs text-[#17231C]/75">
                Customer: {p.customer.fullName} ({p.customer.mobile}) • Booking:{' '}
                {p.allocations.map((a) => a.booking.publicReference).join(', ')}
              </p>
              <p className="text-xs">
                UTR: <span className="font-mono font-semibold">{p.transactionReference}</span> • Method: {p.paymentMethod}
              </p>
              <p className="font-bold text-base">Claimed: {formatInrFromPaise(p.claimedAmountPaise)}</p>
              {p.proofs.map((pr) => (
                <button
                  key={pr.id}
                  type="button"
                  onClick={() => viewProof(p.id, pr.id)}
                  className="text-xs text-[#214B35] underline mr-3"
                >
                  View Proof ({pr.originalFilename})
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {(p.status === 'SUBMITTED' || p.status === 'UNDER_REVIEW') && (
                <>
                  <button
                    type="button"
                    onClick={() => handleVerify(p)}
                    className="px-4 py-2 rounded-lg bg-[#214B35] text-white text-xs font-semibold hover:bg-[#1a3c2a]"
                  >
                    Verify &amp; Post to Ledger
                  </button>
                  <button
                    type="button"
                    onClick={() => handleReject(p)}
                    className="px-4 py-2 rounded-lg border border-red-300 text-red-700 text-xs font-semibold"
                  >
                    Reject
                  </button>
                </>
              )}
              {p.status === 'VERIFIED' && (
                <button
                  type="button"
                  onClick={() => handleReverse(p)}
                  className="px-4 py-2 rounded-lg border border-amber-400 text-amber-800 text-xs font-semibold"
                >
                  Reverse Payment
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
