import React, { useEffect, useState } from 'react';
import { Eye, X } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';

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
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);

  const load = () => {
    setLoading(true);
    apiFetch<{ items: AdminBookingRow[] }>(`/admin/bookings?q=${encodeURIComponent(q)}`)
      .then((res) => setItems(res.items))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, [q]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-[#17231C]">Bookings Management</h1>
        <input
          type="search"
          placeholder="Search ref, customer, mobile..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="px-3.5 py-2 rounded-xl bg-white border border-stone-200 text-sm w-72"
        />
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
                  <td className="p-3">{b.bookingStatus}</td>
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
    </div>
  );
}
