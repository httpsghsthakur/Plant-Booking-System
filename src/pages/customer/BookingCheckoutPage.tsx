import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiFetch, formatInrFromPaise } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

interface Variety {
  id: string;
  name: string;
  unitPricePaise: string | null;
  availableQty: number;
  minBookingQty: number;
  maxBookingQty: number;
  currentSeasonId: string | null;
}

export function BookingCheckoutPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [varieties, setVarieties] = useState<Variety[]>([]);
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [deliveryPreference, setDeliveryPreference] = useState<'TRANSPORTER_DELIVERY' | 'SELF_PICKUP'>(
    'TRANSPORTER_DELIVERY'
  );
  const [acceptedPolicy, setAcceptedPolicy] = useState(false);
  const [address, setAddress] = useState({
    fullName: '',
    mobile: '',
    whatsapp: '',
    country: 'India',
    state: 'Jammu & Kashmir',
    district: 'Kishtwar',
    tehsil: '',
    villageCity: '',
    pincode: '',
    addressLine: '',
    orchardName: '',
  });
  const [remarks, setRemarks] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    apiFetch<Variety[]>('/plants').then((list) => {
      setVarieties(list);
      const pre = params.get('variety');
      if (pre) {
        const match = list.find((v) => v.id === pre);
        if (match) setSelected({ [match.id]: match.minBookingQty });
      }
    });
  }, [params]);

  const seasonId = varieties[0]?.currentSeasonId;

  const lineItems = varieties
    .filter((v) => (selected[v.id] ?? 0) > 0 && v.unitPricePaise)
    .map((v) => ({
      variety: v,
      quantity: selected[v.id] ?? 0,
      lineTotalPaise: BigInt(selected[v.id] ?? 0) * BigInt(v.unitPricePaise!),
    }));

  const totalPaise = lineItems.reduce((acc, l) => acc + l.lineTotalPaise, 0n);
  const requiredAdvancePaise = totalPaise > 0n ? (totalPaise * 10n + 99n) / 100n : 0n;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      navigate('/login');
      return;
    }
    if (!seasonId || lineItems.length === 0) {
      setError('Please select at least one plant variety and quantity.');
      return;
    }
    if (!acceptedPolicy) {
      setError('Please accept the booking and cancellation policy.');
      return;
    }

    setError('');
    setSubmitting(true);
    try {
      const booking = await apiFetch<{ id: string }>('/bookings', {
        method: 'POST',
        headers: {
          'Idempotency-Key': `checkout-${user.userId}-${Date.now()}`,
        },
        body: JSON.stringify({
          seasonId,
          deliveryPreference,
          deliveryAddressSnapshot: address,
          items: lineItems.map((l) => ({ plantVarietyId: l.variety.id, quantity: l.quantity })),
          remarks,
          acceptedPolicy: true,
        }),
      });
      navigate(`/booking/payment/${booking.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Booking creation failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10">
      <h1 className="text-2xl sm:text-3xl font-bold text-[#214B35] mb-6">Plant Pre-Booking Checkout</h1>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 space-y-6">
          {/* Step 1: Varieties */}
          <section className="bg-white rounded-xl border border-[#214B35]/15 p-5 space-y-4">
            <h2 className="font-bold text-lg text-[#214B35]">1. Select Walnut Varieties &amp; Quantity</h2>
            <div className="space-y-3">
              {varieties.map((v) => (
                <div key={v.id} className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-lg bg-[#F7F5EE]">
                  <div>
                    <p className="font-semibold text-sm">{v.name}</p>
                    <p className="text-xs text-[#17231C]/70">
                      {v.unitPricePaise ? formatInrFromPaise(v.unitPricePaise) : '—'} / plant •{' '}
                      {v.availableQty.toLocaleString()} available
                    </p>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={v.maxBookingQty}
                    value={selected[v.id] ?? 0}
                    onChange={(e) =>
                      setSelected({ ...selected, [v.id]: Math.max(0, Number(e.target.value) || 0) })
                    }
                    className="w-28 px-3 py-1.5 rounded-lg bg-white border border-[#214B35]/25 text-sm"
                  />
                </div>
              ))}
            </div>
          </section>

          {/* Step 2: Delivery Details */}
          <section className="bg-white rounded-xl border border-[#214B35]/15 p-5 space-y-4">
            <h2 className="font-bold text-lg text-[#214B35]">2. Customer &amp; Delivery Details</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <input
                required
                placeholder="Full Name"
                value={address.fullName}
                onChange={(e) => setAddress({ ...address, fullName: e.target.value })}
                className="px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
              <input
                required
                placeholder="Mobile Number"
                value={address.mobile}
                onChange={(e) => setAddress({ ...address, mobile: e.target.value })}
                className="px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
              <input
                required
                placeholder="State / UT"
                value={address.state}
                onChange={(e) => setAddress({ ...address, state: e.target.value })}
                className="px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
              <input
                required
                placeholder="District"
                value={address.district}
                onChange={(e) => setAddress({ ...address, district: e.target.value })}
                className="px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
              <input
                required
                placeholder="Tehsil"
                value={address.tehsil}
                onChange={(e) => setAddress({ ...address, tehsil: e.target.value })}
                className="px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
              <input
                required
                placeholder="Village / City"
                value={address.villageCity}
                onChange={(e) => setAddress({ ...address, villageCity: e.target.value })}
                className="px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
              <input
                required
                placeholder="PIN Code"
                value={address.pincode}
                onChange={(e) => setAddress({ ...address, pincode: e.target.value })}
                className="px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
              <input
                placeholder="Orchard / Farm Name (Optional)"
                value={address.orchardName}
                onChange={(e) => setAddress({ ...address, orchardName: e.target.value })}
                className="px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
              <input
                required
                placeholder="Complete Address"
                value={address.addressLine}
                onChange={(e) => setAddress({ ...address, addressLine: e.target.value })}
                className="sm:col-span-2 px-3 py-2 rounded-lg border border-[#214B35]/25"
              />
            </div>

            <div className="pt-2">
              <label className="block text-sm font-medium mb-1">Delivery Preference</label>
              <select
                value={deliveryPreference}
                onChange={(e) => setDeliveryPreference(e.target.value as 'TRANSPORTER_DELIVERY' | 'SELF_PICKUP')}
                className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm"
              >
                <option value="TRANSPORTER_DELIVERY">Transporter Delivery</option>
                <option value="SELF_PICKUP">Self-Pickup from Nursery</option>
              </select>
            </div>

            <textarea
              placeholder="Optional remarks"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm"
              rows={2}
            />
          </section>
        </div>

        {/* Summary Sidebar */}
        <div className="lg:col-span-5">
          <div className="bg-white rounded-xl border border-[#214B35]/15 p-6 space-y-4 sticky top-24">
            <h2 className="font-bold text-lg text-[#214B35]">Booking Summary</h2>
            {lineItems.length === 0 ? (
              <p className="text-sm text-[#17231C]/65">No plants selected yet.</p>
            ) : (
              <div className="space-y-2 text-sm">
                {lineItems.map((l) => (
                  <div key={l.variety.id} className="flex justify-between">
                    <span>
                      {l.variety.name} × {l.quantity}
                    </span>
                    <span className="font-medium">{formatInrFromPaise(l.lineTotalPaise)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="border-t border-[#214B35]/10 pt-3 space-y-1.5 text-sm">
              <div className="flex justify-between font-bold text-base">
                <span>Total Booking Value</span>
                <span>{formatInrFromPaise(totalPaise)}</span>
              </div>
              <div className="flex justify-between text-[#214B35] font-semibold">
                <span>Required Advance (10%)</span>
                <span>{formatInrFromPaise(requiredAdvancePaise)}</span>
              </div>
              <div className="flex justify-between text-[#17231C]/70">
                <span>Remaining Before Dispatch (90%)</span>
                <span>{formatInrFromPaise(totalPaise - requiredAdvancePaise)}</span>
              </div>
            </div>

            <label className="flex items-start gap-2 text-xs text-[#17231C]/80 pt-2">
              <input
                type="checkbox"
                checked={acceptedPolicy}
                onChange={(e) => setAcceptedPolicy(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                I accept the 24-hour unpaid reservation policy, 10% verified advance confirmation rule, and
                100% full-payment-before-dispatch requirement.
              </span>
            </label>

            {error && <div className="p-3 rounded-lg bg-red-50 text-red-800 text-xs">{error}</div>}

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 rounded-lg bg-[#214B35] text-white font-semibold hover:bg-[#1a3c2a] disabled:opacity-60"
            >
              {submitting ? 'Reserving Inventory...' : 'Reserve Plants & Proceed to Payment'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
