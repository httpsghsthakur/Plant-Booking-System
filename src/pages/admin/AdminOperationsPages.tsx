import React, { useEffect, useState } from 'react';
import { Boxes, CheckCircle2, FileSpreadsheet, PackagePlus, Pencil, ShieldAlert, Truck, Users } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';
import { Modal, StatusBadge } from '../../components/Modal';

interface InventoryBalanceRow {
  id: string;
  projectedQty?: number;
  physicalQty: number;
  qualityApprovedQty: number;
  damagedQty: number;
  rejectedQty: number;
  mortalityQty: number;
  reservedQty: number;
  allocatedQty: number;
  dispatchedQty: number;
  safetyBufferQty: number;
  bookableFutureQty: number;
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
  const [editTarget, setEditTarget] = useState<InventoryBalanceRow | null>(null);
  const [editForm, setEditForm] = useState({
    physicalQty: '0',
    qualityApprovedQty: '0',
    safetyBufferQty: '0',
    bookableFutureQty: '0',
    damagedQty: '0',
    mortalityQty: '0',
    rejectedQty: '0',
    reason: '',
  });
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

  const openEdit = (b: InventoryBalanceRow) => {
    setEditTarget(b);
    setEditForm({
      physicalQty: String(b.physicalQty ?? 0),
      qualityApprovedQty: String(b.qualityApprovedQty ?? 0),
      safetyBufferQty: String(b.safetyBufferQty ?? 0),
      bookableFutureQty: String(b.bookableFutureQty ?? 0),
      damagedQty: String(b.damagedQty ?? 0),
      mortalityQty: String(b.mortalityQty ?? 0),
      rejectedQty: String(b.rejectedQty ?? 0),
      reason: 'Manual inventory balance update',
    });
    setErr('');
  };

