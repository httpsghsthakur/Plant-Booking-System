import React, { useEffect, useState } from 'react';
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
        <h1 className="text-2xl font-bold text-[#214B35]">Bookings Management</h1>
        <input
          type="search"
          placeholder="Search ref, customer, mobile..."
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="px-3 py-2 rounded-lg bg-white border border-[#214B35]/20 text-sm w-72"
        />
      </div>

      <div className="bg-white rounded-xl border border-[#214B35]/15 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#F7F5EE] text-[#214B35] uppercase">
            <tr>
              <th className="p-3">Reference</th>
              <th className="p-3">Customer</th>
              <th className="p-3">Season</th>
              <th className="p-3">Plants</th>
              <th className="p-3">Total</th>
              <th className="p-3">Booking</th>
              <th className="p-3">Payment</th>
              <th className="p-3">Fulfilment</th>
              <th className="p-3">Source</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#214B35]/10">
            {loading ? (
              <tr><td colSpan={9} className="p-4">Loading...</td></tr>
            ) : items.length === 0 ? (
              <tr><td colSpan={9} className="p-4">No bookings found.</td></tr>
            ) : (
              items.map((b) => (
                <tr key={b.id} className="hover:bg-[#F7F5EE]/60">
                  <td className="p-3 font-semibold text-[#214B35]">{b.publicReference}</td>
                  <td className="p-3">
                    <div className="font-medium">{b.customer.fullName}</div>
                    <div className="text-[#17231C]/60">{b.customer.mobile}</div>
                  </td>
                  <td className="p-3">{b.season.name}</td>
                  <td className="p-3">{b.items.reduce((s, i) => s + i.quantity, 0)}</td>
                  <td className="p-3 font-semibold">{formatInrFromPaise(b.totalPaise)}</td>
                  <td className="p-3">{b.bookingStatus}</td>
                  <td className="p-3">{b.paymentStatus}</td>
                  <td className="p-3">{b.fulfilmentStatus}</td>
                  <td className="p-3">{b.bookingSource}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
