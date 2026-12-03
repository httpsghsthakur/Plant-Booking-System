import React, { useEffect, useState } from 'react';
import { Boxes, CheckCircle2, FileSpreadsheet, PackagePlus, ShieldAlert, Truck, Users } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';
import { Modal, StatusBadge } from '../../components/Modal';

interface InventoryBalanceRow {
  id: string;
  physicalQty: number;
  qualityApprovedQty: number;
  reservedQty: number;
  allocatedQty: number;
  dispatchedQty: number;
  safetyBufferQty: number;
  plantVariety: { name: string; varietyCode: string };
  season: { name: string };
  nurseryLocation: { name: string };
}

export function AdminInventoryPage() {
  const [balances, setBalances] = useState<InventoryBalanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [adjustTarget, setAdjustTarget] = useState<InventoryBalanceRow | null>(null);
  const [adjType, setAdjType] = useState<'ADD_PHYSICAL' | 'MORTALITY' | 'DAMAGE' | 'QUALITY_REJECT'>('ADD_PHYSICAL');
  const [qty, setQty] = useState('100');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => {
    setLoading(true);
    apiFetch<InventoryBalanceRow[]>('/admin/inventory')
      .then(setBalances)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const openAdjust = (b: InventoryBalanceRow, type: 'ADD_PHYSICAL' | 'MORTALITY' | 'DAMAGE' | 'QUALITY_REJECT') => {
    setAdjustTarget(b);
    setAdjType(type);
    setQty('100');
    setReason(type === 'ADD_PHYSICAL' ? 'New nursery stock count added' : '');
    setErr('');
  };

  const submitAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustTarget) return;
    const numQty = Number(qty);
    if (!Number.isInteger(numQty) || numQty <= 0) {
      setErr('Please enter a valid positive whole number.');
      return;
    }
    setSubmitting(true);
    setErr('');
    try {
      await apiFetch('/admin/inventory/adjustments', {
        method: 'POST',
        body: JSON.stringify({
          inventoryBalanceId: adjustTarget.id,
          adjustmentType: adjType,
          quantity: numQty,
          reason: reason.trim() || adjType,
        }),
      });
      setMsg(`Updated ${adjustTarget.plantVariety.name} (${adjType}: ${numQty.toLocaleString()} plants).`);
      setAdjustTarget(null);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Stock adjustment failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C]">Nursery Inventory Balances</h1>
          <p className="text-xs text-[#17231C]/65">
            Track physical stock, quality-approved plants, 24h reservations, and confirmed allocations.
          </p>
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Variety</th>
              <th className="p-3.5">Location / Season</th>
              <th className="p-3.5">Physical</th>
              <th className="p-3.5">Quality Approved</th>
              <th className="p-3.5">Reserved (24h)</th>
              <th className="p-3.5">Allocated</th>
              <th className="p-3.5">Available</th>
              <th className="p-3.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {loading ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-[#17231C]/60">Loading inventory...</td>
              </tr>
            ) : balances.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-8 text-center text-[#17231C]/60">No inventory balances configured yet.</td>
              </tr>
            ) : (
              balances.map((b) => {
                const avail = Math.max(0, b.qualityApprovedQty - b.safetyBufferQty - b.reservedQty - b.allocatedQty);
                return (
                  <tr key={b.id} className="hover:bg-[#F6F4EC]/50">
                    <td className="p-3.5">
                      <p className="font-bold text-[#17231C]">{b.plantVariety.name}</p>
                      <p className="text-[11px] text-[#17231C]/60">{b.plantVariety.varietyCode}</p>
                    </td>
                    <td className="p-3.5">
                      <p className="font-medium">{b.nurseryLocation.name}</p>
                      <p className="text-[11px] text-[#17231C]/60">{b.season.name}</p>
                    </td>
                    <td className="p-3.5 tabular-nums font-medium">{b.physicalQty.toLocaleString()}</td>
                    <td className="p-3.5 tabular-nums">{b.qualityApprovedQty.toLocaleString()}</td>
                    <td className="p-3.5 tabular-nums text-amber-800 font-semibold">{b.reservedQty.toLocaleString()}</td>
                    <td className="p-3.5 tabular-nums text-[#14452B] font-semibold">{b.allocatedQty.toLocaleString()}</td>
                    <td className="p-3.5 tabular-nums font-extrabold text-[#14452B]">{avail.toLocaleString()}</td>
                    <td className="p-3.5 text-right">
                      <div className="inline-flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => openAdjust(b, 'ADD_PHYSICAL')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#14452B] text-white font-semibold hover:bg-[#0F3822]"
                        >
                          <PackagePlus className="w-3.5 h-3.5" /> Add Stock
                        </button>
                        <button
                          type="button"
                          onClick={() => openAdjust(b, 'MORTALITY')}
                          className="px-2.5 py-1.5 rounded-lg border border-red-300 text-red-700 font-semibold hover:bg-red-50"
                        >
                          Loss / Adjust
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Inline Stock Adjustment Modal (No window.prompt!) */}
      <Modal
        open={Boolean(adjustTarget)}
        onClose={() => setAdjustTarget(null)}
        title={adjustTarget ? `Adjust Stock — ${adjustTarget.plantVariety.name}` : 'Adjust Stock'}
        subtitle={adjustTarget ? `${adjustTarget.nurseryLocation.name} • ${adjustTarget.season.name}` : undefined}
      >
        {adjustTarget && (
          <form onSubmit={submitAdjust} className="space-y-4 text-xs">
            {err && <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800">{err}</div>}

            <div className="grid grid-cols-2 gap-3 bg-[#F6F4EC] p-3.5 rounded-xl">
              <div>
                <p className="text-[#17231C]/60">Current Physical</p>
                <p className="font-bold text-sm tabular-nums">{adjustTarget.physicalQty.toLocaleString()}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Current Quality Approved</p>
                <p className="font-bold text-sm tabular-nums">{adjustTarget.qualityApprovedQty.toLocaleString()}</p>
              </div>
            </div>

            <div>
              <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
                Adjustment Type
              </label>
              <select
                value={adjType}
                onChange={(e) => setAdjType(e.target.value as typeof adjType)}
                className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-medium"
              >
                <option value="ADD_PHYSICAL">+ Add Physical Stock</option>
                <option value="MORTALITY">− Mortality Loss</option>
                <option value="DAMAGE">− Damaged Plants</option>
                <option value="QUALITY_REJECT">− Quality Rejection</option>
              </select>
            </div>

            <div>
              <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
                Quantity (Plants)
              </label>
              <input
                type="number"
                min={1}
                required
                value={qty}
                onChange={(e) => setQty(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-bold tabular-nums"
              />
              <div className="flex gap-1.5 mt-2">
                {[50, 100, 500, 1000].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setQty(String(preset))}
                    className="px-2.5 py-1 rounded-md bg-stone-100 hover:bg-stone-200 font-semibold"
                  >
                    +{preset}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
                Reason / Audit Note
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Received grafted batch from Kishtwar block B"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
              <button
                type="button"
                onClick={() => setAdjustTarget(null)}
                className="px-4 py-2 rounded-xl border border-stone-300 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold hover:bg-[#0F3822] disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save Adjustment'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}

export function AdminDispatchPage() {
  const [bookings, setBookings] = useState<
    Array<{
      id: string;
      publicReference: string;
      bookingStatus: string;
      paymentStatus: string;
      fulfilmentStatus: string;
      totalPaise: string;
      customer: { fullName: string };
    }>
  >([]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => {
    apiFetch<{ items: typeof bookings }>('/admin/bookings?status=CONFIRMED').then((r) => setBookings(r.items));
  };
  useEffect(() => {
    load();
  }, []);

  const markReady = async (id: string) => {
    setErr('');
    setMsg('');
    try {
      await apiFetch(`/admin/dispatch/${id}/ready`, { method: 'POST' });
      setMsg('Plants marked READY for dispatch.');
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
          <Truck className="w-6 h-6 text-[#14452B]" /> Dispatch &amp; Fulfilment Gate
        </h1>
        <p className="text-xs text-[#17231C]/70 mt-0.5">
          Enforces: Booking CONFIRMED + 100% Payment Verified + Plants READY + Physical Stock + Season Dispatch Open.
        </p>
      </div>
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold">{err}</div>}

      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Booking</th>
              <th className="p-3.5">Customer</th>
              <th className="p-3.5">Payment Status</th>
              <th className="p-3.5">Fulfilment</th>
              <th className="p-3.5">Total</th>
              <th className="p-3.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {bookings.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-[#17231C]/60">No confirmed bookings awaiting dispatch.</td></tr>
            ) : (
              bookings.map((b) => (
                <tr key={b.id} className="hover:bg-[#F6F4EC]/50">
                  <td className="p-3.5 font-bold text-[#14452B]">{b.publicReference}</td>
                  <td className="p-3.5 font-medium">{b.customer.fullName}</td>
                  <td className="p-3.5"><StatusBadge status={b.paymentStatus} /></td>
                  <td className="p-3.5"><StatusBadge status={b.fulfilmentStatus} /></td>
                  <td className="p-3.5 font-semibold tabular-nums">{formatInrFromPaise(b.totalPaise)}</td>
                  <td className="p-3.5 text-right">
                    {b.fulfilmentStatus === 'NOT_STARTED' && (
                      <button
                        type="button"
                        onClick={() => markReady(b.id)}
                        className="px-3.5 py-1.5 rounded-lg bg-[#14452B] text-white font-semibold hover:bg-[#0F3822]"
                      >
                        Mark Plants Ready
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface RefundRow {
  id: string;
  publicReference: string;
  status: string;
  requestedAmountPaise: string;
  reason: string;
  booking: { publicReference: string; customer: { fullName: string } };
}

export function AdminRefundsPage() {
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [decisionTarget, setDecisionTarget] = useState<{ row: RefundRow; decision: 'APPROVE' | 'REJECT' } | null>(null);
  const [decisionReason, setDecisionReason] = useState('');

  const load = () => apiFetch<RefundRow[]>('/admin/refunds').then(setRefunds);
  useEffect(() => {
    load();
  }, []);

  const submitDecision = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!decisionTarget) return;
    await apiFetch(`/admin/refunds/${decisionTarget.row.id}/decide`, {
      method: 'POST',
      body: JSON.stringify({
        decision: decisionTarget.decision,
        decisionReason: decisionReason.trim(),
      }),
    });
    setDecisionTarget(null);
    setDecisionReason('');
    load();
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-[#17231C]">Cancellations &amp; Refunds</h1>
      <div className="space-y-3">
        {refunds.length === 0 ? (
          <div className="bg-white rounded-2xl border border-stone-200 p-8 text-center text-sm text-[#17231C]/65">
            No cancellation or refund requests.
          </div>
        ) : (
          refunds.map((r) => (
            <div key={r.id} className="bg-white rounded-2xl border border-stone-200 p-5 flex flex-wrap justify-between items-center gap-4 text-sm shadow-xs">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-[#14452B]">{r.publicReference}</span>
                  <StatusBadge status={r.status} />
                </div>
                <p className="text-xs text-[#17231C]/75">
                  Booking: <strong>{r.booking.publicReference}</strong> • Customer: {r.booking.customer.fullName}
                </p>
                <p className="text-xs text-[#17231C]/75">Reason: {r.reason}</p>
                <p className="text-xs font-bold tabular-nums">
                  Requested: {formatInrFromPaise(r.requestedAmountPaise)}
                </p>
              </div>
              {r.status === 'REQUESTED' && (
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDecisionTarget({ row: r, decision: 'APPROVE' });
                      setDecisionReason('Approved per published cancellation policy');
                    }}
                    className="px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold"
                  >
                    Approve
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDecisionTarget({ row: r, decision: 'REJECT' });
                      setDecisionReason('');
                    }}
                    className="px-4 py-2 rounded-xl border border-red-300 text-red-700 text-xs font-bold"
                  >
                    Reject
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>

      <Modal
        open={Boolean(decisionTarget)}
        onClose={() => setDecisionTarget(null)}
        title={decisionTarget ? `${decisionTarget.decision === 'APPROVE' ? 'Approve' : 'Reject'} ${decisionTarget.row.publicReference}` : 'Decision'}
      >
        <form onSubmit={submitDecision} className="space-y-4 text-xs">
          <div>
            <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
              Documented Decision Reason
            </label>
            <textarea
              required
              rows={3}
              value={decisionReason}
              onChange={(e) => setDecisionReason(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setDecisionTarget(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
              Cancel
            </button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">
              Confirm Decision
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function AdminCustomersPage() {
  const [customers, setCustomers] = useState<
    Array<{ id: string; publicReference: string; fullName: string; mobile: string; category: string; _count: { bookings: number } }>
  >([]);
  useEffect(() => {
    apiFetch<typeof customers>('/admin/customers').then(setCustomers);
  }, []);
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
        <Users className="w-6 h-6 text-[#14452B]" /> Customer CRM
      </h1>
      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Customer ID</th>
              <th className="p-3.5">Name</th>
              <th className="p-3.5">Mobile</th>
              <th className="p-3.5">Category</th>
              <th className="p-3.5">Bookings</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {customers.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-[#17231C]/60">No customers found.</td></tr>
            ) : (
              customers.map((c) => (
                <tr key={c.id} className="hover:bg-[#F6F4EC]/50">
                  <td className="p-3.5 font-bold text-[#14452B]">{c.publicReference}</td>
                  <td className="p-3.5 font-medium">{c.fullName}</td>
                  <td className="p-3.5">{c.mobile}</td>
                  <td className="p-3.5"><StatusBadge status={c.category} /></td>
                  <td className="p-3.5 tabular-nums font-bold">{c._count.bookings}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminImportsPage() {
  const [file, setFile] = useState<File | null>(null);
  const [job, setJob] = useState<{
    id: string;
    totalRows: number;
    validRows: number;
    errorRows: number;
    errors: Array<{ rowNumber: number; field: string; message: string }>;
  } | null>(null);
  const [msg, setMsg] = useState('');

  const handleStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    const base64Data = await new Promise<string>((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result ?? '').split(',')[1] ?? '');
      r.readAsDataURL(file);
    });
    const res = await apiFetch<NonNullable<typeof job>>('/admin/imports/stage', {
      method: 'POST',
      body: JSON.stringify({ importType: 'HISTORICAL_BOOKINGS', filename: file.name, base64Data }),
    });
    setJob(res);
  };

  const handleConfirm = async () => {
    if (!job) return;
    const res = await apiFetch<{ processedRows: number }>(`/admin/imports/${job.id}/confirm`, { method: 'POST' });
    setMsg(`Imported ${res.processedRows} historical records without altering current-season inventory.`);
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
        <FileSpreadsheet className="w-6 h-6 text-[#14452B]" /> Bulk CSV / Excel Import Wizard
      </h1>
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{msg}</div>}
      <form onSubmit={handleStage} className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4 shadow-xs">
        <p className="text-xs text-[#17231C]/75">
          Upload CSV or XLSX. Dry-run validation runs before any database records are created.
        </p>
        <input type="file" accept=".csv,.xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
        <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold">
          Upload &amp; Dry-Run Validate
        </button>
      </form>
      {job && (
        <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-3 text-sm">
          <p className="font-bold">
            Validation Preview: {job.validRows} valid / {job.errorRows} errors (Total: {job.totalRows})
          </p>
          {job.validRows > 0 && (
            <button
              type="button"
              onClick={handleConfirm}
              className="px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold"
            >
              Confirm Historical Import
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<
    Array<{ id: string; action: string; entityType: string; actorRole: string; reason: string | null; createdAt: string }>
  >([]);
  useEffect(() => {
    apiFetch<typeof logs>('/admin/audit-logs').then(setLogs);
  }, []);
  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
        <ShieldAlert className="w-6 h-6 text-[#14452B]" /> Immutable Audit Logs
      </h1>
      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Time</th>
              <th className="p-3.5">Action</th>
              <th className="p-3.5">Entity</th>
              <th className="p-3.5">Actor Role</th>
              <th className="p-3.5">Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {logs.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-[#17231C]/60">No audit events recorded yet.</td></tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id} className="hover:bg-[#F6F4EC]/50">
                  <td className="p-3.5">{new Date(l.createdAt).toLocaleString('en-IN')}</td>
                  <td className="p-3.5 font-bold">{l.action}</td>
                  <td className="p-3.5">{l.entityType}</td>
                  <td className="p-3.5">{l.actorRole}</td>
                  <td className="p-3.5">{l.reason ?? '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminSettingsPage() {
  const [form, setForm] = useState({ legalName: 'Kishtwar Gold Nuts LLP', brandName: 'Kishtwar Gold Nuts', email: '', phone: '', address: '', gstin: '' });
  const [payForm, setPayForm] = useState({ label: 'Primary Official Nursery Account', upiId: '', bankName: '', accountName: 'Kishtwar Gold Nuts LLP', accountNumber: '', ifscCode: '' });
  const [saved, setSaved] = useState('');

  const saveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/admin/settings/company', { method: 'PUT', body: JSON.stringify(form) });
    setSaved('Company profile saved.');
  };

  const savePaymentAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/admin/settings/payment-account', { method: 'PUT', body: JSON.stringify(payForm) });
    setSaved('Official UPI & Bank Account details updated.');
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <h1 className="text-2xl font-bold text-[#17231C]">Company, UPI &amp; Bank Account Settings</h1>
      {saved && <p className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold text-xs">{saved}</p>}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <form onSubmit={saveCompany} className="bg-white rounded-2xl border border-stone-200 p-6 space-y-3.5 text-sm shadow-xs">
          <h2 className="font-bold text-[#14452B]">Company Details</h2>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Legal Entity Name</label>
            <input required value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Brand Name</label>
            <input required value={form.brandName} onChange={(e) => setForm({ ...form, brandName: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Official Email</label>
            <input required type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Official Phone</label>
            <input required value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Nursery Address</label>
            <input required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">GSTIN (Optional)</label>
            <input value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#14452B] text-white font-bold text-xs hover:bg-[#0F3822]">
            Save Company Profile
          </button>
        </form>

        <form onSubmit={savePaymentAccount} className="bg-white rounded-2xl border border-stone-200 p-6 space-y-3.5 text-sm shadow-xs">
          <h2 className="font-bold text-[#14452B]">Official UPI &amp; Bank Account</h2>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Account Label</label>
            <input required value={payForm.label} onChange={(e) => setPayForm({ ...payForm, label: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Official UPI ID</label>
            <input placeholder="e.g. kgnuts@sbi" value={payForm.upiId} onChange={(e) => setPayForm({ ...payForm, upiId: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Bank Name</label>
            <input value={payForm.bankName} onChange={(e) => setPayForm({ ...payForm, bankName: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Account Holder Name</label>
            <input value={payForm.accountName} onChange={(e) => setPayForm({ ...payForm, accountName: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Account Number</label>
            <input value={payForm.accountNumber} onChange={(e) => setPayForm({ ...payForm, accountNumber: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block text-xs font-bold text-[#17231C]/70 mb-1">IFSC Code</label>
            <input value={payForm.ifscCode} onChange={(e) => setPayForm({ ...payForm, ifscCode: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#14452B] text-white font-bold text-xs hover:bg-[#0F3822]">
            Save Payment Account
          </button>
        </form>
      </div>
    </div>
  );
}
