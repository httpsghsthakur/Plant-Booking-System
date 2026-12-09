import React, { useEffect, useState } from 'react';
import { Eye, Plus, X } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';
import { Modal } from '../../components/Modal';

interface AdminBookingRow {
  id: string;
  publicReference: string;
  bookingSource: string;
  bookingStatus: string;
  paymentStatus: string;
  fulfilmentStatus: string;
  totalPaise: string;
  createdAt: string;
  customer: { fullName: string; mobile: string; publicReference: string };
  season: { name: string };
  items: Array<{ quantity: number }>;
}

export function AdminBookingsPage() {
  const [items, setItems] = useState<AdminBookingRow[]>([]);
  const [selected, setSelected] = useState<AdminBookingRow | null>(null);
  const [showManual, setShowManual] = useState(false);
  const [customers, setCustomers] = useState<Array<{ id: string; fullName: string; mobile: string }>>([]);
  const [seasons, setSeasons] = useState<Array<{ id: string; name: string }>>([]);
  const [varieties, setVarieties] = useState<Array<{ id: string; name: string }>>([]);
  const [manualForm, setManualForm] = useState({
    customerId: '',
    seasonId: '',
    plantVarietyId: '',
    quantity: 50,
    bookingSource: 'TELEPHONE',
    deliveryPreference: 'TRANSPORTER_DELIVERY',
    remarks: '',
  });
  const [manualErr, setManualErr] = useState('');
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ fullName: '', mobile: '', email: '' });
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  const handleCreateCustomer = async () => {
    if (!newCustomer.fullName.trim() || !newCustomer.mobile.trim()) {
      setManualErr('Customer full name and mobile number are required.');
      return;
    }
    setManualErr('');
    setSavingCustomer(true);
    try {
      const created = await apiFetch<{ id: string; publicReference: string }>('/admin/customers', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newCustomer.fullName.trim(),
          mobile: newCustomer.mobile.trim(),
          email: newCustomer.email.trim() || null,
        }),
      });
      const added = {
        id: created.id,
        fullName: newCustomer.fullName.trim(),
        mobile: newCustomer.mobile.trim(),
      };
      setCustomers((prev) => [added, ...prev]);
      setManualForm((prev) => ({ ...prev, customerId: created.id }));
      setNewCustomer({ fullName: '', mobile: '', email: '' });
      setShowNewCustomer(false);
    } catch (err) {
      setManualErr(err instanceof Error ? err.message : 'Failed to add new customer.');
    } finally {
      setSavingCustomer(false);
    }
  };

  const load = () => {
    setLoading(true);
    apiFetch<{ items: AdminBookingRow[] }>(`/admin/bookings?q=${encodeURIComponent(q)}`)
      .then((res) => setItems(res.items))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [q]);

  const openManualModal = async () => {
    setManualErr('');
    setShowManual(true);
    const [cList, sList, vList] = await Promise.all([
      apiFetch<Array<{ id: string; fullName: string; mobile: string }>>('/admin/customers'),
      apiFetch<Array<{ id: string; name: string }>>('/admin/seasons'),
      apiFetch<Array<{ id: string; name: string }>>('/admin/varieties'),
    ]);
    setCustomers(cList);
    setSeasons(sList);
    setVarieties(vList);
    setManualForm((prev) => ({
      ...prev,
      customerId: cList[0]?.id ?? '',
      seasonId: sList[0]?.id ?? '',
      plantVarietyId: vList[0]?.id ?? '',
    }));
  };

  const submitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualErr('');
    try {
      await apiFetch('/admin/bookings', {
        method: 'POST',
        body: JSON.stringify(manualForm),
      });
      setShowManual(false);
      load();
    } catch (err) {
      setManualErr(err instanceof Error ? err.message : 'Failed to create manual booking');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-[#17231C]">Bookings Management</h1>
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="search"
            placeholder="Search ref, customer, mobile..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-white border border-stone-200 text-sm w-64"
          />
          <button
            type="button"
            onClick={openManualModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
          >
            <Plus className="w-4 h-4" /> Create Manual Booking
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-stone-200 overflow-x-auto shadow-xs">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase">
            <tr>
              <th className="p-3">Reference</th>
              <th className="p-3">Customer</th>
              <th className="p-3">Season</th>
              <th className="p-3">Plants</th>
              <th className="p-3">Total</th>
              <th className="p-3">Booking</th>
              <th className="p-3">Payment</th>
              <th className="p-3">Fulfilment</th>
              <th className="p-3 text-right">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200/70">
            {loading ? (
              <tr><td colSpan={9} className="p-4">Loading...</td></tr>
            ) : items.length === 0 ? (
              <tr><td colSpan={9} className="p-4">No bookings found.</td></tr>
            ) : (
              items.map((b) => (
                <tr key={b.id} className="hover:bg-[#F6F4EC]/60">
                  <td className="p-3 font-bold text-[#14452B]">{b.publicReference}</td>
                  <td className="p-3">
                    <div className="font-medium">{b.customer.fullName}</div>
                    <div className="text-[#17231C]/60">{b.customer.mobile}</div>
                  </td>
                  <td className="p-3">{b.season.name}</td>
                  <td className="p-3 tabular-nums">{b.items.reduce((s, i) => s + Number(i.quantity || 0), 0)}</td>
                  <td className="p-3 font-semibold tabular-nums">{formatInrFromPaise(b.totalPaise)}</td>
                  <td className="p-3">
                    <span>{b.bookingStatus}</span>
                    {b.bookingStatus === 'CONFIRMED' && b.paymentStatus === 'UNPAID' && (
                      <span className="ml-1.5 inline-block px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-bold">
                        Audit Mismatch
                      </span>
                    )}
                  </td>
                  <td className="p-3">{b.paymentStatus}</td>
                  <td className="p-3">{b.fulfilmentStatus}</td>
                  <td className="p-3 text-right">
                    <button
                      type="button"
                      onClick={() => setSelected(b)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F6F4EC] border border-stone-200 font-semibold hover:bg-stone-200/70"
                    >
                      <Eye className="w-3.5 h-3.5" /> View
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selected && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-xl text-sm">
            <div className="flex items-center justify-between border-b border-stone-200 pb-3">
              <h2 className="font-bold text-lg text-[#14452B]">{selected.publicReference}</h2>
              <button type="button" onClick={() => setSelected(null)} className="p-1 rounded hover:bg-stone-100">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs bg-[#F6F4EC] p-4 rounded-xl">
              <div><p className="text-[#17231C]/60">Customer</p><p className="font-bold">{selected.customer.fullName}</p></div>
              <div><p className="text-[#17231C]/60">Mobile</p><p className="font-semibold">{selected.customer.mobile}</p></div>
              <div><p className="text-[#17231C]/60">Season</p><p className="font-semibold">{selected.season.name}</p></div>
              <div><p className="text-[#17231C]/60">Total Value</p><p className="font-bold">{formatInrFromPaise(selected.totalPaise)}</p></div>
              <div><p className="text-[#17231C]/60">Booking Status</p><p className="font-semibold">{selected.bookingStatus}</p></div>
              <div><p className="text-[#17231C]/60">Payment Status</p><p className="font-semibold">{selected.paymentStatus}</p></div>
              <div><p className="text-[#17231C]/60">Fulfilment Status</p><p className="font-semibold">{selected.fulfilmentStatus}</p></div>
              <div><p className="text-[#17231C]/60">Source</p><p className="font-semibold">{selected.bookingSource}</p></div>
            </div>
          </div>
        </div>
      )}

      <Modal open={showManual} onClose={() => setShowManual(false)} title="Create Manual / Phone / Farm-Visit Booking">
        <form onSubmit={submitManual} className="space-y-3.5 text-xs">
          {manualErr && <div className="p-2.5 rounded-lg bg-red-50 text-red-800">{manualErr}</div>}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="manual-customer-select" className="font-semibold">
                Customer
              </label>
              <button
                type="button"
                onClick={() => setShowNewCustomer((v) => !v)}
                className="text-[11px] font-bold text-[#14452B] hover:underline"
              >
                {showNewCustomer ? 'Cancel New Customer' : '+ Add New Customer'}
              </button>
            </div>
            {showNewCustomer ? (
              <div className="p-3 rounded-xl bg-[#F6F4EC] border border-[#14452B]/25 space-y-2.5">
                <p className="font-bold text-[#14452B]">New Customer Details</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Full Name *"
                    value={newCustomer.fullName}
                    onChange={(e) => setNewCustomer((c) => ({ ...c, fullName: e.target.value }))}
                    className="px-3 py-2 rounded-lg bg-white border border-stone-200"
                  />
                  <input
                    type="tel"
                    inputMode="tel"
                    placeholder="Mobile Number *"
                    value={newCustomer.mobile}
                    onChange={(e) => setNewCustomer((c) => ({ ...c, mobile: e.target.value }))}
                    className="px-3 py-2 rounded-lg bg-white border border-stone-200"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="email"
                    placeholder="Email (optional)"
                    value={newCustomer.email}
                    onChange={(e) => setNewCustomer((c) => ({ ...c, email: e.target.value }))}
                    className="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-white border border-stone-200"
                  />
                  <button
                    type="button"
                    disabled={savingCustomer}
                    onClick={handleCreateCustomer}
                    className="px-3.5 py-2 rounded-lg bg-[#14452B] text-white font-bold hover:bg-[#0F3822] disabled:opacity-60"
                  >
                    {savingCustomer ? 'Saving...' : 'Save & Select'}
                  </button>
                </div>
              </div>
            ) : (
              <select
                id="manual-customer-select"
                required
                value={manualForm.customerId}
                onChange={(e) => setManualForm({ ...manualForm, customerId: e.target.value })}
                className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} ({c.mobile})
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Season</label>
              <select required value={manualForm.seasonId} onChange={(e) => setManualForm({ ...manualForm, seasonId: e.target.value })} className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200">
                {seasons.map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Plant Variety</label>
              <select required value={manualForm.plantVarietyId} onChange={(e) => setManualForm({ ...manualForm, plantVarietyId: e.target.value })} className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200">
                {varieties.map((v) => (
                  <option key={v.id} value={v.id}>{v.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold mb-1">Quantity</label>
              <input required type="number" min={1} value={manualForm.quantity} onChange={(e) => setManualForm({ ...manualForm, quantity: Number(e.target.value) })} className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200" />
            </div>
            <div>
              <label className="block font-semibold mb-1">Source</label>
              <select value={manualForm.bookingSource} onChange={(e) => setManualForm({ ...manualForm, bookingSource: e.target.value })} className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200">
                <option value="TELEPHONE">Telephone</option>
                <option value="WHATSAPP">WhatsApp</option>
                <option value="FARM_VISIT">Farm Visit</option>
                <option value="ADMIN_MANUAL">Admin Manual</option>
                <option value="OFFLINE">Offline</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Delivery</label>
              <select value={manualForm.deliveryPreference} onChange={(e) => setManualForm({ ...manualForm, deliveryPreference: e.target.value })} className="w-full px-3 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200">
                <option value="TRANSPORTER_DELIVERY">Transporter</option>
                <option value="SELF_PICKUP">Self-Pickup</option>
              </select>
            </div>
          </div>
          <textarea placeholder="Remarks (optional)" value={manualForm.remarks} onChange={(e) => setManualForm({ ...manualForm, remarks: e.target.value })} className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200" rows={2} />
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setShowManual(false)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">Cancel</button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">Reserve &amp; Create Booking</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
