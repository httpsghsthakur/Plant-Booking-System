import React, { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Boxes, CheckCircle2, FileSpreadsheet, PackagePlus, Pencil, Printer, ShieldAlert, Truck, Users } from 'lucide-react';
import { apiFetch, formatInrFromPaise, formatIstDateTime, getBookingStatusDisplay, getFulfilmentStatusDisplay, getPaymentStatusDisplay } from '../../lib/api';
import { Modal, StatusBadge } from '../../components/Modal';

interface InventoryBalanceRow {
  id: string;
  seasonId?: string;
  plantVarietyId?: string;
  nurseryLocationId?: string;
  projectedQty?: number;
  physicalQty: number;
  qualityApprovedQty: number;
  pendingQcQty?: number;
  lotBackedReadyQty?: number;
  damagedQty: number;
  rejectedQty: number;
  mortalityQty: number;
  reservedQty: number;
  allocatedQty: number;
  dispatchedQty: number;
  safetyBufferQty: number;
  bookableFutureQty: number;
  readySellableQty?: number;
  plantVariety: { id?: string; name: string; varietyCode: string };
  season: { id?: string; name: string };
  nurseryLocation: { id?: string; name: string };
}

interface InventoryLotRow {
  id: string;
  lotCode: string;
  seasonId: string;
  plantVarietyId: string;
  nurseryLocationId: string;
  initialQty: number;
  availableQty: number;
  qcStatus: string;
  readinessType: string;
  expectedReadyDate?: string | null;
  notes?: string | null;
  varietyName: string;
  varietyCode: string;
  seasonName: string;
  locationName: string;
  createdAt: string;
}

interface LotMovementRow {
  id: string;
  movementType: string;
  quantityDelta: number;
  oldQty: number;
  newQty: number;
  reason: string;
  actorId: string;
  fromLocation?: string | null;
  toLocation?: string | null;
  createdAt: string;
}