  const submitEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    const nums = {
      physicalQty: Number(editForm.physicalQty),
      qualityApprovedQty: Number(editForm.qualityApprovedQty),
      safetyBufferQty: Number(editForm.safetyBufferQty),
      bookableFutureQty: Number(editForm.bookableFutureQty),
      damagedQty: Number(editForm.damagedQty),
      mortalityQty: Number(editForm.mortalityQty),
      rejectedQty: Number(editForm.rejectedQty),
    };
    if (Object.values(nums).some((v) => !Number.isInteger(v) || v < 0)) {
      setErr('All inventory quantities must be non-negative whole numbers.');
      return;
    }
    const committed = editTarget.reservedQty + editTarget.allocatedQty;
    if (nums.qualityApprovedQty + nums.bookableFutureQty < committed) {
      setErr(
        `Quality Approved + Bookable Future (${nums.qualityApprovedQty + nums.bookableFutureQty}) cannot be below Reserved + Allocated (${committed}).`,
      );
      return;
    }
    setSubmitting(true);
    setErr('');
    try {
      await apiFetch(`/admin/inventory/${editTarget.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          ...nums,
          reason: editForm.reason.trim() || 'Direct inventory balance edit',
        }),
      });
      setMsg(`Saved updated inventory for ${editTarget.plantVariety.name}.`);
      setEditTarget(null);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Inventory update failed');
    } finally {
      setSubmitting(false);
    }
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

      <div className="p-3.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-xs text-[#17231C]/80 flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>Sellable Formula:</strong>{' '}
          <code>Sellable Now = Quality Approved + Bookable Future − Safety Buffer − Reserved (24h) − Allocated</code>
        </span>
        <span className="text-[11px] text-[#17231C]/60">Physical stock is decremented only when dispatch/pickup is recorded.</span>
      </div>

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
                const avail = Math.max(
                  0,
                  b.qualityApprovedQty + (b.bookableFutureQty ?? 0) - b.safetyBufferQty - b.reservedQty - b.allocatedQty,
                );
                const lossTotal = (b.damagedQty ?? 0) + (b.mortalityQty ?? 0) + (b.rejectedQty ?? 0);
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
                    <td className="p-3.5 tabular-nums font-medium">
                      <p>{b.physicalQty.toLocaleString()}</p>
                      {lossTotal > 0 && (
                        <p className="text-[10px] text-red-700">Loss/Dmg: {lossTotal.toLocaleString()}</p>
                      )}
                    </td>
                    <td className="p-3.5 tabular-nums">
                      <p>{b.qualityApprovedQty.toLocaleString()}</p>
                      {b.safetyBufferQty > 0 && (
                        <p className="text-[10px] text-[#17231C]/55">Buffer: {b.safetyBufferQty.toLocaleString()}</p>
                      )}
                    </td>
                    <td className="p-3.5 tabular-nums text-amber-800 font-semibold">{b.reservedQty.toLocaleString()}</td>
                    <td className="p-3.5 tabular-nums text-[#14452B] font-semibold">{b.allocatedQty.toLocaleString()}</td>
                    <td className="p-3.5 tabular-nums font-extrabold text-[#14452B]">{avail.toLocaleString()}</td>
                    <td className="p-3.5 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEdit(b)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#14452B]/30 text-[#14452B] font-semibold hover:bg-[#E7F2EA]"
                        >
                          <Pencil className="w-3.5 h-3.5" /> Edit
                        </button>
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

      {/* Direct Edit Inventory Balance Modal */}
      <Modal
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={editTarget ? `Edit Inventory — ${editTarget.plantVariety.name}` : 'Edit Inventory'}
        subtitle={editTarget ? `${editTarget.nurseryLocation.name} • ${editTarget.season.name}` : undefined}
      >
        {editTarget && (
          <form onSubmit={submitEdit} className="space-y-4 text-xs">
            {err && <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800">{err}</div>}

            <div className="grid grid-cols-3 gap-2 bg-[#F6F4EC] p-3 rounded-xl text-center">
              <div>
                <p className="text-[#17231C]/60">Reserved (24h)</p>
                <p className="font-bold text-sm tabular-nums text-amber-800">{editTarget.reservedQty.toLocaleString()}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Allocated</p>
                <p className="font-bold text-sm tabular-nums text-[#14452B]">{editTarget.allocatedQty.toLocaleString()}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">New Available</p>
                <p className="font-extrabold text-sm tabular-nums text-[#14452B]">
                  {Math.max(
                    0,
                    Number(editForm.qualityApprovedQty || 0) +
                      Number(editForm.bookableFutureQty || 0) -
                      Number(editForm.safetyBufferQty || 0) -
                      editTarget.reservedQty -
                      editTarget.allocatedQty,
                  ).toLocaleString()}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                  Physical Stock
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editForm.physicalQty}
                  onChange={(e) => setEditForm((f) => ({ ...f, physicalQty: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                  Quality Approved
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editForm.qualityApprovedQty}
                  onChange={(e) => setEditForm((f) => ({ ...f, qualityApprovedQty: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                  Safety Buffer
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editForm.safetyBufferQty}
                  onChange={(e) => setEditForm((f) => ({ ...f, safetyBufferQty: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                  Bookable Future
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editForm.bookableFutureQty}
                  onChange={(e) => setEditForm((f) => ({ ...f, bookableFutureQty: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                  Damaged Plants
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editForm.damagedQty}
                  onChange={(e) => setEditForm((f) => ({ ...f, damagedQty: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                  Mortality Loss
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editForm.mortalityQty}
                  onChange={(e) => setEditForm((f) => ({ ...f, mortalityQty: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-bold tabular-nums"
                />
              </div>
              <div className="col-span-2">
                <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                  Quality Rejected
                </label>
                <input
                  type="number"
                  min={0}
                  required
                  value={editForm.rejectedQty}
                  onChange={(e) => setEditForm((f) => ({ ...f, rejectedQty: e.target.value }))}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-bold tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                Reason / Audit Note
              </label>
              <input
                type="text"
                required
                value={editForm.reason}
                onChange={(e) => setEditForm((f) => ({ ...f, reason: e.target.value }))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="px-4 py-2 rounded-xl border border-stone-300 font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold hover:bg-[#0F3822] disabled:opacity-60"
              >
                {submitting ? 'Saving...' : 'Save Inventory'}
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
      deliveryPreference?: string;
      operationalHoldReason?: string | null;
      totalPaise: string;
      customer: { fullName: string };
    }>
  >([]);
  const [seasonDispatchStatus, setSeasonDispatchStatus] = useState<string>('PAUSED');
  const [tab, setTab] = useState<'ALL' | 'READY_TO_LOAD' | 'BLOCKED' | 'NEEDS_READY' | 'COMPLETED'>('ALL');
  const [dispatchTarget, setDispatchTarget] = useState<(typeof bookings)[0] | null>(null);
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [trackingRef, setTrackingRef] = useState('');
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => {
    setLoading(true);
    Promise.all([
      apiFetch<{ items: typeof bookings }>('/admin/bookings').then((r) => setBookings(r.items)),
      apiFetch<Array<{ dispatchStatus: string }>>('/admin/seasons')
        .then((s) => setSeasonDispatchStatus(s[0]?.dispatchStatus ?? 'PAUSED'))
        .catch(() => {}),
    ]).finally(() => setLoading(false));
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

  const getBlocker = (b: (typeof bookings)[0]): string | null => {
    if (b.bookingStatus !== 'CONFIRMED') return `Booking ${b.bookingStatus} (not confirmed)`;
    if (b.operationalHoldReason) return `Hold: ${b.operationalHoldReason}`;
    if (b.paymentStatus !== 'FULLY_PAID' && b.paymentStatus !== 'PAID_IN_FULL') {
      return `Payment not verified in full (${b.paymentStatus})`;
    }
    if (b.fulfilmentStatus !== 'READY' && b.fulfilmentStatus !== 'PARTIALLY_DISPATCHED') {
      return `Plants not marked READY (${b.fulfilmentStatus})`;
    }
    if (seasonDispatchStatus !== 'OPEN') {
      return `Season dispatch is ${seasonDispatchStatus}`;
    }
    return null;
  };

  const filtered = bookings.filter((b) => {
    const isDone =
      b.fulfilmentStatus === 'DISPATCHED' ||
      b.fulfilmentStatus === 'COLLECTED' ||
      b.fulfilmentStatus === 'DELIVERED' ||
      b.fulfilmentStatus === 'COMPLETED';
    const blocker = getBlocker(b);
    if (tab === 'COMPLETED') return isDone;
    if (tab === 'READY_TO_LOAD') return !isDone && blocker === null;
    if (tab === 'BLOCKED') return !isDone && blocker !== null;
    if (tab === 'NEEDS_READY') return !isDone && b.bookingStatus === 'CONFIRMED' && b.fulfilmentStatus === 'NOT_STARTED';
    return true;
  });

  const submitDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchTarget) return;
    setErr('');
    setMsg('');
    try {
      const inv = await apiFetch<Array<{ nurseryLocation?: { id?: string } }>>('/admin/inventory').catch(() => []);
      const locId = inv[0]?.nurseryLocation?.id ?? '00000000-0000-0000-0000-000000000001';
      await apiFetch('/admin/dispatch', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: dispatchTarget.id,
          nurseryLocationId: locId,
          deliveryMethod: dispatchTarget.deliveryPreference === 'SELF_PICKUP' ? 'SELF_PICKUP' : 'TRANSPORTER_DELIVERY',
          vehicleNumber: vehicleNumber.trim() || null,
          trackingReference: trackingRef.trim() || null,
        }),
      });
      setMsg(
        dispatchTarget.deliveryPreference === 'SELF_PICKUP'
          ? `Recorded self-pickup (COLLECTED) for ${dispatchTarget.publicReference}.`
          : `Dispatched ${dispatchTarget.publicReference} and decremented physical stock.`,
      );
      setDispatchTarget(null);
      setVehicleNumber('');
      setTrackingRef('');
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Dispatch failed');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
            <Truck className="w-6 h-6 text-[#14452B]" /> Dispatch &amp; Fulfilment Gate
          </h1>
          <p className="text-xs text-[#17231C]/70 mt-0.5">
            Enforces: Booking CONFIRMED + 100% Payment Verified + Plants READY + Physical Stock + Season Dispatch Open ({seasonDispatchStatus}).
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {(
          [
            ['ALL', 'All Active'],
            ['READY_TO_LOAD', 'Ready to Load'],
            ['BLOCKED', 'Blocked'],
            ['NEEDS_READY', 'Needs Readiness'],
            ['COMPLETED', 'Dispatched / Collected'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3 py-1.5 rounded-lg font-semibold border ${
              tab === key ? 'bg-[#14452B] text-white border-[#14452B]' : 'bg-white text-[#17231C] border-stone-200'
            }`}
          >
            {label}
          </button>
        ))}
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
              <th className="p-3.5">Dispatch Gate / Blocker</th>
              <th className="p-3.5 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {loading ? (
              <tr><td colSpan={6} className="p-6 text-center text-[#17231C]/60">Loading dispatch queue...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-[#17231C]/60">No bookings match this dispatch filter.</td></tr>
            ) : (
              filtered.map((b) => {
                const blocker = getBlocker(b);
                const isDone =
                  b.fulfilmentStatus === 'DISPATCHED' ||
                  b.fulfilmentStatus === 'COLLECTED' ||
                  b.fulfilmentStatus === 'DELIVERED' ||
                  b.fulfilmentStatus === 'COMPLETED';
                return (
                  <tr key={b.id} className="hover:bg-[#F6F4EC]/50">
                    <td className="p-3.5">
                      <p className="font-bold text-[#14452B]">{b.publicReference}</p>
                      <p className="text-[11px] text-[#17231C]/60 tabular-nums">{formatInrFromPaise(b.totalPaise)}</p>
                    </td>
                    <td className="p-3.5 font-medium">{b.customer.fullName}</td>
                    <td className="p-3.5"><StatusBadge status={b.paymentStatus} /></td>
                    <td className="p-3.5"><StatusBadge status={b.fulfilmentStatus} /></td>
                    <td className="p-3.5">
                      {isDone ? (
                        <span className="text-emerald-800 font-semibold">Completed ({b.fulfilmentStatus})</span>
                      ) : blocker ? (
                        <span className="px-2 py-1 rounded bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                          Blocked: {blocker}
                        </span>
                      ) : (
                        <span className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold">
                          Eligible for {b.deliveryPreference === 'SELF_PICKUP' ? 'Self-Pickup' : 'Dispatch'}
                        </span>
                      )}
                    </td>
                    <td className="p-3.5 text-right">
                      <div className="inline-flex gap-1.5">
                        {b.bookingStatus === 'CONFIRMED' && b.fulfilmentStatus === 'NOT_STARTED' && (
                          <button
                            type="button"
                            onClick={() => markReady(b.id)}
                            className="px-3 py-1.5 rounded-lg border border-[#14452B] text-[#14452B] font-semibold hover:bg-[#E7F2EA]"
                          >
                            Mark Ready
                          </button>
                        )}
                        {!isDone && blocker === null && (
                          <button
                            type="button"
                            onClick={() => setDispatchTarget(b)}
                            className="px-3 py-1.5 rounded-lg bg-[#14452B] text-white font-semibold hover:bg-[#0F3822]"
                          >
                            {b.deliveryPreference === 'SELF_PICKUP' ? 'Record Pickup' : 'Schedule Dispatch'}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      <Modal
        open={Boolean(dispatchTarget)}
        onClose={() => setDispatchTarget(null)}
        title={dispatchTarget ? `${dispatchTarget.deliveryPreference === 'SELF_PICKUP' ? 'Record Self-Pickup' : 'Schedule Dispatch'} — ${dispatchTarget.publicReference}` : 'Dispatch'}
      >
        {dispatchTarget && (
          <form onSubmit={submitDispatch} className="space-y-4 text-xs">
            <p className="text-[#17231C]/75">
              This will verify physical stock, decrement inventory, and mark the booking{' '}
              <strong>{dispatchTarget.deliveryPreference === 'SELF_PICKUP' ? 'COLLECTED' : 'DISPATCHED'}</strong>.
            </p>
            {dispatchTarget.deliveryPreference !== 'SELF_PICKUP' && (
              <>
                <div>
                  <label className="block font-semibold mb-1">Vehicle Number (Optional)</label>
                  <input
                    type="text"
                    value={vehicleNumber}
                    onChange={(e) => setVehicleNumber(e.target.value)}
                    placeholder="e.g. JK01AB1234"
                    className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Tracking / Challan Reference (Optional)</label>
                  <input
                    type="text"
                    value={trackingRef}
                    onChange={(e) => setTrackingRef(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200"
                  />
                </div>
              </>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
              <button type="button" onClick={() => setDispatchTarget(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
                Cancel
              </button>
              <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">
                Confirm {dispatchTarget.deliveryPreference === 'SELF_PICKUP' ? 'Pickup' : 'Dispatch'}
              </button>
            </div>
          </form>
        )}
      </Modal>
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
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ fullName: '', mobile: '', email: '', category: 'INDIVIDUAL_FARMER' });
  const [err, setErr] = useState('');

  const load = () => {
    setLoading(true);
    apiFetch<typeof customers>('/admin/customers')
      .then(setCustomers)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const filtered = customers.filter((c) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      c.fullName.toLowerCase().includes(q) ||
      c.mobile.toLowerCase().includes(q) ||
      c.publicReference.toLowerCase().includes(q)
    );
  });

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try {
      await apiFetch('/admin/customers', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setShowAdd(false);
      setForm({ fullName: '', mobile: '', email: '', category: 'INDIVIDUAL_FARMER' });
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to create grower');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
          <Users className="w-6 h-6 text-[#14452B]" /> Customer CRM
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search"
            aria-label="Search growers by name, mobile or ID"
            placeholder="Search name, phone, ID..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-white border border-stone-200 text-xs w-56"
          />
          <button
            type="button"
            onClick={() => setShowAdd(true)}
            className="px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
          >
            + Add Grower
          </button>
        </div>
      </div>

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
            {loading ? (
              <tr><td colSpan={5} className="p-6 text-center text-[#17231C]/60">Loading customers...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-[#17231C]/60">No matching growers found.</td></tr>
            ) : (
              filtered.map((c) => (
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

      <Modal open={showAdd} onClose={() => setShowAdd(false)} title="Add New Grower">
        <form onSubmit={handleAdd} className="space-y-3 text-xs">
          {err && <div className="p-2.5 rounded-lg bg-red-50 text-red-800">{err}</div>}
          <div>
            <label className="block font-semibold mb-1">Full Name</label>
            <input required value={form.fullName} onChange={(e) => setForm({ ...form, fullName: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Mobile Number</label>
            <input required value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Email (Optional)</label>
            <input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
            <button type="button" onClick={() => setShowAdd(false)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">Save Grower</button>
          </div>
        </form>
      </Modal>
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
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const handleStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setErr('Please choose a CSV file first.');
      return;
    }
    setBusy(true);
    setErr('');
    setMsg('');
    try {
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
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to validate import file.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    if (!job) return;
    setBusy(true);
    setErr('');
    try {
      const res = await apiFetch<{ processedRows: number }>(`/admin/imports/${job.id}/confirm`, { method: 'POST' });
      setMsg(`Imported ${res.processedRows} historical records without altering current-season inventory.`);
      setJob(null);
      setFile(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to confirm historical import.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
        <FileSpreadsheet className="w-6 h-6 text-[#14452B]" /> Historical CSV Import Wizard
      </h1>
      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm">{err}</div>}
      <form onSubmit={handleStage} className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[#17231C]/75">
            Upload a UTF-8 CSV file (columns: <code>customer_name,mobile,season,variety,quantity,amount</code>). Dry-run validation runs before any historical records are written.
          </p>
          <button
            type="button"
            onClick={() => {
              const csv = 'customer_name,mobile,season,variety,quantity,amount\nSample Grower,9876543210,Autumn 2025,Chandler,50,22500\n';
              const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = 'kgn-historical-import-template.csv';
              a.click();
              URL.revokeObjectURL(url);
            }}
            className="px-3 py-1.5 rounded-lg border border-[#14452B]/30 text-[#14452B] text-xs font-semibold hover:bg-[#E7F2EA]"
          >
            Download Sample CSV Template
          </button>
        </div>
        <input type="file" accept=".csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
        <button
          type="submit"
          disabled={busy}
          className="px-5 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold disabled:opacity-60"
        >
          {busy ? 'Validating...' : 'Upload & Dry-Run Validate'}
        </button>
      </form>
      {job && (
        <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-3 text-sm">
          <p className="font-bold">
            Validation Preview: {job.validRows} valid / {job.errorRows} errors (Total: {job.totalRows})
          </p>
          {job.errors.length > 0 && (
            <ul className="text-xs text-red-700 list-disc pl-5 space-y-1">
              {job.errors.slice(0, 10).map((e) => (
                <li key={`${e.rowNumber}-${e.field}`}>
                  Row {e.rowNumber} ({e.field}): {e.message}
                </li>
              ))}
            </ul>
          )}
          {job.validRows > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirm}
              className="px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold disabled:opacity-60"
            >
              {busy ? 'Importing...' : 'Confirm Historical Import'}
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
