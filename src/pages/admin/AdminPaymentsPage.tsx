import { useCallback } from 'react';
import { useYearUrl } from '../../lib/seasonYear';
import { parseRupees } from '../../lib/amount';
import React, { useEffect, useMemo, useState } from 'react';
import { Eye } from 'lucide-react';
import { apiFetch, formatInrFromPaise, formatIstDateTime } from '../../lib/api';
import { getSupabaseAccessToken } from '../../lib/supabase';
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

interface LedgerEntry {
  id: string;
  entryType: string;
  amountPaise: string;
  sourceReference?: string | null;
  recordedAt: string;
}

interface PaymentQueueItem {
  id: string;
  publicReference: string;
  paymentMethod: string;
  claimedAmountPaise: string;
  verifiedAmountPaise: string | null;
  currentlyCreditedPaise?: string;
  transactionReference: string;
  paymentDate: string;
  createdAt?: string;
  verifiedAt?: string | null;
  verificationNotes?: string | null;
  receivingAccountId?: string | null;
  receivingAccountLabel?: string | null;
  clarificationReason?: string | null;
  status: string;
  isDuplicateFlagged: boolean;
  earliestHoldExpiresAt?: string | null;
  customer: { fullName: string; mobile: string; email?: string | null };
  proofs: PaymentProof[];
  allocations: Array<{
    allocatedPaise?: string;
    booking: {
      id: string;
      publicReference: string;
      totalPaise: string;
      requiredAdvancePaise?: string;
      netVerifiedPaise?: string;
      outstandingPaise?: string;
      bookingStatus?: string;
      paymentStatus?: string;
      fulfilmentStatus?: string;
      operationalHoldReason?: string | null;
      reservationExpiresAt?: string;
      subtotalPaise?: string;
      deliveryPreference?: string;
      deliveryChargePaise?: string | null;
      deliveryChargeStatus?: string;
      ledgerEntries?: LedgerEntry[];
    };
  }>;
}

type TabKey = 'ALL' | 'REVIEW' | 'AWAITING_PROOF' | 'VERIFIED' | 'NEEDS_CLARIFICATION' | 'REJECTED' | 'REVERSED';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'REVIEW', label: 'Proofs to review' },
  { key: 'AWAITING_PROOF', label: 'Awaiting proof' },
  { key: 'NEEDS_CLARIFICATION', label: 'Needs clarification' },
  { key: 'VERIFIED', label: 'Verified' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: 'REVERSED', label: 'Reversed' },
  { key: 'ALL', label: 'All' },
];