export function AdminInventoryPage() {
  const [searchParams] = useSearchParams();
  const [balances, setBalances] = useState<InventoryBalanceRow[]>([]);
  const [lots, setLots] = useState<InventoryLotRow[]>([]);
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [seasons, setSeasons] = useState<Array<{ id: string; name: string }>>([]);
  const [varieties, setVarieties] = useState<Array<{ id: string; name: string }>>([]);
  const [invTab, setInvTab] = useState<'BALANCES' | 'LOTS'>(
    searchParams.get('tab') === 'lots' ? 'LOTS' : 'BALANCES',
  );
  const [lotFilter, setLotFilter] = useState<{
    plantVarietyId?: string;
    seasonId?: string;
    nurseryLocationId?: string;
    label: string;
  } | null>(null);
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
  const [showReceiveLot, setShowReceiveLot] = useState(false);
  const [lotForm, setLotForm] = useState({
    lotCode: '',
    seasonId: '',
    plantVarietyId: '',
    nurseryLocationId: '',
    quantity: '100',
    qcStatus: 'PENDING_QC',
    readinessType: 'READY_NOW',
    reason: 'Received from nursery block',
  });
  const [inspectLot, setInspectLot] = useState<InventoryLotRow | null>(null);
  const [inspectQc, setInspectQc] = useState<'QC_PASSED' | 'QC_HOLD' | 'REJECTED'>('QC_PASSED');
  const [inspectAcceptedQty, setInspectAcceptedQty] = useState('');
  const [inspectReason, setInspectReason] = useState('');
  const [transferLot, setTransferLot] = useState<InventoryLotRow | null>(null);
  const [transferToLoc, setTransferToLoc] = useState('');
  const [transferQty, setTransferQty] = useState('50');
  const [transferReason, setTransferReason] = useState('');
  const [movementsLot, setMovementsLot] = useState<InventoryLotRow | null>(null);
  const [movements, setMovements] = useState<LotMovementRow[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => {
    setLoading(true);
    Promise.all([
      apiFetch<InventoryBalanceRow[]>('/admin/inventory').then(setBalances),
      apiFetch<InventoryLotRow[]>('/admin/inventory/lots').then(setLots).catch(() => {}),
      apiFetch<Array<{ id: string; name: string }>>('/admin/inventory/locations').then(setLocations).catch(() => {}),
      apiFetch<Array<{ id: string; name: string }>>('/admin/seasons').then(setSeasons).catch(() => {}),
      apiFetch<Array<{ id: string; name: string }>>('/admin/varieties').then(setVarieties).catch(() => {}),
    ]).finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const openReceiveLot = () => {
    setErr('');
    setLotForm({
      lotCode: '',
      seasonId: seasons[0]?.id ?? '',
      plantVarietyId: varieties[0]?.id ?? '',
      nurseryLocationId: locations[0]?.id ?? '',
      quantity: '100',
      qcStatus: 'PENDING_QC',
      readinessType: 'READY_NOW',
      reason: 'Received at nursery block',
    });
    setShowReceiveLot(true);
  };

  const submitReceiveLot = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    setSubmitting(true);
    try {
      const res = await apiFetch<{ lotCode: string }>('/admin/inventory/lots', {
        method: 'POST',
        body: JSON.stringify({
          ...lotForm,
          quantity: Number(lotForm.quantity),
        }),
      });
      setShowReceiveLot(false);
      setMsg(`Received lot ${res.lotCode} (${lotForm.quantity} plants).`);
      load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Failed to receive lot');
    } finally {
      setSubmitting(false);
    }
  };

  const submitInspectLot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectLot) return;
    setErr('');
    setSubmitting(true);
    try {
      const parsedAccepted =
        inspectQc === 'QC_PASSED' && inspectAcceptedQty.trim() !== ''
          ? Number(inspectAcceptedQty)
          : undefined;
      await apiFetch(`/admin/inventory/lots/${inspectLot.id}/inspect`, {
        method: 'POST',
        body: JSON.stringify({
          qcStatus: inspectQc,
          reason: inspectReason,
          acceptedQty: parsedAccepted,
        }),
      });
      setInspectLot(null);
      setMsg(`Updated QC status for lot ${inspectLot.lotCode} to ${inspectQc}.`);
      load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'QC inspection failed');
    } finally {
      setSubmitting(false);
    }
  };

  const submitTransferLot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transferLot) return;
    setErr('');
    setSubmitting(true);
    try {
      await apiFetch(`/admin/inventory/lots/${transferLot.id}/transfer`, {
        method: 'POST',
        body: JSON.stringify({
          toLocationId: transferToLoc,
          quantity: Number(transferQty),
          reason: transferReason,
        }),
      });
      setTransferLot(null);
      setMsg(`Transferred ${transferQty} plants from ${transferLot.lotCode}.`);
      load();
    } catch (error) {
      setErr(error instanceof Error ? error.message : 'Transfer failed');
    } finally {
      setSubmitting(false);
    }
  };

  const openMovements = async (lot: InventoryLotRow) => {
    setMovementsLot(lot);
    setMovements([]);
    try {
      const rows = await apiFetch<LotMovementRow[]>(`/admin/inventory/lots/${lot.id}/movements`);
      setMovements(rows);
    } catch {
      setMovements([]);
    }
  };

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
          <h1 className="text-2xl font-bold text-[#17231C]">Nursery Inventory &amp; Lot Control</h1>
          <p className="text-xs text-[#17231C]/65">
            Separate ready-now stock from bookable future stock, and manage nursery lots with QC &amp; movements.
          </p>
        </div>
        <button
          type="button"
          onClick={openReceiveLot}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
        >
          <PackagePlus className="w-4 h-4" /> Receive lot
        </button>
      </div>

      <div className="flex gap-2 text-xs">
        <button
          type="button"
          onClick={() => setInvTab('BALANCES')}
          className={`px-3.5 py-1.5 rounded-full font-semibold border ${invTab === 'BALANCES' ? 'bg-[#14452B] text-white border-[#14452B]' : 'bg-white border-stone-200'}`}
        >
          Variety Balances ({balances.length})
        </button>
        <button
          type="button"
          onClick={() => setInvTab('LOTS')}
          className={`px-3.5 py-1.5 rounded-full font-semibold border ${invTab === 'LOTS' ? 'bg-[#14452B] text-white border-[#14452B]' : 'bg-white border-stone-200'}`}
        >
          Nursery Lots ({lots.length})
        </button>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{msg}</span>
        </div>
      )}

      <div className="p-3.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-xs text-[#17231C]/80 flex flex-wrap items-center justify-between gap-2">
        <span>
          <strong>Sellable Now:</strong>{' '}
          <code>Quality Approved − Safety Buffer − Reserved (24h) − Allocated</code> •{' '}
          <strong>Bookable for Later:</strong> <code>Future Stock</code> (kept separate from ready stock)
        </span>
        <span className="text-[11px] text-[#17231C]/60">Physical stock is decremented only when dispatch/pickup is recorded.</span>
      </div>

      {invTab === 'BALANCES' ? (
        <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
              <tr>
                <th className="p-3.5">Variety</th>
                <th className="p-3.5">Location / Season</th>
                <th className="p-3.5">Physical</th>
                <th className="p-3.5">Pending QC</th>
                <th className="p-3.5">QC Approved</th>
                <th className="p-3.5">Reserved (24h)</th>
                <th className="p-3.5">Allocated</th>
                <th className="p-3.5">Sellable Now</th>
                <th className="p-3.5">Bookable Future</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200/70">
              {loading ? (
                <tr>
                  <td colSpan={10} className="p-6 text-center text-[#17231C]/60">Loading inventory...</td>
                </tr>
              ) : balances.length === 0 ? (
                <tr>
                  <td colSpan={10} className="p-8 text-center text-[#17231C]/60">No inventory balances configured yet.</td>
                </tr>
              ) : (
                balances.map((b) => {
                  const sellableNow =
                    b.readySellableQty ??
                    Math.max(0, b.qualityApprovedQty - b.safetyBufferQty - b.reservedQty - b.allocatedQty);
                  const pendingQc = b.pendingQcQty ?? 0;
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
                        <p className={pendingQc > 0 ? 'font-bold text-amber-800' : 'text-[#17231C]/60'}>
                          {pendingQc.toLocaleString()}
                        </p>
                        {pendingQc > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setLotFilter({
                                plantVarietyId: b.plantVarietyId ?? b.plantVariety.id,
                                seasonId: b.seasonId ?? b.season.id,
                                nurseryLocationId: b.nurseryLocationId ?? b.nurseryLocation.id,
                                label: `${b.plantVariety.name} • ${b.nurseryLocation.name}`,
                              });
                              setInvTab('LOTS');
                            }}
                            className="text-[10px] font-bold text-[#14452B] underline hover:text-[#0F3822]"
                          >
                            Inspect lots →
                          </button>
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
                      <td className="p-3.5 tabular-nums font-extrabold text-[#14452B]">{sellableNow.toLocaleString()}</td>
                      <td className="p-3.5 tabular-nums font-semibold text-stone-700">{(b.bookableFutureQty ?? 0).toLocaleString()}</td>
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
      ) : (
        <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
          {lotFilter && (
            <div className="px-4 py-2.5 bg-amber-50 border-b border-amber-200 text-xs text-amber-950 flex items-center justify-between gap-2">
              <span>
                Filtered to <strong>{lotFilter.label}</strong>
              </span>
              <button
                type="button"
                onClick={() => setLotFilter(null)}
                className="font-bold underline text-[#14452B]"
              >
                Show all lots
              </button>
            </div>
          )}
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
              <tr>
                <th className="p-3.5">Lot ID</th>
                <th className="p-3.5">Variety / Location</th>
                <th className="p-3.5">Readiness</th>
                <th className="p-3.5">QC Status</th>
                <th className="p-3.5">Available / Initial</th>
                <th className="p-3.5 text-right">Lot Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-200/70">
              {lots.filter((l) => {
                if (!lotFilter) return true;
                if (lotFilter.plantVarietyId && l.plantVarietyId !== lotFilter.plantVarietyId) return false;
                if (lotFilter.seasonId && l.seasonId !== lotFilter.seasonId) return false;
                if (lotFilter.nurseryLocationId && l.nurseryLocationId !== lotFilter.nurseryLocationId) return false;
                return true;
              }).length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-8 text-center text-[#17231C]/60">No nursery lots match this filter.</td>
                </tr>
              ) : (
                lots
                  .filter((l) => {
                    if (!lotFilter) return true;
                    if (lotFilter.plantVarietyId && l.plantVarietyId !== lotFilter.plantVarietyId) return false;
                    if (lotFilter.seasonId && l.seasonId !== lotFilter.seasonId) return false;
                    if (lotFilter.nurseryLocationId && l.nurseryLocationId !== lotFilter.nurseryLocationId) return false;
                    return true;
                  })
                  .map((l) => (
                  <tr key={l.id} className="hover:bg-[#F6F4EC]/50">
                    <td className="p-3.5 font-mono font-bold text-[#14452B]">{l.lotCode}</td>
                    <td className="p-3.5">
                      <p className="font-bold">{l.varietyName}</p>
                      <p className="text-[11px] text-[#17231C]/60">{l.locationName} • {l.seasonName}</p>
                    </td>
                    <td className="p-3.5">{l.readinessType === 'FUTURE_SEASON' ? 'Bookable Future' : 'Ready Now'}</td>
                    <td className="p-3.5"><StatusBadge status={l.qcStatus} /></td>
                    <td className="p-3.5 tabular-nums font-bold">
                      {l.availableQty} / {l.initialQty}
                    </td>
                    <td className="p-3.5 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setInspectLot(l);
                            setInspectQc((l.qcStatus as 'QC_PASSED' | 'QC_HOLD' | 'REJECTED') === 'REJECTED' ? 'REJECTED' : 'QC_PASSED');
                            setInspectAcceptedQty(String(l.availableQty));
                            setInspectReason('');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-[#14452B]/30 text-[#14452B] font-semibold"
                        >
                          Inspect lot
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTransferLot(l);
                            setTransferToLoc(locations.find((loc) => loc.id !== l.nurseryLocationId)?.id ?? '');
                            setTransferQty(String(Math.min(50, l.availableQty)));
                            setTransferReason('');
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-stone-300 font-semibold"
                        >
                          Transfer
                        </button>
                        <button
                          type="button"
                          onClick={() => openMovements(l)}
                          className="px-2.5 py-1.5 rounded-lg bg-[#F6F4EC] border border-stone-200 font-semibold"
                        >
                          View movements
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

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
                  Quality Approved (Lot-Backed)
                </label>
                <input
                  type="number"
                  min={0}
                  disabled
                  value={editForm.qualityApprovedQty}
                  className="w-full px-3 py-2 rounded-xl bg-stone-100 border border-stone-200 text-sm font-bold tabular-nums text-[#17231C]/60 cursor-not-allowed"
                />
                <p className="text-[10px] text-[#17231C]/60 mt-0.5">Derived from QC_PASSED Nursery Lots — use Inspect lot to approve.</p>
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

      {/* Receive Lot Modal */}
      <Modal open={showReceiveLot} onClose={() => setShowReceiveLot(false)} title="Receive Nursery Lot">
        <form onSubmit={submitReceiveLot} className="space-y-3 text-xs">
          {err && <div className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800">{err}</div>}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Lot Code (Optional — auto-generated if blank)</label>
              <input type="text" value={lotForm.lotCode} onChange={(e) => setLotForm({ ...lotForm, lotCode: e.target.value })} placeholder="e.g. LOT-KISHTWAR-01" className="w-full px-3 py-2 rounded-lg border border-stone-300" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Quantity (Plants)</label>
              <input type="number" min={1} required value={lotForm.quantity} onChange={(e) => setLotForm({ ...lotForm, quantity: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Variety</label>
              <select required value={lotForm.plantVarietyId} onChange={(e) => setLotForm({ ...lotForm, plantVarietyId: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300">
                {varieties.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Nursery Location</label>
              <select required value={lotForm.nurseryLocationId} onChange={(e) => setLotForm({ ...lotForm, nurseryLocationId: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300">
                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Season</label>
              <select required value={lotForm.seasonId} onChange={(e) => setLotForm({ ...lotForm, seasonId: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300">
                {seasons.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Initial QC Status</label>
              <select value={lotForm.qcStatus} onChange={(e) => setLotForm({ ...lotForm, qcStatus: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300">
                <option value="PENDING_QC">Pending QC (Requires Inspection)</option>
                <option value="QC_HOLD">QC Hold</option>
              </select>
              <p className="text-[10px] text-[#17231C]/60 mt-0.5">Received lots must pass physical inspection via Inspect lot before becoming sellable.</p>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1">Stock Readiness Type</label>
              <select value={lotForm.readinessType} onChange={(e) => setLotForm({ ...lotForm, readinessType: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300">
                <option value="READY_NOW">Ready Now (Sellable Now)</option>
                <option value="FUTURE_SEASON">Bookable for Later (Future Stock)</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1">Reason / Source Note</label>
              <input type="text" required value={lotForm.reason} onChange={(e) => setLotForm({ ...lotForm, reason: e.target.value })} className="w-full px-3 py-2 rounded-lg border border-stone-300" />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowReceiveLot(false)} className="px-4 py-2 rounded-lg border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" disabled={submitting} className="px-5 py-2 rounded-lg bg-[#14452B] text-white font-bold">Receive Lot</button>
          </div>
        </form>
      </Modal>

      {/* Inspect Lot Modal */}
      <Modal open={Boolean(inspectLot)} onClose={() => setInspectLot(null)} title={inspectLot ? `Inspect Lot — ${inspectLot.lotCode}` : 'Inspect Lot'}>
        <form onSubmit={submitInspectLot} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">QC Decision</label>
            <select value={inspectQc} onChange={(e) => setInspectQc(e.target.value as typeof inspectQc)} className="w-full px-3 py-2 rounded-lg border border-stone-300">
              <option value="QC_PASSED">QC Passed</option>
              <option value="QC_HOLD">QC Hold</option>
              <option value="REJECTED">Rejected</option>
            </select>
          </div>
          {inspectQc === 'QC_PASSED' && inspectLot && (
            <div>
              <label className="block font-semibold mb-1">
                Accepted Quantity (Max {inspectLot.availableQty}; leave full for entire lot)
              </label>
              <input
                type="number"
                min={1}
                max={inspectLot.availableQty}
                value={inspectAcceptedQty}
                onChange={(e) => setInspectAcceptedQty(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
          )}
          <div>
            <label className="block font-semibold mb-1">Inspection Reason *</label>
            <textarea required rows={2} value={inspectReason} onChange={(e) => setInspectReason(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setInspectLot(null)} className="px-4 py-2 rounded-lg border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" disabled={submitting} className="px-5 py-2 rounded-lg bg-[#14452B] text-white font-bold">Save Inspection</button>
          </div>
        </form>
      </Modal>

      {/* Transfer Lot Modal */}
      <Modal open={Boolean(transferLot)} onClose={() => setTransferLot(null)} title={transferLot ? `Transfer Lot — ${transferLot.lotCode}` : 'Transfer Lot'}>
        <form onSubmit={submitTransferLot} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Destination Location</label>
            <select required value={transferToLoc} onChange={(e) => setTransferToLoc(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300">
              <option value="">Select destination...</option>
              {locations.filter((l) => l.id !== transferLot?.nurseryLocationId).map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Quantity (Max {transferLot?.availableQty ?? 0})</label>
            <input type="number" min={1} max={transferLot?.availableQty ?? 1} required value={transferQty} onChange={(e) => setTransferQty(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Transfer Reason *</label>
            <input type="text" required value={transferReason} onChange={(e) => setTransferReason(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setTransferLot(null)} className="px-4 py-2 rounded-lg border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" disabled={submitting} className="px-5 py-2 rounded-lg bg-[#14452B] text-white font-bold">Confirm Transfer</button>
          </div>
        </form>
      </Modal>

      {/* Lot Movements Modal */}
      <Modal open={Boolean(movementsLot)} onClose={() => setMovementsLot(null)} title={movementsLot ? `Lot Movements — ${movementsLot.lotCode}` : 'Movements'}>
        <div className="space-y-2 text-xs max-h-80 overflow-y-auto">
          {movements.length === 0 ? (
            <p className="text-[#17231C]/60">No movements recorded for this lot yet.</p>
          ) : (
            movements.map((m) => (
              <div key={m.id} className="p-2.5 rounded-lg bg-[#F6F4EC] border border-stone-200 space-y-0.5">
                <div className="flex justify-between font-bold">
                  <span>{m.movementType} ({m.quantityDelta >= 0 ? `+${m.quantityDelta}` : m.quantityDelta})</span>
                  <span>{m.oldQty} → {m.newQty}</span>
                </div>
                <p className="text-[#17231C]/75">{m.reason}</p>
                <p className="text-[10px] text-[#17231C]/55">
                  Actor: {m.actorId} • {formatIstDateTime(m.createdAt)}
                  {m.fromLocation || m.toLocation ? ` • ${m.fromLocation ?? '—'} → ${m.toLocation ?? '—'}` : ''}
                </p>
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  );
}

export function AdminDispatchPage() {
  const [searchParams] = useSearchParams();
  const initialFilter = searchParams.get('filter');
  const initialTab =
    initialFilter === 'BLOCKED'
      ? 'BLOCKED'
      : initialFilter === 'READY'
        ? 'READY_TO_LOAD'
        : initialFilter === 'QC_PENDING'
          ? 'NEEDS_READY'
          : 'ALL';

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
      netVerifiedPaise?: string;
      assignedLotQty?: number;
      itemsSummary?: string | null;
      customer: { fullName: string };
      items?: Array<{ quantity: number }>;
    }>
  >([]);
  const [lots, setLots] = useState<InventoryLotRow[]>([]);
  const [seasonDispatchStatus, setSeasonDispatchStatus] = useState<string>('PAUSED');
  const [tab, setTab] = useState<'ALL' | 'READY_TO_LOAD' | 'BLOCKED' | 'NEEDS_READY' | 'COMPLETED'>(initialTab);
  const [dispatchTarget, setDispatchTarget] = useState<(typeof bookings)[0] | null>(null);
  const [verifiedQtyCheck, setVerifiedQtyCheck] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [trackingRef, setTrackingRef] = useState('');
  const [dispatchIdemKey, setDispatchIdemKey] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [assignTarget, setAssignTarget] = useState<(typeof bookings)[0] | null>(null);
  const [assignLotId, setAssignLotId] = useState('');
  const [assignQty, setAssignQty] = useState('');

  const [pickListData, setPickListData] = useState<{
    publicReference: string;
    customerName: string;
    customerMobile: string;
    deliveryPreference: string;
    items: Array<{ varietyName: string; quantity: number }>;
    assignedLots: Array<{ lotCode: string; varietyName: string; locationName: string; qcStatus: string; quantity: number }>;
  } | null>(null);

  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => {
    setLoading(true);
    Promise.all([
      apiFetch<{ items: typeof bookings }>('/admin/bookings').then((r) => setBookings(r.items)),
      apiFetch<InventoryLotRow[]>('/admin/inventory/lots').then(setLots).catch(() => {}),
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
      setMsg('Plants marked QC READY for dispatch.');
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed');
    }
  };

  const getUnmetRequirements = (b: (typeof bookings)[0]): string[] => {
    const reasons: string[] = [];
    if (b.bookingStatus !== 'CONFIRMED') reasons.push(`Booking ${getBookingStatusDisplay(b.bookingStatus, b.operationalHoldReason).label}`);
    if (b.operationalHoldReason) reasons.push(`Hold: ${b.operationalHoldReason}`);
    if (b.paymentStatus !== 'FULLY_PAID' && b.paymentStatus !== 'OVERPAID') {
      reasons.push(`Full payment not verified (${getPaymentStatusDisplay(b.paymentStatus)})`);
    }
    if (b.fulfilmentStatus !== 'READY' && b.fulfilmentStatus !== 'PARTIALLY_DISPATCHED') {
      reasons.push(`Plants not QC ready (${getFulfilmentStatusDisplay(b.fulfilmentStatus)})`);
    }
    if (seasonDispatchStatus !== 'OPEN') {
      reasons.push(`Season dispatch is ${seasonDispatchStatus}`);
    }
    return reasons;
  };

  const filtered = bookings.filter((b) => {
    const isDone =
      b.fulfilmentStatus === 'DISPATCHED' ||
      b.fulfilmentStatus === 'COLLECTED' ||
      b.fulfilmentStatus === 'DELIVERED' ||
      b.fulfilmentStatus === 'COMPLETED';
    const unmet = getUnmetRequirements(b);
    if (tab === 'COMPLETED') return isDone;
    if (tab === 'READY_TO_LOAD') return !isDone && unmet.length === 0;
    if (tab === 'BLOCKED') return !isDone && unmet.length > 0;
    if (tab === 'NEEDS_READY') return !isDone && b.bookingStatus === 'CONFIRMED' && (b.fulfilmentStatus === 'NOT_STARTED' || b.fulfilmentStatus === 'PREPARING');
    return true;
  });

  const submitAssignLot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignTarget || !assignLotId) return;
    setErr('');
    setMsg('');
    try {
      await apiFetch(`/admin/dispatch/${assignTarget.id}/assign-lot`, {
        method: 'POST',
        body: JSON.stringify({ lotId: assignLotId, quantity: Number(assignQty) }),
      });
      setMsg(`Assigned ${assignQty} plants from lot to ${assignTarget.publicReference}.`);
      setAssignTarget(null);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to assign lot');
    }
  };

  const openPickList = async (bookingId: string) => {
    setErr('');
    try {
      const data = await apiFetch<NonNullable<typeof pickListData>>(`/admin/dispatch/${bookingId}/pick-list`);
      setPickListData(data);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load pick list');
    }
  };

  const submitDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchTarget || submitting) return;
    setErr('');
    setMsg('');
    setSubmitting(true);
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
          idempotencyKey: dispatchIdemKey,
          verifiedTotalQty: Number(verifiedQtyCheck),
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
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
            <Truck className="w-6 h-6 text-[#14452B]" /> Dispatch &amp; Delivery Gate
          </h1>
          <p className="text-xs text-[#17231C]/70 mt-0.5">
            Enforces: Booking Confirmed + 100% Verified Payment + Lot Assigned &amp; QC Ready + Season Dispatch Open ({seasonDispatchStatus}).
          </p>
        </div>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {(
          [
            ['ALL', 'All Active'],
            ['READY_TO_LOAD', 'Ready to Load'],
            ['BLOCKED', 'Blocked'],
            ['NEEDS_READY', 'QC / Readiness Work'],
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
              <th className="p-3.5">Booking &amp; Items</th>
              <th className="p-3.5">Customer</th>
              <th className="p-3.5">Payment / Readiness</th>
              <th className="p-3.5">Dispatch Gate / Unmet Requirements</th>
              <th className="p-3.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {loading ? (
              <tr><td colSpan={5} className="p-6 text-center text-[#17231C]/60">Loading dispatch queue...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={5} className="p-8 text-center text-[#17231C]/60">No bookings match this dispatch filter.</td></tr>
            ) : (
              filtered.map((b) => {
                const unmet = getUnmetRequirements(b);
                const isDone =
                  b.fulfilmentStatus === 'DISPATCHED' ||
                  b.fulfilmentStatus === 'COLLECTED' ||
                  b.fulfilmentStatus === 'DELIVERED' ||
                  b.fulfilmentStatus === 'COMPLETED';
                const totalQty = b.items?.reduce((s, i) => s + i.quantity, 0) ?? 0;
                return (
                  <tr key={b.id} className="hover:bg-[#F6F4EC]/50">
                    <td className="p-3.5">
                      <p className="font-bold text-[#14452B]">{b.publicReference}</p>
                      <p className="text-[11px] text-[#17231C]/70">{b.itemsSummary ?? `${totalQty} plants`}</p>
                      <p className="text-[11px] text-[#17231C]/60 tabular-nums">
                        Total {formatInrFromPaise(b.totalPaise)} • Credited {formatInrFromPaise(b.netVerifiedPaise ?? '0')}
                      </p>
                    </td>
                    <td className="p-3.5 font-medium">{b.customer.fullName}</td>
                    <td className="p-3.5 space-y-1">
                      <div><StatusBadge status={b.paymentStatus} /></div>
                      <div className="text-[11px] text-[#17231C]/75">
                        {getFulfilmentStatusDisplay(b.fulfilmentStatus)}
                        {typeof b.assignedLotQty === 'number' && b.assignedLotQty > 0 && ` • Lot qty: ${b.assignedLotQty}`}
                      </div>
                    </td>
                    <td className="p-3.5">
                      {isDone ? (
                        <span className="text-emerald-800 font-semibold">Completed ({b.fulfilmentStatus})</span>
                      ) : unmet.length > 0 ? (
                        <div className="space-y-1">
                          <span className="inline-block px-2 py-0.5 rounded bg-red-100 text-red-800 font-bold">
                            Blocked
                          </span>
                          <ul className="list-disc pl-4 text-[11px] text-amber-950 space-y-0.5">
                            {unmet.map((u) => <li key={u}>{u}</li>)}
                          </ul>
                        </div>
                      ) : (
                        <span className="px-2 py-1 rounded bg-emerald-50 border border-emerald-200 text-emerald-900 font-semibold">
                          Eligible for {b.deliveryPreference === 'SELF_PICKUP' ? 'Self-Pickup' : 'Dispatch'}
                        </span>
                      )}
                    </td>
                    <td className="p-3.5 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        {!isDone && b.bookingStatus === 'CONFIRMED' && (b.fulfilmentStatus === 'NOT_STARTED' || b.fulfilmentStatus === 'PREPARING') && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setAssignTarget(b);
                                setAssignLotId(lots.find((l) => l.availableQty > 0)?.id ?? '');
                                setAssignQty(String(totalQty || 50));
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-stone-300 font-semibold hover:bg-stone-50"
                            >
                              Assign lot
                            </button>
                            <button
                              type="button"
                              onClick={() => markReady(b.id)}
                              className="px-2.5 py-1.5 rounded-lg border border-[#14452B] text-[#14452B] font-semibold hover:bg-[#E7F2EA]"
                            >
                              Mark QC ready
                            </button>
                          </>
                        )}
                        {!isDone && unmet.length === 0 && (
                          <>
                            <button
                              type="button"
                              onClick={() => openPickList(b.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-stone-300 font-semibold hover:bg-stone-50"
                            >
                              <Printer className="w-3.5 h-3.5" /> Print pick list
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDispatchTarget(b);
                                setVerifiedQtyCheck(String(totalQty));
                                setDispatchIdemKey(`dsp-${b.id}-${Date.now()}`);
                              }}
                              className="px-3 py-1.5 rounded-lg bg-[#14452B] text-white font-semibold hover:bg-[#0F3822]"
                            >
                              {b.deliveryPreference === 'SELF_PICKUP' ? 'Record pickup' : 'Record dispatch'}
                            </button>
                          </>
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

      {/* Assign Lot Modal */}
      <Modal
        open={Boolean(assignTarget)}
        onClose={() => setAssignTarget(null)}
        title={assignTarget ? `Assign Nursery Lot — ${assignTarget.publicReference}` : 'Assign Lot'}
      >
        <form onSubmit={submitAssignLot} className="space-y-3 text-xs">
          <div>
            <label className="block font-semibold mb-1">Select Nursery Lot</label>
            <select required value={assignLotId} onChange={(e) => setAssignLotId(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300">
              <option value="">Select lot...</option>
              {lots.filter((l) => l.availableQty > 0 && l.qcStatus !== 'REJECTED').map((l) => (
                <option key={l.id} value={l.id}>
                  {l.lotCode} — {l.varietyName} ({l.locationName}, {l.availableQty} avail, {l.qcStatus})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Quantity to Assign</label>
            <input type="number" min={1} required value={assignQty} onChange={(e) => setAssignQty(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-stone-300" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setAssignTarget(null)} className="px-4 py-2 rounded-lg border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#14452B] text-white font-bold">Assign Lot</button>
          </div>
        </form>
      </Modal>

      {/* Printable Pick List Modal */}
      <Modal
        open={Boolean(pickListData)}
        onClose={() => setPickListData(null)}
        title={pickListData ? `Pick List — ${pickListData.publicReference}` : 'Pick List'}
      >
        {pickListData && (
          <div className="space-y-4 text-xs">
            <div className="bg-[#F6F4EC] p-3.5 rounded-xl space-y-1">
              <p><strong>Customer:</strong> {pickListData.customerName} ({pickListData.customerMobile})</p>
              <p><strong>Method:</strong> {pickListData.deliveryPreference}</p>
            </div>
            <div>
              <p className="font-bold mb-1">Items Ordered</p>
              <ul className="list-disc pl-5 space-y-0.5">
                {pickListData.items.map((it, idx) => (
                  <li key={idx}>{it.varietyName} — <strong>{it.quantity} plants</strong></li>
                ))}
              </ul>
            </div>
            <div>
              <p className="font-bold mb-1">Assigned Nursery Lots</p>
              {pickListData.assignedLots.length === 0 ? (
                <p className="text-amber-800">No specific lot assigned yet (assign a lot from Readiness Work).</p>
              ) : (
                <table className="w-full text-left border border-stone-200 rounded-lg overflow-hidden">
                  <thead className="bg-stone-100">
                    <tr>
                      <th className="p-2">Lot ID</th>
                      <th className="p-2">Variety</th>
                      <th className="p-2">Location</th>
                      <th className="p-2">Qty</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pickListData.assignedLots.map((l, i) => (
                      <tr key={i} className="border-t border-stone-200">
                        <td className="p-2 font-mono font-bold">{l.lotCode}</td>
                        <td className="p-2">{l.varietyName}</td>
                        <td className="p-2">{l.locationName}</td>
                        <td className="p-2 font-bold">{l.quantity}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setPickListData(null)} className="px-4 py-2 rounded-lg border border-stone-300 font-semibold">Close</button>
              <button type="button" onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#14452B] text-white font-bold">
                <Printer className="w-3.5 h-3.5" /> Print Pick List
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Confirm Dispatch / Pickup with Final Variety & Quantity Check */}
      <Modal
        open={Boolean(dispatchTarget)}
        onClose={() => !submitting && setDispatchTarget(null)}
        title={dispatchTarget ? `${dispatchTarget.deliveryPreference === 'SELF_PICKUP' ? 'Record Self-Pickup' : 'Record Dispatch'} — ${dispatchTarget.publicReference}` : 'Dispatch'}
      >
        {dispatchTarget && (
          <form onSubmit={submitDispatch} className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-[#F6F4EC] border border-stone-200 space-y-1">
              <p className="font-bold text-[#14452B]">Final Variety &amp; Quantity Check</p>
              <p>{dispatchTarget.itemsSummary ?? 'Confirm exact plant count'}</p>
            </div>
            <div>
              <label className="block font-semibold mb-1">Confirm Exact Plant Quantity *</label>
              <input
                type="number"
                min={1}
                required
                value={verifiedQtyCheck}
                onChange={(e) => setVerifiedQtyCheck(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-white border border-stone-300 font-bold"
              />
            </div>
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
              <button type="button" disabled={submitting} onClick={() => setDispatchTarget(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold disabled:opacity-60">
                {submitting ? 'Recording...' : `Confirm ${dispatchTarget.deliveryPreference === 'SELF_PICKUP' ? 'Pickup' : 'Dispatch'}`}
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
  approvedAmountPaise?: string | null;
  reason: string;
  decisionReason?: string | null;
  payoutReference?: string | null;
  payoutReason?: string | null;
  paidOutAt?: string | null;
  netVerifiedPaise?: string;
  pendingCreditsPaise?: string;
  stockToRelease?: number;
  booking: { publicReference: string; totalPaise?: string; customer: { fullName: string; mobile?: string } };
}

export function AdminRefundsPage() {
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [tab, setTab] = useState<'REQUESTED' | 'APPROVED' | 'COMPLETED' | 'ALL'>('REQUESTED');
  const [reviewRow, setReviewRow] = useState<RefundRow | null>(null);
  const [decisionReason, setDecisionReason] = useState('Approved per published cancellation policy');
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutReason, setPayoutReason] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  const load = () => apiFetch<RefundRow[]>('/admin/refunds').then(setRefunds);
  useEffect(() => {
    load();
  }, []);

  const filtered = refunds.filter((r) => {
    if (tab === 'ALL') return true;
    if (tab === 'REQUESTED') return r.status === 'REQUESTED' || r.status === 'UNDER_REVIEW';
    return r.status === tab;
  });

  const handleDecision = async (decision: 'APPROVE' | 'REJECT') => {
    if (!reviewRow || !decisionReason.trim()) return;
    setErr('');
    setMsg('');
    try {
      await apiFetch(`/admin/refunds/${reviewRow.id}/decide`, {
        method: 'POST',
        body: JSON.stringify({ decision, decisionReason: decisionReason.trim() }),
      });
      setMsg(`Refund ${reviewRow.publicReference} ${decision === 'APPROVE' ? 'approved (payout not yet recorded)' : 'rejected'}.`);
      setReviewRow(null);
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Decision failed');
    }
  };

  const handlePayout = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewRow || !payoutRef.trim() || !payoutReason.trim()) return;
    setErr('');
    setMsg('');
    try {
      await apiFetch(`/admin/refunds/${reviewRow.id}/payout`, {
        method: 'POST',
        body: JSON.stringify({
          payoutReference: payoutRef.trim(),
          payoutReason: payoutReason.trim(),
        }),
      });
      setMsg(`Refund payout recorded for ${reviewRow.publicReference} (Ref: ${payoutRef.trim()}).`);
      setReviewRow(null);
      setPayoutRef('');
      setPayoutReason('');
      load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Payout recording failed');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#17231C]">Cancellations &amp; Refunds</h1>
        <p className="text-xs text-[#17231C]/65">
          Approval and payout are separate actions. Record a payout reference only after the transfer is sent.
        </p>
      </div>

      <div className="flex flex-wrap gap-2 text-xs">
        {(
          [
            ['REQUESTED', 'Requested'],
            ['APPROVED', 'Approved (Awaiting Payout)'],
            ['COMPLETED', 'Paid out'],
            ['ALL', 'All'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`px-3.5 py-1.5 rounded-full font-semibold border ${
              tab === k ? 'bg-[#14452B] text-white border-[#14452B]' : 'bg-white border-stone-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs">{err}</div>}

      <div className="space-y-3">
        {filtered.length === 0 ? (
          <div className="bg-white rounded-2xl border border-stone-200 p-8 text-center text-sm text-[#17231C]/65">
            No refund requests in this tab.
          </div>
        ) : (
          filtered.map((r) => (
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
                  Requested: {formatInrFromPaise(r.requestedAmountPaise)} • Net Verified: {formatInrFromPaise(r.netVerifiedPaise ?? '0')}
                  {r.payoutReference && <span className="ml-2 text-emerald-800">• Payout Ref: {r.payoutReference}</span>}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setReviewRow(r);
                  setDecisionReason(r.decisionReason ?? 'Approved per published cancellation policy');
                  setPayoutRef('');
                  setPayoutReason('');
                }}
                className="px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold"
              >
                Review
              </button>
            </div>
          ))
        )}
      </div>

      <Modal
        open={Boolean(reviewRow)}
        onClose={() => setReviewRow(null)}
        title={reviewRow ? `Refund Review — ${reviewRow.publicReference}` : 'Review'}
      >
        {reviewRow && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 bg-[#F6F4EC] p-3.5 rounded-xl">
              <div>
                <p className="text-[#17231C]/60">Net Verified Amount</p>
                <p className="font-bold text-sm">{formatInrFromPaise(reviewRow.netVerifiedPaise ?? '0')}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Pending Credits (Unverified)</p>
                <p className="font-bold text-sm">{formatInrFromPaise(reviewRow.pendingCreditsPaise ?? '0')}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Applicable Policy</p>
                <p className="font-semibold">Standard Seasonal Cancellation Policy</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Stock to Release</p>
                <p className="font-bold text-sm">{reviewRow.stockToRelease ?? 0} plants</p>
              </div>
            </div>

            {(reviewRow.status === 'REQUESTED' || reviewRow.status === 'UNDER_REVIEW') && (
              <div className="space-y-3 border-t border-stone-200 pt-3">
                <label className="block font-bold uppercase tracking-wider text-[#17231C]/70">
                  Approval / Rejection Reason *
                </label>
                <textarea
                  rows={2}
                  value={decisionReason}
                  onChange={(e) => setDecisionReason(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => handleDecision('REJECT')} className="px-4 py-2 rounded-xl border border-red-300 text-red-700 font-bold">
                    Reject
                  </button>
                  <button type="button" onClick={() => handleDecision('APPROVE')} className="px-4 py-2 rounded-xl bg-[#14452B] text-white font-bold">
                    Approve refund
                  </button>
                </div>
              </div>
            )}

            {reviewRow.status === 'APPROVED' && (
              <form onSubmit={handlePayout} className="space-y-3 border-t border-stone-200 pt-3">
                <p className="font-bold text-[#14452B]">Record Actual Payout (Separate from Approval)</p>
                <div>
                  <label className="block font-semibold mb-1">Payout UTR / Bank Reference *</label>
                  <input required type="text" value={payoutRef} onChange={(e) => setPayoutRef(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-stone-300" />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Payout Reason / Note *</label>
                  <input required type="text" value={payoutReason} onChange={(e) => setPayoutReason(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-stone-300" />
                </div>
                <div className="flex justify-end">
                  <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">
                    Record payout
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

export function AdminCustomersPage() {
  const [customers, setCustomers] = useState<
    Array<{ id: string; publicReference: string; fullName: string; mobile: string; email?: string | null; category: string; preferredLang?: string; _count: { bookings: number } }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [form, setForm] = useState({ fullName: '', mobile: '', email: '', category: 'INDIVIDUAL_FARMER' });
  const [err, setErr] = useState('');
  const [profileCustomer, setProfileCustomer] = useState<(typeof customers)[0] | null>(null);
  const [profileBookings, setProfileBookings] = useState<Array<{ id: string; publicReference: string; bookingStatus: string; totalPaise: string; netVerifiedPaise?: string; outstandingPaise?: string }>>([]);
  const [profileInquiries, setProfileInquiries] = useState<Array<{ id: string; publicReference: string; subject: string; status: string; createdAt: string }>>([]);

  const load = () => {
    setLoading(true);
    apiFetch<typeof customers>('/admin/customers')
      .then(setCustomers)
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const openProfile = async (c: (typeof customers)[0]) => {
    setProfileCustomer(c);
    setProfileBookings([]);
    setProfileInquiries([]);
    try {
      const [bRes, inqRes] = await Promise.all([
        apiFetch<{ items: typeof profileBookings }>(`/admin/bookings?q=${encodeURIComponent(c.mobile)}`),
        apiFetch<Array<{ id: string; publicReference: string; mobile: string; subject: string; status: string; createdAt: string }>>('/admin/inquiries').catch(() => []),
      ]);
      setProfileBookings(bRes.items);
      setProfileInquiries(inqRes.filter((i) => i.mobile === c.mobile));
    } catch {
      // ignore
    }
  };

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
              <th className="p-3.5 text-right">Profile</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {loading ? (
              <tr><td colSpan={6} className="p-6 text-center text-[#17231C]/60">Loading customers...</td></tr>
            ) : filtered.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-[#17231C]/60">No matching growers found.</td></tr>
            ) : (
              filtered.map((c) => (
                <tr key={c.id} onClick={() => openProfile(c)} className="hover:bg-[#F6F4EC]/50 cursor-pointer">
                  <td className="p-3.5 font-bold text-[#14452B]">{c.publicReference}</td>
                  <td className="p-3.5 font-medium">{c.fullName}</td>
                  <td className="p-3.5">{c.mobile}</td>
                  <td className="p-3.5"><StatusBadge status={c.category} /></td>
                  <td className="p-3.5 tabular-nums font-bold">{c._count.bookings}</td>
                  <td className="p-3.5 text-right">
                    <button type="button" onClick={(e) => { e.stopPropagation(); openProfile(c); }} className="px-2.5 py-1 rounded-lg border border-stone-300 font-semibold">
                      Open Profile
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Grower Profile Modal */}
      <Modal
        open={Boolean(profileCustomer)}
        onClose={() => setProfileCustomer(null)}
        title={profileCustomer ? `${profileCustomer.fullName} (${profileCustomer.publicReference})` : 'Grower Profile'}
      >
        {profileCustomer && (
          <div className="space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F6F4EC] p-3.5 rounded-xl">
              <div>
                <p><strong>Mobile:</strong> {profileCustomer.mobile}</p>
                <p><strong>Email:</strong> {profileCustomer.email || '—'}</p>
                <p><strong>Preferred Language:</strong> {profileCustomer.preferredLang === 'hi' ? 'Hindi (hi)' : 'English (en)'}</p>
              </div>
              <Link
                to={`/admin/bookings?new=1&customerId=${profileCustomer.id}`}
                className="px-4 py-2 rounded-xl bg-[#14452B] text-white font-bold"
              >
                + Create booking
              </Link>
            </div>
            <div>
              <p className="font-bold text-[#14452B] mb-1.5">Current Bookings &amp; Balances ({profileBookings.length})</p>
              {profileBookings.length === 0 ? (
                <p className="text-[#17231C]/60">No bookings found for this grower.</p>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {profileBookings.map((b) => (
                    <div key={b.id} className="flex justify-between p-2 rounded-lg border border-stone-200">
                      <span><strong>{b.publicReference}</strong> • {b.bookingStatus}</span>
                      <span className="tabular-nums">
                        Credited {formatInrFromPaise(b.netVerifiedPaise ?? '0')} / {formatInrFromPaise(b.totalPaise)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div>
              <p className="font-bold text-[#14452B] mb-1.5">Inquiry History ({profileInquiries.length})</p>
              {profileInquiries.length === 0 ? (
                <p className="text-[#17231C]/60">No contact inquiries linked to this mobile number.</p>
              ) : (
                <div className="space-y-1.5 max-h-32 overflow-y-auto">
                  {profileInquiries.map((inq) => (
                    <div key={inq.id} className="flex justify-between p-2 rounded-lg border border-stone-200">
                      <span><strong>{inq.publicReference}</strong>: {inq.subject}</span>
                      <span>{inq.status}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>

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

interface NotebookOrderPreview {
  notebookOrderRef: string;
  originalOrderDateIst: string;
  seasonName: string;
  customerName: string;
  email?: string | null;
  mobile: string;
  computedTotalPaise: string;
  requiredAdvancePaise: string;
  reportedPaymentPaise: string;
  customerAction: string;
  stockEffect: string;
  expectedBookingStatus: string;
  duplicateStatus: string;
  items: Array<{ lineRef: string; varietyName: string; quantity: number }>;
  payments: Array<{ paymentRef: string; amountPaise: string; transactionReference: string }>;
}

interface ImportReceipt {
  processedRows: number;
  importedOrders?: number;
  skippedDuplicates?: number;
  needsReviewCount?: number;
  reportedPaymentsCount?: number;
}

const NOTEBOOK_TEMPLATE_CSV = [
  'row_type,notebook_order_ref,original_order_date_ist,season_code,customer_name,email,mobile,delivery_preference,delivery_address,pincode,promised_date,agreed_total_inr,notes,line_ref,variety_sku,quantity,unit_price_inr,lot_code,payment_ref,payment_date,amount_inr,payment_method,transaction_reference,receiving_account_alias,payment_note',
  'ORDER,NB-2026-0001,2026-12-11 11:00,WIN-2026-27,Sample Orchardist,grower@example.com,9876543210,TRANSPORTER_DELIVERY,"Village Shalimar, Kishtwar",182204,2026-12-28,10000,Notebook Page 12,,,,,,,,,,,,,',
  'ITEM,NB-2026-0001,,,,,,,,,,,,L1,CHANDLER,10,700,, , , , , , ,',
  'ITEM,NB-2026-0001,,,,,,,,,,,,L2,LOCAL-WALNUT,5,600,,,,,,,,,,',
  'PAYMENT,NB-2026-0001,,,,,,,,,,,,,,,,,,P1,2026-12-11,1000,UPI,UTR429800001111,,10% advance reported in notebook',
].join('\n');

const NOTEBOOK_STAGING_FIXTURES_CSV = [
  'row_type,notebook_order_ref,original_order_date_ist,season_code,customer_name,email,mobile,delivery_preference,delivery_address,pincode,promised_date,agreed_total_inr,notes,line_ref,variety_sku,quantity,unit_price_inr,lot_code,payment_ref,payment_date,amount_inr,payment_method,transaction_reference,receiving_account_alias,payment_note',
  'ORDER,STG-NB-10K-UNVERIFIED,2026-12-11 10:00,WIN-2026-27,Fixture Zero/Unverified,fixture1@example.com,9000000001,SELF_PICKUP,Kishtwar Nursery,182204,,10000,Staging ₹10k unverified,,,,,,,,,,,,,',
  'ITEM,STG-NB-10K-UNVERIFIED,,,,,,,,,,,,L1,CHANDLER,10,1000,,,,,,,,,,',
  'PAYMENT,STG-NB-10K-UNVERIFIED,,,,,,,,,,,,,,,,,,P1,2026-12-11,1000,UPI,STGUTR100001,,Reported only (must stay unconfirmed)',
  'ORDER,STG-NB-10K-SPLIT,2026-12-11 10:15,WIN-2026-27,Fixture 5pct+5pct,fixture2@example.com,9000000002,SELF_PICKUP,Kishtwar Nursery,182204,,10000,Staging 5%+5% split payments,,,,,,,,,,,,,',
  'ITEM,STG-NB-10K-SPLIT,,,,,,,,,,,,L1,CHANDLER,10,1000,,,,,,,,,,',
  'PAYMENT,STG-NB-10K-SPLIT,,,,,,,,,,,,,,,,,,P1,2026-12-11,500,UPI,STGUTR100002A,,First 5% (500)',
  'PAYMENT,STG-NB-10K-SPLIT,,,,,,,,,,,,,,,,,,P2,2026-12-11,500,BANK_TRANSFER,STGUTR100002B,,Second 5% (500)',
  'ORDER,STG-NB-NOEMAIL,2026-12-11 10:30,WIN-2026-27,Fixture No Email,,9000000003,SELF_PICKUP,Kishtwar Nursery,182204,,10000,Staff-managed customer without email,,,,,,,,,,,,,',
  'ITEM,STG-NB-NOEMAIL,,,,,,,,,,,,L1,CHANDLER,10,1000,,,,,,,,,,',
  'ORDER,STG-NB-EXPIRED,2026-11-01 10:30,WIN-2026-27,Fixture Expired Hold,fixture4@example.com,9000000004,SELF_PICKUP,Kishtwar Nursery,182204,,10000,Historical expired hold goes to review,,,,,,,,,,,,,',
  'ITEM,STG-NB-EXPIRED,,,,,,,,,,,,L1,CHANDLER,10,1000,,,,,,,,,,',
].join('\n');

export function AdminImportsPage() {
  const [importMode, setImportMode] = useState<'NOTEBOOK_ORDERS' | 'HISTORICAL_BOOKINGS'>('NOTEBOOK_ORDERS');
  const [file, setFile] = useState<File | null>(null);
  const [job, setJob] = useState<{
    id: string;
    importType?: string;
    totalRows: number;
    validRows: number;
    errorRows: number;
    duplicateSkips?: number;
    totalReportedPaise?: string;
    ordersPreview?: NotebookOrderPreview[];
    errors: Array<{ rowNumber: number; orderRef?: string; field: string; message: string }>;
  } | null>(null);
  const [receipt, setReceipt] = useState<ImportReceipt | null>(null);
  const [reviewedErrors, setReviewedErrors] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const downloadCsv = (filename: string, content: string) => {
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleStage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setErr('Please choose a CSV file first.');
      return;
    }
    setBusy(true);
    setErr('');
    setMsg('');
    setReceipt(null);
    setReviewedErrors(false);
    try {
      const base64Data = await new Promise<string>((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result ?? '').split(',')[1] ?? '');
        r.readAsDataURL(file);
      });
      const res = await apiFetch<NonNullable<typeof job>>('/admin/imports/stage', {
        method: 'POST',
        body: JSON.stringify({ importType: importMode, filename: file.name, base64Data }),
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
      const res = await apiFetch<ImportReceipt>(`/admin/imports/${job.id}/confirm`, { method: 'POST' });
      setReceipt(res);
      if (importMode === 'NOTEBOOK_ORDERS') {
        setMsg(
          `Committed ${res.importedOrders ?? res.processedRows} notebook orders (${res.reportedPaymentsCount ?? 0} reported payments queued for verification). No automatic emails sent.`,
        );
      } else {
        setMsg(`Imported ${res.processedRows} historical records without altering current-season inventory.`);
      }
      setJob(null);
      setFile(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to confirm import.');
    } finally {
      setBusy(false);
    }
  };

  const canConfirm = Boolean(job && job.validRows > 0 && (job.errorRows === 0 || reviewedErrors));

  return (
    <div className="space-y-5 max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
          <FileSpreadsheet className="w-6 h-6 text-[#14452B]" /> CSV Imports
        </h1>
        <div className="flex gap-2 text-xs">
          {(
            [
              ['NOTEBOOK_ORDERS', 'Notebook Orders'],
              ['HISTORICAL_BOOKINGS', 'Historical Archive'],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              onClick={() => {
                setImportMode(mode);
                setJob(null);
                setReceipt(null);
                setErr('');
                setMsg('');
              }}
              className={`px-3.5 py-1.5 rounded-full font-semibold border ${
                importMode === mode ? 'bg-[#14452B] text-white border-[#14452B]' : 'bg-white border-stone-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-sm font-semibold">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-sm font-semibold">{err}</div>}

      {receipt && importMode === 'NOTEBOOK_ORDERS' && (
        <div className="bg-white rounded-2xl border border-emerald-300 p-5 space-y-2 text-xs">
          <p className="font-bold text-sm text-[#14452B]">Notebook Import Receipt</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#F6F4EC] p-3 rounded-xl">
            <div><span className="text-[#17231C]/60">Imported Orders</span><p className="font-bold text-sm">{receipt.importedOrders ?? 0}</p></div>
            <div><span className="text-[#17231C]/60">Skipped Duplicates</span><p className="font-bold text-sm">{receipt.skippedDuplicates ?? 0}</p></div>
            <div><span className="text-[#17231C]/60">Needs Review (Hold/Stock)</span><p className="font-bold text-sm text-amber-800">{receipt.needsReviewCount ?? 0}</p></div>
            <div><span className="text-[#17231C]/60">Reported Payments Queued</span><p className="font-bold text-sm text-[#14452B]">{receipt.reportedPaymentsCount ?? 0}</p></div>
          </div>
          <p className="text-[#17231C]/75">
            Next step: Authorized staff must verify reported payments in <strong>Payments</strong> before any booking is confirmed, and invite customers to claim accounts explicitly.
          </p>
        </div>
      )}

      <form onSubmit={handleStage} className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-3">
          {importMode === 'NOTEBOOK_ORDERS' ? (
            <div className="space-y-1 text-xs text-[#17231C]/75 max-w-2xl">
              <p className="font-bold text-sm text-[#14452B]">Notebook Orders CSV (ORDER, ITEM, PAYMENT rows grouped by NotebookOrderRef)</p>
              <p>
                Turns paper-notebook orders into real bookings without double-counting money or stock. Imported payments start as <strong>Reported / needs verification</strong> and never auto-confirm or send customer emails.
              </p>
            </div>
          ) : (
            <p className="text-xs text-[#17231C]/75">
              Upload a UTF-8 CSV file (columns: <code>customer_name,mobile,season,variety,quantity,amount</code>). Dry-run validation runs before any historical records are written.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {importMode === 'NOTEBOOK_ORDERS' ? (
              <>
                <button
                  type="button"
                  onClick={() => downloadCsv('kgn-notebook-orders-template.csv', NOTEBOOK_TEMPLATE_CSV)}
                  className="px-3 py-1.5 rounded-lg border border-[#14452B]/30 text-[#14452B] text-xs font-semibold hover:bg-[#E7F2EA]"
                >
                  Download template
                </button>
                <button
                  type="button"
                  onClick={() => downloadCsv('kgn-notebook-staging-fixtures.csv', NOTEBOOK_STAGING_FIXTURES_CSV)}
                  className="px-3 py-1.5 rounded-lg border border-stone-300 text-[#17231C] text-xs font-semibold hover:bg-stone-100"
                >
                  Download staging fixtures CSV
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() =>
                  downloadCsv(
                    'kgn-historical-import-template.csv',
                    'customer_name,mobile,season,variety,quantity,amount\nSample Grower,9876543210,Autumn 2025,Chandler,50,22500\n',
                  )
                }
                className="px-3 py-1.5 rounded-lg border border-[#14452B]/30 text-[#14452B] text-xs font-semibold hover:bg-[#E7F2EA]"
              >
                Download Sample CSV Template
              </button>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <input type="file" accept=".csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
          <button
            type="submit"
            disabled={busy}
            className="px-5 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold disabled:opacity-60"
          >
            {busy ? 'Validating...' : importMode === 'NOTEBOOK_ORDERS' ? 'Dry run' : 'Dry-Run Validate'}
          </button>
        </div>
      </form>

      {job && (
        <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-4 text-xs">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-[#F6F4EC] p-3 rounded-xl">
            <div><span className="text-[#17231C]/60">Total CSV Rows</span><p className="font-bold text-sm">{job.totalRows}</p></div>
            <div><span className="text-[#17231C]/60">{importMode === 'NOTEBOOK_ORDERS' ? 'Valid Orders' : 'Valid Rows'}</span><p className="font-bold text-sm text-emerald-800">{job.validRows}</p></div>
            <div><span className="text-[#17231C]/60">Errors / Conflicts</span><p className="font-bold text-sm text-red-700">{job.errorRows}</p></div>
            <div>
              <span className="text-[#17231C]/60">{importMode === 'NOTEBOOK_ORDERS' ? 'Duplicate Skips / Reported ₹' : 'Status'}</span>
              <p className="font-bold text-sm">
                {importMode === 'NOTEBOOK_ORDERS'
                  ? `${job.duplicateSkips ?? 0} skipped · ${formatInrFromPaise(job.totalReportedPaise || '0')}`
                  : 'Staged'}
              </p>
            </div>
          </div>

          {job.ordersPreview && job.ordersPreview.length > 0 && (
            <div className="overflow-x-auto border border-stone-200 rounded-xl">
              <table className="w-full text-left text-[11px]">
                <thead className="bg-[#F6F4EC] text-[#14452B] uppercase">
                  <tr>
                    <th className="p-2.5">Notebook Ref</th>
                    <th className="p-2.5">Customer &amp; Account Action</th>
                    <th className="p-2.5">Items &amp; Total</th>
                    <th className="p-2.5">Reported Payments</th>
                    <th className="p-2.5">Stock &amp; Status Preview</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-200">
                  {job.ordersPreview.map((op) => (
                    <tr key={op.notebookOrderRef}>
                      <td className="p-2.5 font-mono font-bold">
                        {op.notebookOrderRef}
                        <div className="text-[10px] font-normal text-[#17231C]/65">{op.originalOrderDateIst}</div>
                      </td>
                      <td className="p-2.5">
                        <p className="font-semibold">{op.customerName}</p>
                        <p className="text-[#17231C]/65">{op.email || 'No email'} · {op.mobile}</p>
                        <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-stone-100 font-semibold">
                          {op.customerAction}
                        </span>
                      </td>
                      <td className="p-2.5">
                        <p>{op.items.map((i) => `${i.quantity} ${i.varietyName}`).join(', ')}</p>
                        <p className="font-bold">{formatInrFromPaise(op.computedTotalPaise)} (10%: {formatInrFromPaise(op.requiredAdvancePaise)})</p>
                      </td>
                      <td className="p-2.5">
                        <p className="font-bold">{formatInrFromPaise(op.reportedPaymentPaise)} reported</p>
                        <p className="text-amber-800">₹0 verified until reviewed</p>
                      </td>
                      <td className="p-2.5">
                        <p className="font-semibold">{op.duplicateStatus === 'DUPLICATE_SKIP' ? 'DUPLICATE_SKIP' : op.stockEffect}</p>
                        <p className="text-[#17231C]/65">{op.expectedBookingStatus}</p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {job.errors.length > 0 && (
            <div className="space-y-2">
              <p className="font-bold text-red-800">Row-by-row Errors &amp; Duplicate/Conflict Reasons:</p>
              <ul className="text-red-700 list-disc pl-5 space-y-1 max-h-48 overflow-y-auto">
                {job.errors.map((e, idx) => (
                  <li key={`${e.rowNumber}-${e.field}-${idx}`}>
                    Row {e.rowNumber}{e.orderRef ? ` [${e.orderRef}]` : ''} ({e.field}): {e.message}
                  </li>
                ))}
              </ul>
              <label className="flex items-center gap-2 font-semibold text-[#17231C] pt-1">
                <input type="checkbox" checked={reviewedErrors} onChange={(e) => setReviewedErrors(e.target.checked)} />
                I have reviewed the row errors above and want to commit only the {job.validRows} valid records.
              </label>
            </div>
          )}

          <button
            type="button"
            disabled={!canConfirm || busy}
            onClick={handleConfirm}
            className="px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold disabled:opacity-50"
          >
            {busy ? 'Importing...' : importMode === 'NOTEBOOK_ORDERS' ? 'Commit valid batch' : 'Confirm import'}
          </button>
        </div>
      )}
    </div>
  );
}

function maskSensitiveJson(val: unknown): string {
  if (!val) return '—';
  const raw = JSON.stringify(val, null, 2);
  return raw.replace(/"(mobile|phone|accountNumber|upiId|email)"\s*:\s*"([^"]+)"/gi, (_, key, v) => {
    const s = String(v);
    const masked = s.length <= 4 ? '****' : `****${s.slice(-4)}`;
    return `"${key}": "${masked}"`;
  });
}

export function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<
    Array<{
      id: string;
      actorId?: string | null;
      action: string;
      entityType: string;
      entityId?: string | null;
      actorRole: string;
      oldValues?: unknown;
      newValues?: unknown;
      reason: string | null;
      createdAt: string;
    }>
  >([]);
  const [actorFilter, setActorFilter] = useState('');
  const [actionFilter, setActionFilter] = useState('');
  const [refFilter, setRefFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [selectedLog, setSelectedLog] = useState<(typeof logs)[0] | null>(null);

  useEffect(() => {
    apiFetch<typeof logs>(
      `/admin/audit-logs?actor=${encodeURIComponent(actorFilter)}&action=${encodeURIComponent(actionFilter)}&q=${encodeURIComponent(refFilter)}`,
    ).then(setLogs);
  }, [actorFilter, actionFilter, refFilter]);

  const visibleLogs = dateFilter ? logs.filter((l) => l.createdAt.slice(0, 10) === dateFilter) : logs;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-[#17231C] flex items-center gap-2">
          <ShieldAlert className="w-6 h-6 text-[#14452B]" /> Immutable Audit Logs (Read-Only)
        </h1>
        <p className="text-xs text-[#17231C]/65">
          Filter by actor, action, date, or booking/entity reference. Sensitive payment and contact fields are masked.
        </p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
        <input type="text" placeholder="Filter by actor / role..." value={actorFilter} onChange={(e) => setActorFilter(e.target.value)} className="px-3 py-2 rounded-xl bg-white border border-stone-200" />
        <input type="text" placeholder="Filter by action..." value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} className="px-3 py-2 rounded-xl bg-white border border-stone-200" />
        <input type="text" placeholder="Booking / entity ref..." value={refFilter} onChange={(e) => setRefFilter(e.target.value)} className="px-3 py-2 rounded-xl bg-white border border-stone-200" />
        <input type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} className="px-3 py-2 rounded-xl bg-white border border-stone-200" />
      </div>

      <div className="bg-white rounded-2xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase border-b border-stone-200">
            <tr>
              <th className="p-3.5">Time (IST)</th>
              <th className="p-3.5">Action</th>
              <th className="p-3.5">Entity / Ref</th>
              <th className="p-3.5">Actor Role</th>
              <th className="p-3.5">Reason</th>
              <th className="p-3.5 text-right">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {visibleLogs.length === 0 ? (
              <tr><td colSpan={6} className="p-8 text-center text-[#17231C]/60">No audit events match these filters.</td></tr>
            ) : (
              visibleLogs.map((l) => (
                <tr key={l.id} className="hover:bg-[#F6F4EC]/50">
                  <td className="p-3.5">{formatIstDateTime(l.createdAt)}</td>
                  <td className="p-3.5 font-bold">{l.action}</td>
                  <td className="p-3.5">{l.entityType} {l.entityId ? `(${l.entityId.slice(0, 8)}…)` : ''}</td>
                  <td className="p-3.5">{l.actorRole}</td>
                  <td className="p-3.5">{l.reason ?? '—'}</td>
                  <td className="p-3.5 text-right">
                    <button type="button" onClick={() => setSelectedLog(l)} className="px-2.5 py-1 rounded-lg border border-stone-300 font-semibold">
                      Inspect
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Modal open={Boolean(selectedLog)} onClose={() => setSelectedLog(null)} title={selectedLog ? `Audit Event — ${selectedLog.action}` : 'Audit Detail'}>
        {selectedLog && (
          <div className="space-y-3 text-xs">
            <p><strong>Time:</strong> {formatIstDateTime(selectedLog.createdAt)}</p>
            <p><strong>Actor:</strong> {selectedLog.actorId ?? '—'} ({selectedLog.actorRole})</p>
            <p><strong>Reason:</strong> {selectedLog.reason ?? '—'}</p>
            <div>
              <p className="font-bold mb-1">Before (Masked)</p>
              <pre className="p-2.5 rounded-lg bg-[#F6F4EC] overflow-x-auto text-[11px]">{maskSensitiveJson(selectedLog.oldValues)}</pre>
            </div>
            <div>
              <p className="font-bold mb-1">After (Masked)</p>
              <pre className="p-2.5 rounded-lg bg-[#F6F4EC] overflow-x-auto text-[11px]">{maskSensitiveJson(selectedLog.newValues)}</pre>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

import { refreshCompanyProfile } from '../../components/BrandLogo';
import { PaymentHelpCard } from '../../components/PaymentHelpCard';

export function AdminSettingsPage() {
  const [settingsTab, setSettingsTab] = useState<'PROFILE' | 'PAYMENT' | 'POLICIES' | 'LOCATIONS'>('PROFILE');
  const [form, setForm] = useState({
    legalName: 'Kishtwar Gold Nuts LLP',
    brandName: 'Kishtwar Gold Nuts',
    email: '',
    phone: '',
    address: '',
    gstin: '',
    logoUrl: '',
    supportPhone: '',
    supportEmail: '',
    supportHoursIst: 'Mon–Sat, 9:30 AM – 6:00 PM IST',
    grievanceOfficerName: '',
    grievanceContact: '',
  });
  const [payForm, setPayForm] = useState({ label: 'Primary Official Nursery Account', upiId: '', bankName: '', accountName: 'Kishtwar Gold Nuts LLP', accountNumber: '', ifscCode: '' });
  const [locations, setLocations] = useState<Array<{ id: string; code: string; name: string; district?: string; state?: string }>>([]);
  const [confirmPayOpen, setConfirmPayOpen] = useState(false);
  const [saved, setSaved] = useState('');
  const [logoError, setLogoError] = useState('');

  useEffect(() => {
    apiFetch<Array<{ id: string; code: string; name: string; district?: string; state?: string }>>('/admin/inventory/locations')
      .then(setLocations)
      .catch(() => {});
    apiFetch<{
      profile?: {
        legalName?: string;
        brandName?: string;
        email?: string;
        phone?: string;
        address?: string;
        gstin?: string;
        logoUrl?: string;
        supportPhone?: string;
        supportEmail?: string;
        supportHoursIst?: string;
        grievanceOfficerName?: string;
        grievanceContact?: string;
      };
      paymentAccounts?: Array<{ label?: string; upiId?: string; bankName?: string; accountName?: string; accountNumber?: string; ifscCode?: string }>;
    }>('/company', { cache: 'no-store' })
      .then((res) => {
        if (res?.profile) {
          setForm({
            legalName: res.profile.legalName || 'Kishtwar Gold Nuts LLP',
            brandName: res.profile.brandName || 'Kishtwar Gold Nuts',
            email: res.profile.email || '',
            phone: res.profile.phone || '',
            address: res.profile.address || '',
            gstin: res.profile.gstin || '',
            logoUrl: res.profile.logoUrl || '',
            supportPhone: res.profile.supportPhone || '',
            supportEmail: res.profile.supportEmail || '',
            supportHoursIst: res.profile.supportHoursIst || 'Mon–Sat, 9:30 AM – 6:00 PM IST',
            grievanceOfficerName: res.profile.grievanceOfficerName || '',
            grievanceContact: res.profile.grievanceContact || '',
          });
        }
        const acct = res?.paymentAccounts?.[0];
        if (acct) {
          setPayForm({
            label: acct.label || 'Primary Official Nursery Account',
            upiId: acct.upiId || '',
            bankName: acct.bankName || '',
            accountName: acct.accountName || 'Kishtwar Gold Nuts LLP',
            accountNumber: acct.accountNumber || '',
            ifscCode: acct.ifscCode || '',
          });
        }
      })
      .catch(() => {});
  }, []);

  const handleLogoFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    setLogoError('');
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 350 * 1024) {
      setLogoError('Logo image must be under 350 KB (or paste an https:// logo URL).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setForm((prev) => ({ ...prev, logoUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
  };

  const saveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    setLogoError('');
    setSaved('');
    try {
      await apiFetch('/admin/settings/company', { method: 'PUT', body: JSON.stringify(form) });
      await refreshCompanyProfile();
      setSaved('Business profile & brand logo saved across storefront, admin, receipts, and invoices.');
    } catch (err) {
      setLogoError(err instanceof Error ? err.message : 'Failed to save business profile.');
    }
  };

  const confirmSavePaymentAccount = async () => {
    setLogoError('');
    setSaved('');
    try {
      await apiFetch('/admin/settings/payment-account', { method: 'PUT', body: JSON.stringify(payForm) });
      await refreshCompanyProfile();
      setConfirmPayOpen(false);
      setSaved('Official UPI & Bank Account details updated and audited (masked).');
    } catch (err) {
      setConfirmPayOpen(false);
      setLogoError(err instanceof Error ? err.message : 'Failed to save payment account.');
    }
  };

  const maskedAcc = payForm.accountNumber.length > 4 ? `****${payForm.accountNumber.slice(-4)}` : '****';

  return (
    <div className="space-y-6 max-w-4xl">
      <h1 className="text-2xl font-bold text-[#17231C]">Settings</h1>
      {saved && <p className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold text-xs">{saved}</p>}

      <div className="flex flex-wrap gap-2 text-xs">
        {(
          [
            ['PROFILE', 'Business Profile'],
            ['PAYMENT', 'Payment Accounts'],
            ['POLICIES', 'Policies'],
            ['LOCATIONS', 'Nursery Locations'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSettingsTab(k)}
            className={`px-3.5 py-1.5 rounded-full font-semibold border ${
              settingsTab === k ? 'bg-[#14452B] text-white border-[#14452B]' : 'bg-white border-stone-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {settingsTab === 'PROFILE' && (
        <form onSubmit={saveCompany} className="bg-white rounded-2xl border border-stone-200 p-6 space-y-3.5 text-sm shadow-xs max-w-xl">
          <h2 className="font-bold text-[#14452B]">Business Profile</h2>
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
          <div className="space-y-2 pt-1">
            <label className="block text-xs font-bold text-[#17231C]/70">
              Official Brand Logo (Displayed in Header, Footer, Admin, Receipts &amp; Invoices)
            </label>
            <div className="flex items-center gap-3">
              {form.logoUrl ? (
                <img
                  src={form.logoUrl}
                  alt="Brand Logo Preview"
                  className="w-12 h-12 rounded-xl object-contain bg-[#F6F4EC] border border-stone-200 p-1 shrink-0"
                />
              ) : (
                <div className="w-12 h-12 rounded-xl bg-[#F6F4EC] border border-stone-200 flex items-center justify-center text-[10px] text-[#17231C]/50 shrink-0">
                  Default
                </div>
              )}
              <input
                value={form.logoUrl}
                onChange={(e) => setForm({ ...form, logoUrl: e.target.value })}
                placeholder="https://... or upload image below"
                className="flex-1 px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-xs"
              />
            </div>
            <div className="flex items-center gap-3 text-xs">
              <label className="inline-flex items-center px-3 py-1.5 rounded-lg bg-[#F6F4EC] border border-stone-300 font-semibold cursor-pointer hover:bg-stone-200">
                Upload Logo (PNG/JPG/SVG ≤ 350 KB)
                <input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={handleLogoFile} className="hidden" />
              </label>
              {form.logoUrl && (
                <button
                  type="button"
                  onClick={() => setForm({ ...form, logoUrl: '' })}
                  className="text-red-700 font-semibold hover:underline"
                >
                  Clear logo
                </button>
              )}
            </div>
            {logoError && <p className="text-xs text-red-700 font-semibold">{logoError}</p>}
          </div>

          <div className="pt-4 mt-4 border-t border-stone-200 space-y-3">
            <h3 className="font-bold text-[#14452B] text-xs uppercase tracking-wider">
              Payment &amp; Order Support (Single Source of Truth)
            </h3>
            <p className="text-[11px] text-[#17231C]/70">
              Published across Contact, Checkout, Payment Proof, Order Tracker, and Receipts. Changes are audited.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Verified Support Phone</label>
                <input value={form.supportPhone} onChange={(e) => setForm({ ...form, supportPhone: e.target.value })} placeholder="+91 ..." className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Verified Support Email</label>
                <input type="email" value={form.supportEmail} onChange={(e) => setForm({ ...form, supportEmail: e.target.value })} placeholder="support@..." className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Support Hours (IST)</label>
              <input value={form.supportHoursIst} onChange={(e) => setForm({ ...form, supportHoursIst: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Grievance Officer Name</label>
                <input value={form.grievanceOfficerName} onChange={(e) => setForm({ ...form, grievanceOfficerName: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
              </div>
              <div>
                <label className="block text-xs font-bold text-[#17231C]/70 mb-1">Grievance Contact (Email / Phone)</label>
                <input value={form.grievanceContact} onChange={(e) => setForm({ ...form, grievanceContact: e.target.value })} className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
              </div>
            </div>
            <div className="pt-2 space-y-1.5">
              <p className="text-[11px] font-bold text-[#17231C]/65">Customer-Facing Preview (Saved State)</p>
              <PaymentHelpCard compact />
            </div>
          </div>

          <button type="submit" className="px-5 py-2.5 rounded-xl bg-[#14452B] text-white font-bold text-xs hover:bg-[#0F3822]">
            Save &amp; Publish Business Profile
          </button>
        </form>
      )}

      {settingsTab === 'PAYMENT' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setConfirmPayOpen(true);
          }}
          className="bg-white rounded-2xl border border-stone-200 p-6 space-y-3.5 text-sm shadow-xs max-w-xl"
        >
          <h2 className="font-bold text-[#14452B]">Official UPI &amp; Bank Account</h2>
          <p className="text-xs text-amber-800 bg-amber-50 p-2.5 rounded-lg">
            Requires <code>payment_account:manage</code> permission &amp; MFA. Changes are audited with masked account numbers.
          </p>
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
      )}

      {settingsTab === 'POLICIES' && (
        <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-3 text-xs max-w-xl">
          <h2 className="font-bold text-sm text-[#14452B]">Published Booking &amp; Cancellation Policies</h2>
          <p className="text-[#17231C]/75">
            24-hour reservation hold, 10% verified advance confirmation, 100% verified payment + QC readiness required before handover.
          </p>
          <Link to="/policies" target="_blank" rel="noopener noreferrer" className="inline-block font-semibold text-[#14452B] underline">
            View Published Customer Policy Page →
          </Link>
        </div>
      )}

      {settingsTab === 'LOCATIONS' && (
        <div className="bg-white rounded-2xl border border-stone-200 p-6 space-y-3 text-xs max-w-2xl">
          <h2 className="font-bold text-sm text-[#14452B]">Nursery Locations ({locations.length})</h2>
          <div className="space-y-2">
            {locations.map((loc) => (
              <div key={loc.id} className="p-3 rounded-xl bg-[#F6F4EC] border border-stone-200 flex justify-between">
                <div>
                  <p className="font-bold">{loc.name}</p>
                  <p className="text-[#17231C]/65">{loc.district ?? 'Kishtwar'}, {loc.state ?? 'Jammu & Kashmir'}</p>
                </div>
                <span className="font-mono font-semibold text-[#14452B]">{loc.code}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      <Modal
        open={confirmPayOpen}
        onClose={() => setConfirmPayOpen(false)}
        title="Confirm Official Payment Account Change"
      >
        <div className="space-y-3 text-xs">
          <p>
            You are updating the official receiving account <strong>{payForm.label}</strong> (Account ending <strong>{maskedAcc}</strong>, UPI <strong>{payForm.upiId || '—'}</strong>).
          </p>
          <p className="text-[#17231C]/70">
            This immediately updates checkout payment instructions for all customers and writes a masked audit entry.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setConfirmPayOpen(false)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">Cancel</button>
            <button type="button" onClick={confirmSavePaymentAccount} className="px-4 py-2 rounded-xl bg-[#14452B] text-white font-bold">Confirm &amp; Audit Change</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
