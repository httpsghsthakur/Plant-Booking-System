import { useCallback } from 'react';
import { useYearUrl } from '../../lib/seasonYear';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2, ExternalLink, AlertTriangle } from 'lucide-react';
import { apiFetch, formatIstDateTime } from '../../lib/api';
import { Modal } from '../../components/Modal';

interface SeasonRow {
  id: string;
  code: string;
  name: string;
  nameHi: string;
  financialYear: string;
  status: string;
  dispatchStatus: string;
  bookingOpensAt: string;
  bookingClosesAt: string;
  finalPaymentOpensAt: string | null;
  finalPaymentDeadline: string | null;
  expectedDispatchStart: string;
  expectedDispatchEnd: string;
  autoOpenBooking: boolean;
  autoCloseBooking: boolean;
  publicAnnouncementEn: string | null;
  _count: { bookings: number };
}

interface ReadinessReport {
  ready: boolean;
  pricedVarieties: number;
  activeVarieties: number;
  sellableStock: number;
  lotBackedStock?: number;
  pendingQcStock?: number;
  hasPolicy: boolean;
  hasPaymentAccount: boolean;
  datesValid?: boolean;
}

interface FinalPaymentPreview {
  recipientCount: number;
  excludedCount: number;
  exclusionReason: string;
  channels: string[];
  sampleCopy: string;
}

