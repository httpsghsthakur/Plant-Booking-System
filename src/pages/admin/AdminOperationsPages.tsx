import React, { useEffect, useState } from 'react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';

export function AdminInventoryPage() {
  const [balances, setBalances] = useState<
    Array<{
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
    }>
  >([]);

  const load = () => apiFetch<typeof balances>('/admin/inventory').then(setBalances);
  useEffect(() => {
    load();
  }, []);

  const adjust = async (id: string, adjustmentType: 'ADD_PHYSICAL' | 'MORTALITY' | 'DAMAGE') => {
    const qtyStr = window.prompt(`Enter quantity for ${adjustmentType}:`);
    const reason = window.prompt('Enter reason:');
    if (!qtyStr || !reason) return;
    await apiFetch('/admin/inventory/adjustments', {
      method: 'POST',
      body: JSON.stringify({ inventoryBalanceId: id, adjustmentType, quantity: Number(qtyStr), reason }),
    });
    load();
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-[#214B35]">Nursery Inventory Balances</h1>
      <div className="bg-white rounded-xl border border-[#214B35]/15 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F7F5EE] text-[#214B35] uppercase">
            <tr>
              <th className="p-3">Variety</th>
              <th className="p-3">Location / Season</th>
              <th className="p-3">Physical</th>
              <th className="p-3">Quality Approved</th>
              <th className="p-3">Reserved (24h)</th>
              <th className="p-3">Allocated</th>
              <th className="p-3">Dispatched</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#214B35]/10">
            {balances.map((b) => (
              <tr key={b.id}>
                <td className="p-3 font-semibold">{b.plantVariety.name}</td>
                <td className="p-3">{b.nurseryLocation.name} • {b.season.name}</td>
                <td className="p-3">{b.physicalQty.toLocaleString()}</td>
                <td className="p-3">{b.qualityApprovedQty.toLocaleString()}</td>
                <td className="p-3 text-amber-800">{b.reservedQty.toLocaleString()}</td>
                <td className="p-3 text-[#214B35] font-semibold">{b.allocatedQty.toLocaleString()}</td>
                <td className="p-3">{b.dispatchedQty.toLocaleString()}</td>
                <td className="p-3 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => adjust(b.id, 'ADD_PHYSICAL')}
                    className="px-2 py-1 rounded bg-[#214B35] text-white"
                  >
                    + Stock
                  </button>
                  <button
                    type="button"
                    onClick={() => adjust(b.id, 'MORTALITY')}
                    className="px-2 py-1 rounded border border-red-300 text-red-700"
                  >
                    Mortality
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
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
      <h1 className="text-2xl font-bold text-[#214B35]">Dispatch &amp; Fulfilment Gate</h1>
      <p className="text-xs text-[#17231C]/75">
        System enforces: Booking CONFIRMED + 100% Payment Verified + Plants READY + Physical Stock Available.
      </p>
      {msg && <div className="p-3 rounded-lg bg-emerald-50 text-emerald-800 text-sm">{msg}</div>}
      {err && <div className="p-3 rounded-lg bg-red-50 text-red-800 text-sm">{err}</div>}
      <div className="bg-white rounded-xl border border-[#214B35]/15 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F7F5EE] text-[#214B35] uppercase">
            <tr>
              <th className="p-3">Booking</th>
              <th className="p-3">Customer</th>
              <th className="p-3">Payment Status</th>
              <th className="p-3">Fulfilment</th>
              <th className="p-3">Total</th>
              <th className="p-3">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#214B35]/10">
            {bookings.map((b) => (
              <tr key={b.id}>
                <td className="p-3 font-semibold">{b.publicReference}</td>
                <td className="p-3">{b.customer.fullName}</td>
                <td className="p-3 font-semibold">{b.paymentStatus}</td>
                <td className="p-3">{b.fulfilmentStatus}</td>
                <td className="p-3">{formatInrFromPaise(b.totalPaise)}</td>
                <td className="p-3">
                  {b.fulfilmentStatus === 'NOT_STARTED' && (
                    <button
                      type="button"
                      onClick={() => markReady(b.id)}
                      className="px-3 py-1 rounded bg-[#214B35] text-white font-medium"
                    >
                      Mark Plants Ready
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminRefundsPage() {
  const [refunds, setRefunds] = useState<
    Array<{
      id: string;
      publicReference: string;
      status: string;
      requestedAmountPaise: string;
      reason: string;
      booking: { publicReference: string; customer: { fullName: string } };
    }>
  >([]);

  const load = () => apiFetch<typeof refunds>('/admin/refunds').then(setRefunds);
  useEffect(() => {
    load();
  }, []);

  const decide = async (id: string, decision: 'APPROVE' | 'REJECT') => {
    const decisionReason = window.prompt(`Reason to ${decision}:`);
    if (!decisionReason) return;
    await apiFetch(`/admin/refunds/${id}/decide`, {
      method: 'POST',
      body: JSON.stringify({ decision, decisionReason }),
    });
    load();
  };

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold text-[#214B35]">Cancellations &amp; Refunds</h1>
      <div className="space-y-3">
        {refunds.map((r) => (
          <div key={r.id} className="bg-white rounded-xl border border-[#214B35]/15 p-4 flex flex-wrap justify-between gap-4 text-sm">
            <div>
              <p className="font-bold text-[#214B35]">
                {r.publicReference} — {r.booking.publicReference} ({r.booking.customer.fullName})
              </p>
              <p className="text-xs text-[#17231C]/75">Reason: {r.reason}</p>
              <p className="text-xs font-semibold mt-1">
                Status: {r.status} • Requested: {formatInrFromPaise(r.requestedAmountPaise)}
              </p>
            </div>
            {r.status === 'REQUESTED' && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => decide(r.id, 'APPROVE')}
                  className="px-3 py-1.5 rounded bg-[#214B35] text-white text-xs font-semibold"
                >
                  Approve Cancellation
                </button>
                <button
                  type="button"
                  onClick={() => decide(r.id, 'REJECT')}
                  className="px-3 py-1.5 rounded border border-red-300 text-red-700 text-xs font-semibold"
                >
                  Reject
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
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
      <h1 className="text-2xl font-bold text-[#214B35]">Customer CRM</h1>
      <div className="bg-white rounded-xl border border-[#214B35]/15 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F7F5EE] text-[#214B35] uppercase">
            <tr>
              <th className="p-3">Customer ID</th>
              <th className="p-3">Name</th>
              <th className="p-3">Mobile</th>
              <th className="p-3">Category</th>
              <th className="p-3">Bookings</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#214B35]/10">
            {customers.map((c) => (
              <tr key={c.id}>
                <td className="p-3 font-semibold">{c.publicReference}</td>
                <td className="p-3">{c.fullName}</td>
                <td className="p-3">{c.mobile}</td>
                <td className="p-3">{c.category}</td>
                <td className="p-3">{c._count.bookings}</td>
              </tr>
            ))}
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
      <h1 className="text-2xl font-bold text-[#214B35]">Bulk CSV / Excel Import Wizard</h1>
      {msg && <div className="p-3 rounded-lg bg-emerald-50 text-emerald-800 text-sm">{msg}</div>}
      <form onSubmit={handleStage} className="bg-white rounded-xl border border-[#214B35]/15 p-6 space-y-4">
        <p className="text-xs text-[#17231C]/75">
          Upload CSV or XLSX. Dry-run validation runs before any database records are created.
        </p>
        <input type="file" accept=".csv,.xlsx" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
        <button type="submit" className="px-4 py-2 rounded-lg bg-[#214B35] text-white text-xs font-semibold">
          Upload &amp; Dry-Run Validate
        </button>
      </form>
      {job && (
        <div className="bg-white rounded-xl border border-[#214B35]/15 p-6 space-y-3 text-sm">
          <p className="font-bold">
            Validation Preview: {job.validRows} valid / {job.errorRows} errors (Total: {job.totalRows})
          </p>
          {job.validRows > 0 && (
            <button
              type="button"
              onClick={handleConfirm}
              className="px-4 py-2 rounded-lg bg-[#214B35] text-white text-xs font-semibold"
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
      <h1 className="text-2xl font-bold text-[#214B35]">Immutable Audit Logs</h1>
      <div className="bg-white rounded-xl border border-[#214B35]/15 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F7F5EE] text-[#214B35] uppercase">
            <tr>
              <th className="p-3">Time</th>
              <th className="p-3">Action</th>
              <th className="p-3">Entity</th>
              <th className="p-3">Actor Role</th>
              <th className="p-3">Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#214B35]/10">
            {logs.map((l) => (
              <tr key={l.id}>
                <td className="p-3">{new Date(l.createdAt).toLocaleString('en-IN')}</td>
                <td className="p-3 font-semibold">{l.action}</td>
                <td className="p-3">{l.entityType}</td>
                <td className="p-3">{l.actorRole}</td>
                <td className="p-3">{l.reason ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminSettingsPage() {
  const [form, setForm] = useState({ legalName: 'Kishtwar Gold Nuts LLP', brandName: 'Kishtwar Gold Nuts', email: '', phone: '', address: '', gstin: '' });
  const [saved, setSaved] = useState(false);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/admin/settings/company', { method: 'PUT', body: JSON.stringify(form) });
    setSaved(true);
  };

  return (
    <div className="space-y-5 max-w-xl">
      <h1 className="text-2xl font-bold text-[#214B35]">Company &amp; Statutory Settings</h1>
      <form onSubmit={save} className="bg-white rounded-xl border border-[#214B35]/15 p-6 space-y-3 text-sm">
        {saved && <p className="text-emerald-800 font-semibold">Settings saved.</p>}
        <input required placeholder="Legal Name" value={form.legalName} onChange={(e) => setForm({ ...form, legalName: e.target.value })} className="w-full px-3 py-2 rounded border" />
        <input required placeholder="Brand Name" value={form.brandName} onChange={(e) => setForm({ ...form, brandName: e.target.value })} className="w-full px-3 py-2 rounded border" />
        <input required type="email" placeholder="Official Email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full px-3 py-2 rounded border" />
        <input required placeholder="Official Phone" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full px-3 py-2 rounded border" />
        <input required placeholder="Nursery Address" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full px-3 py-2 rounded border" />
        <input placeholder="GSTIN (Optional)" value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value })} className="w-full px-3 py-2 rounded border" />
        <button type="submit" className="px-4 py-2 rounded-lg bg-[#214B35] text-white font-semibold">Save Settings</button>
      </form>
    </div>
  );
}
