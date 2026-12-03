import React, { useEffect, useState } from 'react';
import { Eye, X } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';
import { Modal } from '../../components/Modal';

interface PaymentProof {
  id: string;
  originalFilename: string;
  contentType?: string;
  fileSize?: number;
  sha256Hash?: string;
  scanStatus: string;
  createdAt?: string;
}

interface PaymentQueueItem {
  id: string;
  publicReference: string;
  paymentMethod: string;
  claimedAmountPaise: string;
  verifiedAmountPaise: string | null;
  transactionReference: string;
  paymentDate: string;
  createdAt?: string;
  verifiedAt?: string | null;
  verificationNotes?: string | null;
  status: string;
  isDuplicateFlagged: boolean;
  customer: { fullName: string; mobile: string; email?: string | null };
  proofs: PaymentProof[];
  allocations: Array<{
    booking: {
      id: string;
      publicReference: string;
      totalPaise: string;
      requiredAdvancePaise?: string;
      bookingStatus?: string;
    };
  }>;
}

export function AdminPaymentsPage() {
  const [payments, setPayments] = useState<PaymentQueueItem[]>([]);
  const [selected, setSelected] = useState<PaymentQueueItem | null>(null);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [verifiedInr, setVerifiedInr] = useState('');
  const [notes, setNotes] = useState('');
  const [reasonModal, setReasonModal] = useState<{ item: PaymentQueueItem; mode: 'REJECT' | 'REVERSE' } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const load = () => {
    apiFetch<PaymentQueueItem[]>('/admin/payments').then(setPayments);
  };

  useEffect(() => {
    load();
  }, []);

  const openDetails = async (p: PaymentQueueItem) => {
    setSelected(p);
    setProofUrl(null);
    setVerifiedInr((Number(p.claimedAmountPaise) / 100).toString());
    setNotes(p.verificationNotes ?? 'Verified against bank/UPI statement');
    if (p.proofs.length > 0 && p.proofs[0]) {
      try {
        const res = await apiFetch<{ url: string }>(`/payments/${p.id}/proofs/${p.proofs[0].id}/url`);
        setProofUrl(res.url);
      } catch {
        setProofUrl(null);
      }
    }
  };

  const handleVerify = async (p: PaymentQueueItem, customInr?: string, customNotes?: string) => {
    setError('');
    setMessage('');
    try {
      const paise = customInr ? Math.round(Number(customInr) * 100).toString() : p.claimedAmountPaise;
      await apiFetch(`/admin/payments/${p.id}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          verifiedAmountPaise: paise,
          notes: customNotes ?? 'Verified against bank/UPI statement',
        }),
      });
      setMessage(`Payment ${p.publicReference} verified and posted to ledger.`);
      setSelected(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    }
  };

  const handleReject = (p: PaymentQueueItem) => {
    setActionReason('');
    setReasonModal({ item: p, mode: 'REJECT' });
  };

  const handleReverse = (p: PaymentQueueItem) => {
    setActionReason('');
    setReasonModal({ item: p, mode: 'REVERSE' });
  };

  const submitReasonAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reasonModal || !actionReason.trim()) return;
    const { item, mode } = reasonModal;
    try {
      await apiFetch(`/admin/payments/${item.id}/${mode === 'REJECT' ? 'reject' : 'reverse'}`, {
        method: 'POST',
        body: JSON.stringify({ reason: actionReason.trim() }),
      });
      setMessage(
        mode === 'REJECT'
          ? `Payment ${item.publicReference} rejected.`
          : `Payment ${item.publicReference} reversed and dispatch eligibility recalculated.`
      );
      setReasonModal(null);
      setSelected(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-[#17231C]">Payment Verification Queue</h1>
      {message && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{message}</div>}
      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm">{error}</div>}

      <div className="space-y-4">
        {payments.length === 0 ? (
          <div className="bg-white rounded-xl border border-stone-200 p-8 text-center text-sm text-[#17231C]/65">
            No payment submissions yet.
          </div>
        ) : (
          payments.map((p) => (
            <div key={p.id} className="bg-white rounded-xl border border-stone-200 p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
              <div className="space-y-1 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-bold text-[#14452B]">{p.publicReference}</span>
                  <span className="px-2.5 py-0.5 rounded-full bg-[#F6F4EC] text-xs font-semibold">{p.status}</span>
                  {p.isDuplicateFlagged && (
                    <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 text-xs font-semibold">
                      DUPLICATE UTR / IMAGE FLAG
                    </span>
                  )}
                </div>
                <p className="text-xs text-[#17231C]/75">
                  Customer: <strong>{p.customer.fullName}</strong> ({p.customer.mobile}) • Booking:{' '}
                  <strong>
                    {p.allocations.length > 0
                      ? p.allocations.map((a) => `${a.booking.publicReference} (${formatInrFromPaise(a.booking.totalPaise)})`).join(', ')
                      : 'Unlinked'}
                  </strong>
                </p>
                <p className="text-xs">
                  UTR: <span className="font-mono font-semibold">{p.transactionReference}</span> • Method: {p.paymentMethod} • Date:{' '}
                  {new Date(p.paymentDate).toLocaleDateString('en-IN')}
                </p>
                <p className="font-bold text-base tabular-nums">
                  Claimed: {formatInrFromPaise(p.claimedAmountPaise)}
                  {p.verifiedAmountPaise && (
                    <span className="ml-3 text-emerald-700 text-xs">
                      Verified: {formatInrFromPaise(p.verifiedAmountPaise)}
                    </span>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => openDetails(p)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-stone-300 bg-[#F6F4EC] text-xs font-semibold hover:bg-stone-200/70"
                >
                  <Eye className="w-3.5 h-3.5" />
                  View Details &amp; Proof
                </button>
                {(p.status === 'SUBMITTED' || p.status === 'UNDER_REVIEW') && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleVerify(p)}
                      className="px-4 py-2 rounded-lg bg-[#14452B] text-white text-xs font-semibold hover:bg-[#0F3822]"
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
          ))
        )}
      </div>

      {/* Full Payment & Proof Details Modal */}
      {selected && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-stone-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#14452B]">{selected.publicReference} — Full Details</h2>
                <p className="text-xs text-[#17231C]/65">Status: {selected.status}</p>
              </div>
              <button type="button" onClick={() => setSelected(null)} className="p-1.5 rounded-lg hover:bg-stone-100">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs bg-[#F6F4EC] p-4 rounded-xl">
              <div>
                <p className="text-[#17231C]/60">Customer Name</p>
                <p className="font-bold text-sm">{selected.customer.fullName}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Mobile / Email</p>
                <p className="font-semibold">
                  {selected.customer.mobile} {selected.customer.email ? `• ${selected.customer.email}` : ''}
                </p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Linked Booking(s)</p>
                <p className="font-bold">
                  {selected.allocations.map((a) => `${a.booking.publicReference} (Total ${formatInrFromPaise(a.booking.totalPaise)})`).join(', ') || '—'}
                </p>
              </div>
              <div>
                <p className="text-[#17231C]/60">UTR / Transaction Reference</p>
                <p className="font-mono font-bold text-sm">{selected.transactionReference}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Claimed Amount &amp; Method</p>
                <p className="font-bold text-sm">
                  {formatInrFromPaise(selected.claimedAmountPaise)} ({selected.paymentMethod})
                </p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Payment Date / Submitted</p>
                <p className="font-semibold">
                  {new Date(selected.paymentDate).toLocaleDateString('en-IN')}
                  {selected.createdAt ? ` • Submitted ${new Date(selected.createdAt).toLocaleString('en-IN')}` : ''}
                </p>
              </div>
            </div>

            {/* Proof Preview */}
            <div className="space-y-2">
              <h3 className="text-sm font-bold text-[#17231C]">Uploaded Payment Evidence</h3>
              {selected.proofs.length === 0 ? (
                <p className="text-xs text-amber-800 bg-amber-50 p-3 rounded-lg">No screenshot uploaded yet.</p>
              ) : (
                <div className="border border-stone-200 rounded-xl p-4 space-y-3">
                  {selected.proofs.map((pr) => (
                    <div key={pr.id} className="text-xs space-y-1">
                      <p className="font-semibold">
                        {pr.originalFilename} • {pr.scanStatus}
                      </p>
                      {pr.sha256Hash && (
                        <p className="font-mono text-[11px] text-[#17231C]/60 break-all">
                          SHA-256: {pr.sha256Hash}
                        </p>
                      )}
                    </div>
                  ))}
                  {proofUrl && (
                    <div className="space-y-2">
                      <img
                        src={proofUrl}
                        alt="Payment proof"
                        className="max-h-80 rounded-lg border border-stone-200 object-contain bg-stone-50"
                      />
                      <a
                        href={proofUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-block text-xs font-semibold text-[#14452B] underline"
                      >
                        Open full resolution in new tab →
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>

            {(selected.status === 'SUBMITTED' || selected.status === 'UNDER_REVIEW') && (
              <div className="border-t border-stone-200 pt-4 space-y-3 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Verified Amount (₹)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={verifiedInr}
                      onChange={(e) => setVerifiedInr(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Verification Notes</label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => handleReject(selected)}
                    className="px-4 py-2 rounded-lg border border-red-300 text-red-700 font-semibold"
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    onClick={() => handleVerify(selected, verifiedInr, notes)}
                    className="px-4 py-2 rounded-lg bg-[#14452B] text-white font-semibold"
                  >
                    Confirm &amp; Post to Ledger
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <Modal
        open={Boolean(reasonModal)}
        onClose={() => setReasonModal(null)}
        title={
          reasonModal?.mode === 'REVERSE'
            ? `Reverse Verified Payment — ${reasonModal.item.publicReference}`
            : `Reject Payment — ${reasonModal?.item.publicReference ?? ''}`
        }
        subtitle={
          reasonModal?.mode === 'REVERSE'
            ? 'This appends a compensating ledger reversal and locks dispatch if a balance becomes due.'
            : 'Provide a clear reason for the customer.'
        }
      >
        <form onSubmit={submitReasonAction} className="space-y-4 text-xs">
          <div>
            <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
              Reason
            </label>
            <textarea
              required
              rows={3}
              placeholder="Enter documented reason..."
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setReasonModal(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
              Cancel
            </button>
            <button
              type="submit"
              className={`px-5 py-2 rounded-xl text-white font-bold ${
                reasonModal?.mode === 'REVERSE' ? 'bg-amber-700 hover:bg-amber-800' : 'bg-red-700 hover:bg-red-800'
              }`}
            >
              {reasonModal?.mode === 'REVERSE' ? 'Confirm Reversal' : 'Confirm Rejection'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