export function AdminSeasonsPage() {
  const yearUrl = useYearUrl();
  const [seasons, setSeasons] = useState<SeasonRow[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [extendTarget, setExtendTarget] = useState<SeasonRow | null>(null);
  const [extendDate, setExtendDate] = useState('');
  const [readinessModal, setReadinessModal] = useState<{ season: SeasonRow; report: ReadinessReport } | null>(null);
  const [paymentPreviewModal, setPaymentPreviewModal] = useState<{ season: SeasonRow; preview: FinalPaymentPreview } | null>(null);
  const [form, setForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    financialYear: '2026-27',
    bookingOpensAt: '',
    bookingClosesAt: '',
    finalPaymentOpensAt: '',
    finalPaymentDeadline: '',
    expectedDispatchStart: '',
    expectedDispatchEnd: '',
    autoOpenBooking: true,
    autoCloseBooking: true,
    publicAnnouncementEn: '',
  });

  const load = useCallback(() => apiFetch<SeasonRow[]>(yearUrl('/admin/seasons')).then(setSeasons), [yearUrl]);
  useEffect(() => {
    load();
  }, [load]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setMsg('');
    try {
      await apiFetch('/admin/seasons', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          bookingOpensAt: new Date(form.bookingOpensAt).toISOString(),
          bookingClosesAt: new Date(form.bookingClosesAt).toISOString(),
          finalPaymentOpensAt: form.finalPaymentOpensAt ? new Date(form.finalPaymentOpensAt).toISOString() : undefined,
          finalPaymentDeadline: form.finalPaymentDeadline ? new Date(form.finalPaymentDeadline).toISOString() : undefined,
          expectedDispatchStart: new Date(form.expectedDispatchStart).toISOString(),
          expectedDispatchEnd: new Date(form.expectedDispatchEnd).toISOString(),
        }),
      });
      setShowCreate(false);
      setMsg('Season created in DRAFT status.');
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to create season');
    }
  };

  const checkReadiness = async (s: SeasonRow) => {
    setErr('');
    try {
      const report = await apiFetch<ReadinessReport>(`/admin/seasons/${s.id}/readiness`);
      setReadinessModal({ season: s, report });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to check launch readiness');
    }
  };

  const transitionBooking = async (id: string, action: 'OPEN' | 'PAUSE' | 'CLOSE' | 'REOPEN' | 'EXTEND', closeIso?: string) => {
    setErr('');
    setMsg('');
    if (action === 'EXTEND' && !closeIso) {
      const target = seasons.find((s) => s.id === id) ?? null;
      setExtendTarget(target);
      setExtendDate(target ? target.bookingClosesAt.slice(0, 10) : '');
      return;
    }
    if (action === 'OPEN' || action === 'REOPEN') {
      try {
        const report = await apiFetch<ReadinessReport>(`/admin/seasons/${id}/readiness`);
        if (!report.ready) {
          const target = seasons.find((s) => s.id === id)!;
          setReadinessModal({ season: target, report });
          setErr('Launch readiness check failed: ensure prices, lot-backed sellable stock, active policy, payment account, and dates are configured before opening.');
          return;
        }
      } catch (e) {
        setErr(e instanceof Error ? e.message : 'Launch readiness check failed — cannot open season.');
        return;
      }
    }
    const targetName = seasons.find((s) => s.id === id)?.name ?? 'this season';
    if (!closeIso && !window.confirm(`Confirm ${action} for ${targetName}? This immediately affects customer-facing booking availability.`)) {
      return;
    }
    try {
      await apiFetch(`/admin/seasons/${id}/booking-window`, {
        method: 'POST',
        body: JSON.stringify({ action, newBookingClosesAt: closeIso }),
      });
      setMsg(`Season pre-booking updated (${action}).`);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Action failed');
    }
  };

  const transitionDispatch = async (id: string, dispatchStatus: string) => {
    setErr('');
    setMsg('');
    const targetName = seasons.find((s) => s.id === id)?.name ?? 'this season';
    if (!window.confirm(`Confirm setting dispatch operations to ${dispatchStatus} for ${targetName}?`)) {
      return;
    }
    try {
      await apiFetch(`/admin/seasons/${id}/dispatch-status`, {
        method: 'POST',
        body: JSON.stringify({ dispatchStatus }),
      });
      setMsg(`Season dispatch status updated to ${dispatchStatus}.`);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Action failed');
    }
  };

  const openFinalPaymentPreview = async (s: SeasonRow) => {
    setErr('');
    setMsg('');
    try {
      const preview = await apiFetch<FinalPaymentPreview>(`/admin/seasons/${s.id}/request-final-payment-preview`);
      setPaymentPreviewModal({ season: s, preview });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load final payment preview');
    }
  };

  const confirmFinalPaymentSend = async () => {
    if (!paymentPreviewModal) return;
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch<{ bookingsNotified: number }>(`/admin/seasons/${paymentPreviewModal.season.id}/request-final-payment`, {
        method: 'POST',
        body: JSON.stringify({ channels: ['IN_APP', 'EMAIL'] }),
      });
      setMsg(`Final payment reminders queued for ${res.bookingsNotified} confirmed bookings.`);
      setPaymentPreviewModal(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to send reminders');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#214B35]">Seasons &amp; Booking</h1>
          <p className="text-xs text-[#17231C]/70">
            Configure seasonal pre-booking windows, final payment deadlines, launch readiness, and dispatch operations.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate(!showCreate)}
          className="px-4 py-2 rounded-lg bg-[#214B35] text-white text-xs font-semibold"
        >
          {showCreate ? 'Cancel' : '+ New Season'}
        </button>
      </div>

      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm">{err}</div>}

      {showCreate && (
        <form onSubmit={handleCreate} className="bg-white rounded-xl border border-[#214B35]/15 p-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <input required placeholder="Season Code (e.g. WINTER-2027-28)" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} className="px-3 py-2 rounded border" />
          <input required placeholder="Financial Year (e.g. 2027-28)" value={form.financialYear} onChange={(e) => setForm({ ...form, financialYear: e.target.value })} className="px-3 py-2 rounded border" />
          <input required placeholder="Season Name (EN)" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="px-3 py-2 rounded border" />
          <input required placeholder="Season Name (HI)" value={form.nameHi} onChange={(e) => setForm({ ...form, nameHi: e.target.value })} className="px-3 py-2 rounded border" />
          <div>
            <label className="block font-medium mb-1">Pre-Booking Opens</label>
            <input required type="datetime-local" value={form.bookingOpensAt} onChange={(e) => setForm({ ...form, bookingOpensAt: e.target.value })} className="w-full px-3 py-2 rounded border" />
          </div>
          <div>
            <label className="block font-medium mb-1">Pre-Booking Closes</label>
            <input required type="datetime-local" value={form.bookingClosesAt} onChange={(e) => setForm({ ...form, bookingClosesAt: e.target.value })} className="w-full px-3 py-2 rounded border" />
          </div>
          <div>
            <label className="block font-medium mb-1">Final Payment Opens (Optional)</label>
            <input type="datetime-local" value={form.finalPaymentOpensAt} onChange={(e) => setForm({ ...form, finalPaymentOpensAt: e.target.value })} className="w-full px-3 py-2 rounded border" />
          </div>
          <div>
            <label className="block font-medium mb-1">Final Payment Deadline (Optional)</label>
            <input type="datetime-local" value={form.finalPaymentDeadline} onChange={(e) => setForm({ ...form, finalPaymentDeadline: e.target.value })} className="w-full px-3 py-2 rounded border" />
          </div>
          <div>
            <label className="block font-medium mb-1">Expected Dispatch Start</label>
            <input required type="datetime-local" value={form.expectedDispatchStart} onChange={(e) => setForm({ ...form, expectedDispatchStart: e.target.value })} className="w-full px-3 py-2 rounded border" />
          </div>
          <div>
            <label className="block font-medium mb-1">Expected Dispatch End</label>
            <input required type="datetime-local" value={form.expectedDispatchEnd} onChange={(e) => setForm({ ...form, expectedDispatchEnd: e.target.value })} className="w-full px-3 py-2 rounded border" />
          </div>
          <input placeholder="Public Announcement (EN)" value={form.publicAnnouncementEn} onChange={(e) => setForm({ ...form, publicAnnouncementEn: e.target.value })} className="sm:col-span-2 px-3 py-2 rounded border" />
          <div className="sm:col-span-2 flex gap-4">
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.autoOpenBooking} onChange={(e) => setForm({ ...form, autoOpenBooking: e.target.checked })} />
              Auto-open on start date
            </label>
            <label className="flex items-center gap-1.5">
              <input type="checkbox" checked={form.autoCloseBooking} onChange={(e) => setForm({ ...form, autoCloseBooking: e.target.checked })} />
              Auto-close on end date
            </label>
          </div>
          <button type="submit" className="sm:col-span-2 py-2.5 rounded-lg bg-[#214B35] text-white font-semibold">
            Create Season
          </button>
        </form>
      )}

      <div className="space-y-4">
        {seasons.map((s) => (
          <div key={s.id} className="bg-white rounded-xl border border-[#214B35]/15 p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="font-bold text-base text-[#214B35]">{s.name}</span>{' '}
                <span className="text-[#17231C]/65">({s.code} • FY {s.financialYear})</span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2.5 py-1 rounded bg-[#F7F5EE] font-semibold">Booking: {s.status}</span>
                <span className="px-2.5 py-1 rounded bg-emerald-50 text-emerald-800 font-semibold">
                  Dispatch: {s.dispatchStatus}
                </span>
                <span className="px-2.5 py-1 rounded bg-slate-100 font-semibold">
                  {s._count.bookings} bookings
                </span>
                <Link
                  to="/plants"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-stone-300 font-semibold hover:bg-stone-50"
                >
                  Preview storefront <ExternalLink className="w-3 h-3" />
                </Link>
                <button
                  type="button"
                  onClick={() => checkReadiness(s)}
                  className="px-2.5 py-1 rounded border border-[#14452B]/30 text-[#14452B] font-semibold hover:bg-[#E7F2EA]"
                >
                  Check launch readiness
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#F7F5EE] p-3 rounded-lg">
              <div>
                <p className="text-[#17231C]/60">Pre-Booking Window (IST)</p>
                <p className="font-medium">
                  {formatIstDateTime(s.bookingOpensAt)} → {formatIstDateTime(s.bookingClosesAt)}
                </p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Final Payment Schedule (IST)</p>
                <p className="font-medium">
                  {s.finalPaymentOpensAt ? formatIstDateTime(s.finalPaymentOpensAt) : 'Open anytime'} →{' '}
                  {s.finalPaymentDeadline ? formatIstDateTime(s.finalPaymentDeadline) : 'Before dispatch'}
                </p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Seasonal Dispatch Window (IST)</p>
                <p className="font-medium">
                  {formatIstDateTime(s.expectedDispatchStart)} → {formatIstDateTime(s.expectedDispatchEnd)}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              {(s.status === 'DRAFT' || s.status === 'UPCOMING') && (
                <button type="button" onClick={() => transitionBooking(s.id, 'OPEN')} className="px-3.5 py-1.5 rounded bg-[#214B35] text-white font-semibold">
                  Open Booking
                </button>
              )}
              {s.status === 'PAUSED' && (
                <button type="button" onClick={() => transitionBooking(s.id, 'REOPEN')} className="px-4 py-1.5 rounded bg-[#14452B] text-white font-bold shadow-xs">
                  Resume booking
                </button>
              )}
              {s.status === 'CLOSED' && (
                <button type="button" onClick={() => transitionBooking(s.id, 'REOPEN')} className="px-3.5 py-1.5 rounded bg-[#214B35] text-white font-semibold">
                  Reopen Booking
                </button>
              )}
              {s.status === 'OPEN' && (
                <button type="button" onClick={() => transitionBooking(s.id, 'PAUSE')} className="px-3 py-1.5 rounded border border-amber-400 text-amber-800 font-medium">
                  Pause Booking
                </button>
              )}
              {(s.status === 'OPEN' || s.status === 'PAUSED') && (
                <button type="button" onClick={() => transitionBooking(s.id, 'CLOSE')} className="px-3 py-1.5 rounded border border-red-300 text-red-700 font-medium">
                  Close Booking
                </button>
              )}
              {s.status !== 'ARCHIVED' && (
                <button type="button" onClick={() => transitionBooking(s.id, 'EXTEND')} className="px-3 py-1.5 rounded border border-[#214B35]/30 font-medium">
                  Extend Deadline
                </button>
              )}
              {s.dispatchStatus !== 'OPEN' ? (
                <button type="button" onClick={() => transitionDispatch(s.id, 'OPEN')} className="px-3 py-1.5 rounded bg-emerald-700 text-white font-medium">
                  Enable Dispatch
                </button>
              ) : (
                <button type="button" onClick={() => transitionDispatch(s.id, 'PAUSED')} className="px-3 py-1.5 rounded border border-slate-300 font-medium">
                  Pause Dispatch
                </button>
              )}
              <button
                type="button"
                onClick={() => openFinalPaymentPreview(s)}
                className="px-3 py-1.5 rounded bg-[#C5A46B] text-[#17231C] font-semibold"
              >
                Request Final Payments
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Extend Deadline Modal showing old & new dates in IST */}
      <Modal
        open={Boolean(extendTarget)}
        onClose={() => setExtendTarget(null)}
        title={extendTarget ? `Extend Pre-Booking Deadline — ${extendTarget.name}` : 'Extend Deadline'}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!extendTarget || !extendDate) return;
            const iso = new Date(`${extendDate}T18:29:59Z`).toISOString(); // 23:59:59 IST
            setExtendTarget(null);
            await transitionBooking(extendTarget.id, 'EXTEND', iso);
          }}
          className="space-y-4 text-xs"
        >
          {extendTarget && (
            <div className="bg-[#F6F4EC] p-3 rounded-xl space-y-1">
              <p className="text-[#17231C]/65">Current Closing Date (IST)</p>
              <p className="font-bold text-sm">{formatIstDateTime(extendTarget.bookingClosesAt)}</p>
            </div>
          )}
          <div>
            <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
              New Closing Date (ends 11:59 PM IST)
            </label>
            <input
              type="date"
              required
              value={extendDate}
              onChange={(e) => setExtendDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
            />
            {extendDate && (
              <p className="mt-1.5 text-[11px] text-[#14452B] font-semibold">
                New closing in IST: {formatIstDateTime(`${extendDate}T18:29:59Z`)}
              </p>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setExtendTarget(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
              Cancel
            </button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">
              Confirm Extension
            </button>
          </div>
        </form>
      </Modal>

      {/* Launch Readiness Modal */}
      <Modal
        open={Boolean(readinessModal)}
        onClose={() => setReadinessModal(null)}
        title={readinessModal ? `Launch Readiness — ${readinessModal.season.name}` : 'Launch Readiness'}
      >
        {readinessModal && (
          <div className="space-y-3 text-xs">
            <div className={`p-3 rounded-xl border flex items-center gap-2 font-semibold ${readinessModal.report.ready ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
              {readinessModal.report.ready ? <CheckCircle2 className="w-4 h-4" /> : <AlertTriangle className="w-4 h-4" />}
              {readinessModal.report.ready ? 'Ready to open booking' : 'Action needed before opening booking'}
            </div>
            <ul className="space-y-2 bg-[#F6F4EC] p-3.5 rounded-xl">
              <li className="flex justify-between">
                <span>Seasonal prices configured</span>
                <strong>{readinessModal.report.pricedVarieties} / {readinessModal.report.activeVarieties} varieties</strong>
              </li>
              <li className="flex justify-between">
                <span>Lot-backed QC-passed stock</span>
                <strong>{(readinessModal.report.lotBackedStock ?? readinessModal.report.sellableStock).toLocaleString()} plants</strong>
              </li>
              {(readinessModal.report.pendingQcStock ?? 0) > 0 && (
                <li className="flex justify-between text-amber-800">
                  <span>Pending QC lots (awaiting inspection)</span>
                  <strong>{readinessModal.report.pendingQcStock?.toLocaleString()} plants</strong>
                </li>
              )}
              <li className="flex justify-between">
                <span>Sellable stock available</span>
                <strong>{readinessModal.report.sellableStock.toLocaleString()} plants</strong>
              </li>
              <li className="flex justify-between">
                <span>Active booking &amp; refund policy</span>
                <strong>{readinessModal.report.hasPolicy ? 'Configured' : 'Missing'}</strong>
              </li>
              <li className="flex justify-between">
                <span>Active receiving payment account</span>
                <strong>{readinessModal.report.hasPaymentAccount ? 'Configured' : 'Missing'}</strong>
              </li>
              <li className="flex justify-between">
                <span>Booking &amp; dispatch window dates</span>
                <strong>{readinessModal.report.datesValid === false ? 'Invalid' : 'Valid'}</strong>
              </li>
            </ul>
            {!readinessModal.report.ready && (readinessModal.report.lotBackedStock ?? readinessModal.report.sellableStock) <= 0 && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950 text-[11px] space-y-1">
                <p className="font-bold">Why is Lot-backed QC-passed stock 0?</p>
                {(readinessModal.report.pendingQcStock ?? 0) > 0 ? (
                  <p>
                    You already have <strong>{readinessModal.report.pendingQcStock?.toLocaleString()} plants</strong> in existing <code>PENDING_QC</code> lots awaiting inspection. Open{' '}
                    <Link to="/admin/inventory?tab=lots" className="underline font-bold text-[#14452B]">
                      Inventory → Nursery Lots
                    </Link>{' '}
                    and <strong>Inspect existing lots</strong> (<code>QC_PASSED</code>) after physical verification. Do not click <em>Receive lot</em> again for the same plants.
                  </p>
                ) : (
                  <p>
                    Only plants inside a <strong>QC_PASSED</strong> lot count as sellable. Open{' '}
                    <Link to="/admin/inventory?tab=lots" className="underline font-bold text-[#14452B]">
                      Inventory → Nursery Lots
                    </Link>{' '}
                    to receive a lot and record QC inspection.
                  </p>
                )}
              </div>
            )}
            <div className="flex justify-end">
              <button type="button" onClick={() => setReadinessModal(null)} className="px-4 py-2 rounded-xl bg-[#14452B] text-white font-semibold">
                Close
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Request Final Payments Preview Modal */}
      <Modal
        open={Boolean(paymentPreviewModal)}
        onClose={() => setPaymentPreviewModal(null)}
        title={paymentPreviewModal ? `Preview Final Payment Request — ${paymentPreviewModal.season.name}` : 'Preview Final Payment Request'}
      >
        {paymentPreviewModal && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-[#F6F4EC] p-3.5 rounded-xl">
              <div>
                <p className="text-[#17231C]/60">Eligible Recipients</p>
                <p className="text-lg font-bold text-[#14452B]">{paymentPreviewModal.preview.recipientCount}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Excluded (Proof Under Review)</p>
                <p className="text-lg font-bold text-amber-800">{paymentPreviewModal.preview.excludedCount}</p>
              </div>
              <div className="col-span-2">
                <p className="text-[#17231C]/60">Channels</p>
                <p className="font-semibold">{paymentPreviewModal.preview.channels.join(', ')}</p>
              </div>
              <div className="col-span-2">
                <p className="text-[#17231C]/60">Exclusion Rule</p>
                <p>{paymentPreviewModal.preview.exclusionReason}</p>
              </div>
            </div>
            <div className="border border-stone-200 rounded-xl p-3 space-y-1">
              <p className="font-bold text-[#14452B]">Message Copy Preview</p>
              <p className="text-[#17231C]/80">{paymentPreviewModal.preview.sampleCopy}</p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setPaymentPreviewModal(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
                Cancel
              </button>
              <button
                type="button"
                disabled={paymentPreviewModal.preview.recipientCount === 0}
                onClick={confirmFinalPaymentSend}
                className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold disabled:opacity-50"
              >
                Confirm &amp; Send ({paymentPreviewModal.preview.recipientCount})
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