export function AdminPaymentsPage() {
  const yearUrl = useYearUrl();
  const [query, setQuery] = useState('');
  const [payments, setPayments] = useState<PaymentQueueItem[]>([]);
  const [activeTab, setActiveTab] = useState<TabKey>('REVIEW');
  const [selected, setSelected] = useState<PaymentQueueItem | null>(null);
  const [proofError, setProofError] = useState(false);
  const [proofIndex, setProofIndex] = useState(0);
  const [proofUrl, setProofUrl] = useState<string | null>(null);
  const [verifiedInr, setVerifiedInr] = useState('');
  const [mismatchReason, setMismatchReason] = useState('');
  const [confirmMismatch, setConfirmMismatch] = useState(false);
  const [editMethod, setEditMethod] = useState('UPI');
  const [editUtr, setEditUtr] = useState('');
  const [editPayDate, setEditPayDate] = useState('');
  const [receivingAccount, setReceivingAccount] = useState('Primary Nursery UPI / Bank');
  const [notes, setNotes] = useState('');
  const [accounts, setAccounts] = useState<
    Array<{ id: string; label: string; upiId?: string; bankName?: string }>
  >([]);
  const [confirmVerifyOpen, setConfirmVerifyOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [reasonModal, setReasonModal] = useState<{
    item: PaymentQueueItem;
    mode: 'REJECT' | 'CLARIFY' | 'REVERSE';
  } | null>(null);
  const [actionReason, setActionReason] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [hasLoaded, setHasLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [lastLoadedAt, setLastLoadedAt] = useState<string | null>(null);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError('');
    apiFetch<PaymentQueueItem[]>(yearUrl('/admin/payments'))
      .then((rows) => {
        setPayments(rows);
        setHasLoaded(true);
        setLastLoadedAt(new Date().toISOString());
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Failed to load payment verification queue.');
      })
      .finally(() => {
        setLoading(false);
      });
  }, [yearUrl]);

  useEffect(() => {
    load();
    apiFetch<{ paymentAccounts?: Array<{ id: string; label: string; upiId?: string; bankName?: string }> }>(
      '/company',
    )
      .then((c) => {
        if (c.paymentAccounts && c.paymentAccounts.length > 0) {
          setAccounts(c.paymentAccounts);
        }
      })
      .catch(() => {});
  }, [load]);

  const filteredPayments = useMemo(() => {
    const term = query.trim().toLowerCase();
    return payments.filter((p) => {
      if (
        term &&
        ![
          p.publicReference,
          p.transactionReference,
          p.customer.fullName,
          p.customer.mobile,
          ...p.allocations.map((a) => a.booking.publicReference),
        ]
          .join(' ')
          .toLowerCase()
          .includes(term)
      )
        return false;
      if (activeTab === 'ALL') return true;
      if (activeTab === 'REVIEW') {
        return (p.status === 'SUBMITTED' || p.status === 'UNDER_REVIEW') && p.proofs.length > 0;
      }
      if (activeTab === 'AWAITING_PROOF') {
        return (p.status === 'SUBMITTED' || p.status === 'UNDER_REVIEW') && p.proofs.length === 0;
      }
      return p.status === activeTab;
    });
  }, [payments, activeTab, query]);

  const tabCounts = useMemo(() => {
    const counts: Record<TabKey, number> = {
      ALL: payments.length,
      REVIEW: 0,
      AWAITING_PROOF: 0,
      VERIFIED: 0,
      NEEDS_CLARIFICATION: 0,
      REJECTED: 0,
      REVERSED: 0,
    };
    for (const p of payments) {
      if (p.status === 'SUBMITTED' || p.status === 'UNDER_REVIEW') {
        if (p.proofs.length > 0) counts.REVIEW += 1;
        else counts.AWAITING_PROOF += 1;
      } else if (p.status in counts) {
        counts[p.status as TabKey] += 1;
      }
    }
    return counts;
  }, [payments]);

  const closeSelected = () => {
    setProofUrl(null);
    setSelected(null);
  };

  const openDetails = async (p: PaymentQueueItem) => {
    setSelected(p);
    setProofIndex(0);
    const booking = p.allocations[0]?.booking;
    if (booking && booking.netVerifiedPaise == null) {
      apiFetch<{ summary?: Partial<typeof booking> }>(`/admin/bookings/${booking.id}`)
        .then(({ summary }) => {
          if (summary)
            setSelected((prev) =>
              prev?.id === p.id
                ? {
                    ...p,
                    allocations: p.allocations.map((a, i) =>
                      i ? a : { ...a, booking: { ...a.booking, ...summary } },
                    ),
                  }
                : prev,
            );
        })
        .catch(() => setError('Booking totals unavailable. Check your booking permissions.'));
    }
    setProofUrl(null);
    setVerifiedInr('');
    setMismatchReason('');
    setConfirmMismatch(false);
    setEditMethod(p.paymentMethod);
    setEditUtr(p.transactionReference);
    setEditPayDate(p.paymentDate.slice(0, 10));
    setReceivingAccount(p.receivingAccountLabel ?? accounts[0]?.label ?? 'Primary Nursery UPI / Bank');
    setNotes(p.verificationNotes ?? 'Verified against bank/UPI statement');
  };
  const selectedProof = selected?.proofs[proofIndex];
  const selectedId = selected?.id;
  useEffect(() => {
    const proof = selectedProof;
    setProofUrl(null);
    setProofError(false);
    if (!selectedId || !proof) return;
    const controller = new AbortController();
    let url = '';
    const loadProof = async () => {
      try {
        const res = await apiFetch<{ url: string }>(`/payments/${selectedId}/proofs/${proof.id}/url`);
        const token = getSupabaseAccessToken();
        const apiBase = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';
        const targetUrl = res.url.startsWith('http') ? res.url : `${apiBase}${res.url}`;
        const internal =
          new URL(targetUrl, location.origin).origin ===
          new URL(apiBase || location.origin, location.origin).origin;
        const fileRes = await fetch(targetUrl, {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
          credentials: internal ? 'include' : 'omit',
          headers: internal && token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!fileRes.ok) {
          throw new Error(`Proof download failed (${fileRes.status})`);
        }
        const blob = await fileRes.blob();
        if (controller.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setProofUrl(url);
      } catch {
        if (!controller.signal.aborted) setProofError(true);
      }
    };
    void loadProof();
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [selectedId, selectedProof]);
  const executeVerify = async () => {
    if (!selected) return;
    setError('');
    setMessage('');
    const paiseBig = parseRupees(verifiedInr);
    if (paiseBig <= 0n) {
      setConfirmVerifyOpen(false);
      setError('Enter the positive bank-confirmed amount in ₹ from your bank/UPI statement.');
      return;
    }
    const isAmtMismatch = paiseBig !== BigInt(selected.claimedAmountPaise);
    if (isAmtMismatch) {
      if (mismatchReason.trim().length < 5) {
        setConfirmVerifyOpen(false);
        setError(
          'Provide a mismatch reason (at least 5 characters) when bank-confirmed amount differs from claimed amount.',
        );
        return;
      }
      if (!confirmMismatch) {
        setConfirmVerifyOpen(false);
        setError('Explicitly confirm the amount mismatch before posting to the ledger.');
        return;
      }
    }
    if (verifying) return;
    setVerifying(true);
    try {
      const paise = paiseBig.toString();
      await apiFetch(`/admin/payments/${selected.id}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          verifiedAmountPaise: paise,
          mismatchReason: isAmtMismatch ? mismatchReason.trim() : undefined,
          confirmMismatch: isAmtMismatch ? confirmMismatch : undefined,
          paymentMethod: editMethod,
          transactionReference: editUtr,
          paymentDate: editPayDate,
          receivingAccountLabel: receivingAccount,
          notes,
        }),
      });
      setMessage(`Payment ${selected.publicReference} verified and posted to ledger.`);
      setConfirmVerifyOpen(false);
      setSelected(null);
      load();
    } catch (err) {
      setConfirmVerifyOpen(false);
      setError(
        (err instanceof Error ? err.message : 'Verification failed') +
          ' Check the refreshed ledger before retrying.',
      );
      closeSelected();
      load();
    } finally {
      setVerifying(false);
    }
  };

  const submitReasonAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reasonModal || !actionReason.trim()) return;
    const { item, mode } = reasonModal;
    const endpoint = mode === 'REJECT' ? 'reject' : mode === 'CLARIFY' ? 'clarify' : 'reverse';
    try {
      await apiFetch(`/admin/payments/${item.id}/${endpoint}`, {
        method: 'POST',
        body: JSON.stringify({ reason: actionReason.trim() }),
      });
      setMessage(
        mode === 'REJECT'
          ? `Payment ${item.publicReference} rejected.`
          : mode === 'CLARIFY'
            ? `Clarification requested for ${item.publicReference}.`
            : `Payment ${item.publicReference} reversed and booking/dispatch eligibility recalculated.`,
      );
      setReasonModal(null);
      setSelected(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    }
  };

  const primaryBooking = selected?.allocations[0]?.booking;
  const claimedPaise = BigInt(selected?.claimedAmountPaise ?? '0');
  const verifyAmountPaise = parseRupees(verifiedInr);
  const isAmountMismatch = Boolean(selected && verifyAmountPaise > 0n && verifyAmountPaise !== claimedPaise);
  const mismatchReady = !isAmountMismatch || (mismatchReason.trim().length >= 5 && confirmMismatch);
  const currentNetPaise = BigInt(primaryBooking?.netVerifiedPaise ?? '0');
  const canProject = selected?.allocations.length === 1 && primaryBooking?.netVerifiedPaise != null;
  const projectedNetPaise = currentNetPaise + verifyAmountPaise;
  const bookingTotalPaise = BigInt(primaryBooking?.totalPaise ?? '0');
  const reqAdvPaise = BigInt(primaryBooking?.requiredAdvancePaise ?? '0');
  const projectedOutstanding = bookingTotalPaise > projectedNetPaise ? bookingTotalPaise - projectedNetPaise : 0n;
  const willConfirm = projectedNetPaise >= reqAdvPaise && reqAdvPaise > 0n;
  const deliveryQuotePending =
    primaryBooking?.deliveryPreference === 'TRANSPORTER_DELIVERY' &&
    (primaryBooking?.deliveryChargeStatus !== 'QUOTED' || primaryBooking?.deliveryChargePaise == null);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#17231C]">Payment Verification Queue</h1>
        <p className="text-xs text-[#17231C]/65">
          Proof submitted is not money received. Match each transfer against official bank/UPI statements before
          crediting.
        </p>
      </div>

      {/* Status Tabs */}
      <div className="actions text-sm">
        <input
          className="bg-white border rounded-lg p-3 w-full sm:max-w-md"
          type="search"
          aria-label="Search payments"
          placeholder="Customer, booking, payment or UTR"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <span role="status">{hasLoaded && filteredPayments.length + ' matching payments'}</span>
      </div>
      <div className="flex flex-wrap gap-2">
        {TABS.map((t) => (
          <button
            key={t.key}
            aria-pressed={activeTab === t.key}
            type="button"
            onClick={() => setActiveTab(t.key)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
              activeTab === t.key
                ? 'bg-[#14452B] text-white border-[#14452B]'
                : 'bg-white text-[#17231C]/75 border-stone-200 hover:bg-stone-50'
            }`}
          >
            {t.label} ({!hasLoaded && (loading || loadError) ? '—' : tabCounts[t.key]})
          </button>
        ))}
      </div>

      {message && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">
          {message}
        </div>
      )}
      {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm">{error}</div>}
      {loadError && (
        <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex flex-wrap items-center justify-between gap-2">
          <div>
            <strong>{hasLoaded ? 'Showing stale payment queue' : 'Could not load payment queue'}:</strong>{' '}
            {loadError}
            {hasLoaded && lastLoadedAt && (
              <span className="ml-2 text-[#17231C]/70">(Last updated: {formatIstDateTime(lastLoadedAt)})</span>
            )}
          </div>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="px-3.5 py-1.5 rounded-lg bg-[#14452B] text-white font-bold hover:bg-[#0F3822] disabled:opacity-50"
          >
            {loading ? 'Retrying...' : 'Retry'}
          </button>
        </div>
      )}

      <div className="space-y-4">
        {!hasLoaded && loading ? (
          <div className="bg-white rounded-xl border border-stone-200 p-8 text-center text-sm text-[#17231C]/65">
            Loading payment verification queue...
          </div>
        ) : !hasLoaded && loadError ? (
          <div className="bg-white rounded-xl border border-red-200 p-8 text-center space-y-3">
            <p className="text-sm font-semibold text-red-800">
              Payment queue could not be loaded. Counts and items are unavailable until the request succeeds.
            </p>
            <button
              type="button"
              onClick={load}
              className="px-4 py-2 rounded-lg bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
            >
              Retry loading queue
            </button>
          </div>
        ) : filteredPayments.length === 0 ? (
          <div className="bg-white rounded-xl border border-stone-200 p-8 text-center text-sm text-[#17231C]/65">
            No payments in this queue.
          </div>
        ) : (
          filteredPayments.map((p) => {
            const isPending =
              p.status === 'SUBMITTED' || p.status === 'UNDER_REVIEW' || p.status === 'NEEDS_CLARIFICATION';
            const credited =
              p.currentlyCreditedPaise ?? (p.status === 'VERIFIED' ? (p.verifiedAmountPaise ?? '0') : '0');
            const firstAlloc = p.allocations[0]?.booking;
            const expectedAmount =
              firstAlloc?.netVerifiedPaise != null && firstAlloc.requiredAdvancePaise != null
                ? BigInt(firstAlloc.netVerifiedPaise) < BigInt(firstAlloc.requiredAdvancePaise)
                  ? (BigInt(firstAlloc.requiredAdvancePaise) - BigInt(firstAlloc.netVerifiedPaise)).toString()
                  : firstAlloc.outstandingPaise
                : null;

            return (
              <div
                key={p.id}
                className="bg-white rounded-xl border border-stone-200 p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs"
              >
                <div className="space-y-1 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-sm text-[#14452B]">{p.publicReference}</span>
                    <span
                      className={`px-2.5 py-0.5 rounded-full font-semibold ${
                        p.status === 'REVERSED' || p.status === 'REJECTED'
                          ? 'bg-red-100 text-red-800'
                          : p.status === 'VERIFIED'
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      {p.status}
                    </span>
                    {p.isDuplicateFlagged && (
                      <span className="px-2 py-0.5 rounded bg-red-100 text-red-800 font-semibold">
                        DUPLICATE UTR / IMAGE FLAG
                      </span>
                    )}
                    {p.earliestHoldExpiresAt && isPending && (
                      <span className="px-2 py-0.5 rounded bg-amber-50 text-amber-900 font-semibold">
                        Hold expires: {formatIstDateTime(p.earliestHoldExpiresAt)}
                      </span>
                    )}
                  </div>
                  <p className="text-[#17231C]/80">
                    Customer: <strong>{p.customer.fullName}</strong> ({p.customer.mobile}) • Booking:{' '}
                    <strong>
                      {p.allocations.length > 0
                        ? p.allocations
                            .map(
                              (a) =>
                                `${a.booking.publicReference} (Total ${formatInrFromPaise(a.booking.totalPaise)})`,
                            )
                            .join(', ')
                        : 'Unlinked'}
                    </strong>
                  </p>
                  <p>
                    UTR: <span className="font-mono font-semibold">{p.transactionReference}</span> • Method:{' '}
                    {p.paymentMethod} • Submitted: {formatIstDateTime(p.createdAt ?? p.paymentDate)}
                  </p>
                  <div className="flex flex-wrap items-center gap-4 pt-1 text-sm font-bold tabular-nums">
                    <span>Claimed: {formatInrFromPaise(p.claimedAmountPaise)}</span>
                    {expectedAmount && (
                      <span className="text-[#17231C]/70 text-xs font-semibold">
                        Expected due: {formatInrFromPaise(expectedAmount)}
                      </span>
                    )}
                    <span className={BigInt(credited) > 0n ? 'text-emerald-700' : 'text-red-700'}>
                      Currently Credited: {formatInrFromPaise(credited)}
                    </span>
                    {p.status === 'REVERSED' && p.verifiedAmountPaise && (
                      <span className="text-xs font-medium text-red-700">
                        (Previously verified {formatInrFromPaise(p.verifiedAmountPaise)} — Reversed)
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openDetails(p)}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold ${
                      isPending
                        ? 'bg-[#14452B] text-white hover:bg-[#0F3822]'
                        : 'border border-stone-300 bg-[#F6F4EC] hover:bg-stone-200/70'
                    }`}
                  >
                    <Eye className="w-3.5 h-3.5" />
                    {isPending ? 'Review payment' : 'View Details & Proof'}
                  </button>
                  {p.status === 'VERIFIED' && (
                    <button
                      type="button"
                      onClick={() => {
                        setActionReason('');
                        setReasonModal({ item: p, mode: 'REVERSE' });
                      }}
                      className="px-4 py-2 rounded-lg border border-amber-400 text-amber-800 text-xs font-semibold"
                    >
                      Reverse Payment
                    </button>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Review / Details Modal */}
      {selected && (
        <Modal
          open
          onClose={closeSelected}
          maxWidthClass="max-w-4xl"
          title={selected.publicReference + ' · Payment review'}
          subtitle={selected.status.replaceAll('_', ' ')}
        >
          <div className="space-y-5 text-xs">
            {/* Side-by-side: Proof + Expected/Ledger */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* Left: Uploaded Proof */}
              <div className="space-y-2">
                <h3 className="text-sm font-bold text-[#17231C]">Uploaded Payment Proof</h3>
                {selected.proofs.length === 0 ? (
                  <p className="text-amber-800 bg-amber-50 p-3 rounded-lg">No screenshot uploaded yet.</p>
                ) : (
                  <div className="border border-stone-200 rounded-xl p-3 space-y-3">
                    {selected.proofs.map((pr, index) => (
                      <div key={pr.id} className="space-y-1">
                        <p className="font-semibold">
                          <button
                            type="button"
                            aria-pressed={proofIndex === index}
                            className="underline"
                            onClick={() => setProofIndex(index)}
                          >
                            {pr.originalFilename}
                          </button>{' '}
                          · {pr.scanStatus}
                        </p>
                        {pr.sha256Hash && (
                          <p className="font-mono text-[10px] text-[#17231C]/60 break-all">
                            SHA-256: {pr.sha256Hash}
                          </p>
                        )}
                      </div>
                    ))}
                    {proofError && <p role="alert">Unable to load proof. Reopen the payment to retry.</p>}
                    {!proofError && !proofUrl && <p role="status">Loading proof…</p>}
                    {proofUrl && (
                      <div className="space-y-2">
                        {selected.proofs[proofIndex]?.contentType === 'application/pdf' ||
                        selected.proofs[proofIndex]?.originalFilename.toLowerCase().endsWith('.pdf') ? (
                          <p>PDF receipt · Open in a separate tab to review.</p>
                        ) : (
                          <img
                            src={proofUrl}
                            alt="Payment proof"
                            className="max-h-72 w-full rounded-lg border border-stone-200 object-contain bg-stone-50"
                          />
                        )}
                        <a
                          href={proofUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-block font-semibold text-[#14452B] underline"
                        >
                          Open full resolution →
                        </a>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Right: Booking Context, Previous Credits & Ledger */}
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3 bg-[#F6F4EC] p-3.5 rounded-xl">
                  <div>
                    <p className="text-[#17231C]/60">Claimed Amount (Customer Proof)</p>
                    <p className="font-bold text-sm tabular-nums">
                      {formatInrFromPaise(selected.claimedAmountPaise)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#17231C]/60">Bank-Confirmed Amount (To Credit)</p>
                    <p
                      className={`font-bold text-sm tabular-nums ${verifyAmountPaise > 0n ? 'text-[#14452B]' : 'text-amber-800'}`}
                    >
                      {verifyAmountPaise > 0n
                        ? formatInrFromPaise(verifyAmountPaise)
                        : 'Enter from bank statement'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#17231C]/60">Currently Credited (This Payment)</p>
                    <p className="font-bold text-sm text-emerald-800 tabular-nums">
                      {selected.currentlyCreditedPaise != null
                        ? formatInrFromPaise(selected.currentlyCreditedPaise)
                        : '—'}
                    </p>
                  </div>
                  {primaryBooking && (
                    <>
                      <div>
                        <p className="text-[#17231C]/60">Order Total / 10% Advance</p>
                        <p className="font-semibold tabular-nums">
                          {formatInrFromPaise(primaryBooking.totalPaise)} /{' '}
                          {primaryBooking.requiredAdvancePaise == null
                            ? '—'
                            : formatInrFromPaise(primaryBooking.requiredAdvancePaise)}
                        </p>
                        {deliveryQuotePending && (
                          <p className="text-[10px] font-semibold text-amber-800 mt-0.5">
                            Plant subtotal only · delivery quote pending
                          </p>
                        )}
                      </div>
                      <div className="col-span-2">
                        <p className="text-[#17231C]/60">Previous Net Credits / Remaining</p>
                        <p className="font-semibold tabular-nums">
                          {primaryBooking.netVerifiedPaise == null
                            ? '—'
                            : formatInrFromPaise(primaryBooking.netVerifiedPaise)}{' '}
                          /{' '}
                          {primaryBooking.outstandingPaise == null
                            ? '—'
                            : formatInrFromPaise(primaryBooking.outstandingPaise)}
                        </p>
                      </div>
                    </>
                  )}
                </div>

                {primaryBooking?.ledgerEntries && primaryBooking.ledgerEntries.length > 0 && (
                  <div className="border border-stone-200 rounded-xl p-3 space-y-2">
                    <p className="font-bold text-[#14452B]">Booking Payment Ledger</p>
                    <div className="space-y-1 max-h-40 overflow-y-auto">
                      {primaryBooking.ledgerEntries.map((le) => (
                        <div
                          key={le.id}
                          className="flex justify-between text-[11px] py-1 border-b border-stone-100 last:border-0"
                        >
                          <span>
                            {le.entryType} {le.sourceReference ? `(${le.sourceReference})` : ''}
                          </span>
                          <span className="font-bold tabular-nums">{formatInrFromPaise(le.amountPaise)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Reviewer Verification Controls (Pending Proofs Only) */}
            {(selected.status === 'SUBMITTED' ||
              selected.status === 'UNDER_REVIEW' ||
              selected.status === 'NEEDS_CLARIFICATION') && (
              <div className="border-t border-stone-200 pt-4 space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="review-1" className="block font-semibold mb-1">
                      Bank-Confirmed Amount (₹) *
                    </label>
                    <input
                      id="review-1"
                      type="number"
                      step="0.01"
                      min="0.01"
                      placeholder="Enter exact bank credit"
                      value={verifiedInr}
                      onChange={(e) => {
                        setVerifiedInr(e.target.value);
                        setConfirmMismatch(false);
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 font-bold"
                    />
                    <p className="text-[10px] text-[#17231C]/60 mt-0.5">
                      Never defaulted to order total. Enter exact amount seen on bank/UPI statement.
                    </p>
                  </div>
                  <div>
                    <label htmlFor="review-2" className="block font-semibold mb-1">
                      Payment Method
                    </label>
                    <select
                      id="review-2"
                      value={editMethod}
                      onChange={(e) => setEditMethod(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300"
                    >
                      <option value="UPI">UPI</option>
                      <option value="BANK_TRANSFER">Bank Transfer</option>
                      <option value="NEFT_RTGS_IMPS">NEFT / RTGS / IMPS</option>
                      <option value="CASH_AT_NURSERY">Cash at Nursery</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="review-3" className="block font-semibold mb-1">
                      UTR / Bank Reference
                    </label>
                    <input
                      id="review-3"
                      type="text"
                      value={editUtr}
                      onChange={(e) => setEditUtr(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300 font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="review-4" className="block font-semibold mb-1">
                      Credit Date
                    </label>
                    <input
                      id="review-4"
                      type="date"
                      value={editPayDate}
                      onChange={(e) => setEditPayDate(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300"
                    />
                  </div>
                  <div>
                    <label htmlFor="review-5" className="block font-semibold mb-1">
                      Receiving Account
                    </label>
                    <input
                      id="review-5"
                      type="text"
                      value={receivingAccount}
                      onChange={(e) => setReceivingAccount(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300"
                    />
                  </div>
                  <div>
                    <label htmlFor="review-6" className="block font-semibold mb-1">
                      Reviewer Note
                    </label>
                    <input
                      id="review-6"
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-stone-300"
                    />
                  </div>
                </div>

                {isAmountMismatch && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 space-y-2.5">
                    <p className="font-bold text-xs">
                      Amount Mismatch Detected: Customer claimed {formatInrFromPaise(claimedPaise)}, bank-confirmed
                      amount is {formatInrFromPaise(verifyAmountPaise)}.
                    </p>
                    <div>
                      <label htmlFor="review-7" className="block font-semibold mb-1">
                        Mismatch Reason * (min 5 characters)
                      </label>
                      <input
                        id="review-7"
                        type="text"
                        required
                        placeholder="Explain why bank credit differs from claimed proof..."
                        value={mismatchReason}
                        onChange={(e) => setMismatchReason(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg border border-amber-300 bg-white"
                      />
                    </div>
                    <label className="flex items-start gap-2 cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={confirmMismatch}
                        onChange={(e) => setConfirmMismatch(e.target.checked)}
                        className="mt-0.5"
                      />
                      <span>
                        I explicitly confirm the bank/UPI statement shows {formatInrFromPaise(verifyAmountPaise)}{' '}
                        instead of {formatInrFromPaise(claimedPaise)}.
                      </span>
                    </label>
                  </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setActionReason('');
                      setReasonModal({ item: selected, mode: 'CLARIFY' });
                    }}
                    className="px-4 py-2 rounded-lg border border-amber-400 text-amber-800 font-semibold"
                  >
                    Request clarification
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setActionReason('');
                      setReasonModal({ item: selected, mode: 'REJECT' });
                    }}
                    className="px-4 py-2 rounded-lg border border-red-300 text-red-700 font-semibold"
                  >
                    Reject proof
                  </button>
                  <button
                    type="button"
                    disabled={verifyAmountPaise <= 0n || !mismatchReady}
                    onClick={() => setConfirmVerifyOpen(true)}
                    className="px-5 py-2 rounded-lg bg-[#14452B] text-white font-bold hover:bg-[#0F3822] disabled:opacity-50"
                  >
                    Verify received payment
                  </button>
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}

      {/* Verify Confirmation Modal */}
      <Modal
        open={confirmVerifyOpen}
        onClose={() => setConfirmVerifyOpen(false)}
        title="Confirm Verified Payment Credit"
      >
        <div className="space-y-4 text-xs">
          <div className="bg-[#F6F4EC] p-4 rounded-xl space-y-2">
            <div className="flex justify-between">
              <span>Claimed amount (customer proof)</span>
              <strong>{formatInrFromPaise(claimedPaise)}</strong>
            </div>
            <div className="flex justify-between">
              <span>Bank-confirmed amount being applied</span>
              <strong className="text-emerald-800">{formatInrFromPaise(verifyAmountPaise)}</strong>
            </div>
            <div className="flex justify-between">
              <span>Order total{deliveryQuotePending ? ' (plant subtotal · quote pending)' : ''}</span>
              <strong>{formatInrFromPaise(bookingTotalPaise)}</strong>
            </div>
            <div className="flex justify-between">
              <span>New net verified credit</span>
              <strong>{canProject ? formatInrFromPaise(projectedNetPaise) : '—'}</strong>
            </div>
            <div className="flex justify-between">
              <span>New remaining balance</span>
              <strong>{canProject ? formatInrFromPaise(projectedOutstanding) : '—'}</strong>
            </div>
            {isAmountMismatch && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-950">
                <p className="font-bold">Confirmed Mismatch</p>
                <p>Reason: {mismatchReason.trim()}</p>
              </div>
            )}
            <div className="flex justify-between border-t border-stone-200 pt-2">
              <span>Booking confirmation impact</span>
              <strong className={willConfirm ? 'text-emerald-800' : 'text-amber-800'}>
                {!canProject || reqAdvPaise === 0n
                  ? 'Check booking after posting'
                  : willConfirm
                    ? 'Advance threshold met · subject to booking checks'
                    : 'Below advance threshold'}
              </strong>
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmVerifyOpen(false)}
              className="px-4 py-2 rounded-xl border border-stone-300 font-semibold"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={verifying}
              onClick={executeVerify}
              className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold disabled:opacity-50"
            >
              {verifying ? 'Posting...' : 'Confirm & Post to Ledger'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Reason Modal for Reject / Clarify / Reverse */}
      <Modal
        open={Boolean(reasonModal)}
        onClose={() => setReasonModal(null)}
        title={
          reasonModal?.mode === 'REVERSE'
            ? `Reverse Verified Payment — ${reasonModal.item.publicReference}`
            : reasonModal?.mode === 'CLARIFY'
              ? `Request Clarification — ${reasonModal.item.publicReference}`
              : `Reject Proof — ${reasonModal?.item.publicReference ?? ''}`
        }
        subtitle={
          reasonModal?.mode === 'REVERSE'
            ? 'Impact: Appends a compensating reversal entry, recalculates net verified balance, reverts booking to Payment reversed / needs review if below 10%, and blocks dispatch.'
            : 'Provide a clear customer-facing reason.'
        }
      >
        <form onSubmit={submitReasonAction} className="space-y-4 text-xs">
          {reasonModal?.mode === 'REVERSE' && reasonModal.item.allocations[0]?.booking && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 space-y-1">
              <p className="font-bold">Reversal Impact Preview</p>
              <p>
                Booking: <strong>{reasonModal.item.allocations[0].booking.publicReference}</strong> • Current
                Fulfilment: <strong>{reasonModal.item.allocations[0].booking.fulfilmentStatus}</strong>
              </p>
              <p>
                Net credit will drop by{' '}
                <strong>
                  {formatInrFromPaise(
                    reasonModal.item.currentlyCreditedPaise ?? reasonModal.item.verifiedAmountPaise ?? '0',
                  )}
                </strong>
                , and dispatch release will be blocked.
              </p>
            </div>
          )}
          <div>
            <label
              htmlFor="review-8"
              className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
            >
              Documented Reason *
            </label>
            <textarea
              id="review-8"
              required
              rows={3}
              placeholder="Enter documented reason..."
              value={actionReason}
              onChange={(e) => setActionReason(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setReasonModal(null)}
              className="px-4 py-2 rounded-xl border border-stone-300 font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`px-5 py-2 rounded-xl text-white font-bold ${
                reasonModal?.mode === 'REVERSE'
                  ? 'bg-amber-700 hover:bg-amber-800'
                  : reasonModal?.mode === 'CLARIFY'
                    ? 'bg-amber-600 hover:bg-amber-700'
                    : 'bg-red-700 hover:bg-red-800'
              }`}
            >
              {reasonModal?.mode === 'REVERSE'
                ? 'Confirm Reversal'
                : reasonModal?.mode === 'CLARIFY'
                  ? 'Send Clarification Request'
                  : 'Confirm Rejection'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
