import React, { useEffect, useState } from 'react';
import { apiFetch } from '../../lib/api';
import { Modal, StatusBadge } from '../../components/Modal';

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

export function AdminSeasonsPage() {
  const [seasons, setSeasons] = useState<SeasonRow[]>([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [extendTarget, setExtendTarget] = useState<SeasonRow | null>(null);
  const [extendDate, setExtendDate] = useState('');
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

  const load = () => apiFetch<SeasonRow[]>('/admin/seasons').then(setSeasons);
  useEffect(() => {
    load();
  }, []);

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

  const transitionBooking = async (id: string, action: 'OPEN' | 'PAUSE' | 'CLOSE' | 'REOPEN' | 'EXTEND', closeIso?: string) => {
    setErr('');
    setMsg('');
    if (action === 'EXTEND' && !closeIso) {
      const target = seasons.find((s) => s.id === id) ?? null;
      setExtendTarget(target);
      setExtendDate(target ? target.bookingClosesAt.slice(0, 10) : '');
      return;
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

  const requestFinalPayment = async (id: string) => {
    setErr('');
    setMsg('');
    try {
      const res = await apiFetch<{ bookingsNotified: number }>(`/admin/seasons/${id}/request-final-payment`, {
        method: 'POST',
        body: JSON.stringify({ channels: ['IN_APP', 'EMAIL'] }),
      });
      setMsg(`Final payment reminders queued for ${res.bookingsNotified} confirmed bookings.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to send reminders');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#214B35]">Season Control Centre</h1>
          <p className="text-xs text-[#17231C]/70">
            Configure seasonal pre-booking windows, final payment deadlines, and dispatch operations.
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

      {msg && <div className="p-3 rounded-lg bg-emerald-50 text-emerald-800 text-sm">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-50 text-red-800 text-sm">{err}</div>}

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
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="font-bold text-base text-[#214B35]">{s.name}</span>{' '}
                <span className="text-[#17231C]/65">({s.code} • FY {s.financialYear})</span>
              </div>
              <div className="flex gap-2">
                <span className="px-2.5 py-1 rounded bg-[#F7F5EE] font-semibold">Booking: {s.status}</span>
                <span className="px-2.5 py-1 rounded bg-emerald-50 text-emerald-800 font-semibold">
                  Dispatch: {s.dispatchStatus}
                </span>
                <span className="px-2.5 py-1 rounded bg-slate-100 font-semibold">
                  {s._count.bookings} bookings
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-[#F7F5EE] p-3 rounded-lg">
              <div>
                <p className="text-[#17231C]/60">Pre-Booking Window</p>
                <p className="font-medium">
                  {new Date(s.bookingOpensAt).toLocaleDateString('en-IN')} →{' '}
                  {new Date(s.bookingClosesAt).toLocaleDateString('en-IN')}
                </p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Final Payment Schedule</p>
                <p className="font-medium">
                  {s.finalPaymentOpensAt ? new Date(s.finalPaymentOpensAt).toLocaleDateString('en-IN') : 'Open anytime'} →{' '}
                  {s.finalPaymentDeadline ? new Date(s.finalPaymentDeadline).toLocaleDateString('en-IN') : 'Before dispatch'}
                </p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Seasonal Dispatch Window</p>
                <p className="font-medium">
                  {new Date(s.expectedDispatchStart).toLocaleDateString('en-IN')} →{' '}
                  {new Date(s.expectedDispatchEnd).toLocaleDateString('en-IN')}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" onClick={() => transitionBooking(s.id, 'OPEN')} className="px-3 py-1.5 rounded bg-[#214B35] text-white font-medium">Open Booking</button>
              <button type="button" onClick={() => transitionBooking(s.id, 'PAUSE')} className="px-3 py-1.5 rounded border border-amber-400 text-amber-800 font-medium">Pause</button>
              <button type="button" onClick={() => transitionBooking(s.id, 'CLOSE')} className="px-3 py-1.5 rounded border border-red-300 text-red-700 font-medium">Close Booking</button>
              <button type="button" onClick={() => transitionBooking(s.id, 'EXTEND')} className="px-3 py-1.5 rounded border border-[#214B35]/30 font-medium">Extend Deadline</button>
              <button type="button" onClick={() => transitionDispatch(s.id, 'OPEN')} className="px-3 py-1.5 rounded bg-emerald-700 text-white font-medium">Enable Dispatch</button>
              <button type="button" onClick={() => transitionDispatch(s.id, 'PAUSED')} className="px-3 py-1.5 rounded border border-slate-300 font-medium">Pause Dispatch</button>
              <button type="button" onClick={() => requestFinalPayment(s.id)} className="px-3 py-1.5 rounded bg-[#C5A46B] text-[#17231C] font-semibold">Request Final Payments (Bulk)</button>
            </div>
          </div>
        ))}
      </div>

      <Modal
        open={Boolean(extendTarget)}
        onClose={() => setExtendTarget(null)}
        title={extendTarget ? `Extend Pre-Booking Deadline — ${extendTarget.name}` : 'Extend Deadline'}
      >
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!extendTarget || !extendDate) return;
            const iso = new Date(`${extendDate}T23:59:59Z`).toISOString();
            setExtendTarget(null);
            await transitionBooking(extendTarget.id, 'EXTEND', iso);
          }}
          className="space-y-4 text-xs"
        >
          <div>
            <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
              New Closing Date
            </label>
            <input
              type="date"
              required
              value={extendDate}
              onChange={(e) => setExtendDate(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setExtendTarget(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
              Cancel
            </button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">
              Extend Deadline
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
