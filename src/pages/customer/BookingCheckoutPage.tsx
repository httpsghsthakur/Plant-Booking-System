import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, ShieldCheck, Sprout } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';

interface Variety {
  id: string;
  name: string;
  varietyCode: string;
  unitPricePaise: string | null;
  availableQty: number;
  minBookingQty: number;
  maxBookingQty: number;
  currentSeasonId: string | null;
  currentSeasonName: string | null;
}

export function BookingCheckoutPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [varieties, setVarieties] = useState<Variety[]>([]);
  const [loadingVarieties, setLoadingVarieties] = useState(true);
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [deliveryPreference, setDeliveryPreference] = useState<'TRANSPORTER_DELIVERY' | 'SELF_PICKUP'>(
    'TRANSPORTER_DELIVERY'
  );
  const [acceptedPolicy, setAcceptedPolicy] = useState(false);
  const [address, setAddress] = useState({
    fullName: user?.fullName ?? '',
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
    apiFetch<Variety[]>('/plants')
      .then((list) => {
        setVarieties(list);
        const pre = params.get('variety');
        if (pre) {
          const match = list.find((v) => v.id === pre);
          if (match) setSelected({ [match.id]: match.minBookingQty });
        }
      })
      .catch(() => setVarieties([]))
      .finally(() => setLoadingVarieties(false));
  }, [params]);

  const seasonId = varieties[0]?.currentSeasonId;
  const seasonName = varieties[0]?.currentSeasonName;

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
      navigate('/login?redirect=/booking/checkout');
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
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#14452B]">
            {seasonName ?? 'Seasonal Pre-Booking'}
          </p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#17231C]">Plant Pre-Booking Checkout</h1>
        </div>
        <div className="flex items-center gap-2 text-xs font-semibold text-[#14452B] bg-[#E7F2EA] px-3.5 py-2 rounded-xl">
          <ShieldCheck className="w-4 h-4" />
          <span>24-Hour Inventory Reservation • 10% Advance</span>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 space-y-6">
          {/* Step 1: Varieties */}
          <section className="bg-white rounded-2xl border border-stone-200/90 p-6 shadow-xs space-y-4">
            <h2 className="font-bold text-lg text-[#17231C] flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#14452B] text-white text-xs flex items-center justify-center font-bold">
                1
              </span>
              Select Walnut Varieties &amp; Quantity
            </h2>

            {loadingVarieties ? (
              <div className="h-24 rounded-xl bg-stone-100 animate-pulse" />
            ) : varieties.length === 0 ? (
              <div className="p-6 rounded-xl bg-[#F6F4EC] text-center space-y-2 border border-stone-200">
                <Sprout className="w-6 h-6 mx-auto text-[#14452B]" />
                <p className="text-sm font-semibold">No Open Season Varieties Available</p>
                <p className="text-xs text-[#17231C]/65">
                  An administrator must open a season and configure variety inventory before public bookings can be placed.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {varieties.map((v) => {
                  const qty = selected[v.id] ?? 0;
                  return (
                    <div
                      key={v.id}
                      className={`p-4 rounded-xl border transition-colors ${
                        qty > 0
                          ? 'bg-[#E7F2EA]/50 border-[#14452B]/40'
                          : 'bg-[#F6F4EC] border-stone-200/80'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <p className="font-bold text-sm text-[#17231C]">{v.name}</p>
                          <p className="text-xs text-[#17231C]/70 tabular-nums">
                            {v.unitPricePaise ? formatInrFromPaise(v.unitPricePaise) : '—'} / plant •{' '}
                            {v.availableQty.toLocaleString()} available (min {v.minBookingQty})
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min={0}
                            max={v.maxBookingQty}
                            value={qty}
                            onChange={(e) =>
                              setSelected({ ...selected, [v.id]: Math.max(0, Number(e.target.value) || 0) })
                            }
                            className="w-28 px-3 py-2 rounded-xl bg-white border border-stone-300 text-sm font-semibold text-center tabular-nums"
                          />
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5 mt-2.5">
                        {[0, 50, 100, 250, 500].map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            onClick={() => setSelected({ ...selected, [v.id]: preset })}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                              qty === preset
                                ? 'bg-[#14452B] text-white'
                                : 'bg-white border border-stone-200 text-[#17231C]/75 hover:bg-stone-50'
                            }`}
                          >
                            {preset === 0 ? 'Clear' : `${preset} plants`}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Step 2: Delivery Details */}
          <section className="bg-white rounded-2xl border border-stone-200/90 p-6 shadow-xs space-y-4">
            <h2 className="font-bold text-lg text-[#17231C] flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#14452B] text-white text-xs flex items-center justify-center font-bold">
                2
              </span>
              Customer &amp; Delivery Details
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
              <div>
                <label className="block text-xs font-semibold text-[#17231C]/75 mb-1">Full Name *</label>
                <input
                  required
                  placeholder="Your full name"
                  value={address.fullName}
                  onChange={(e) => setAddress({ ...address, fullName: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#17231C]/75 mb-1">Mobile Number *</label>
                <input
                  required
                  placeholder="10-digit mobile number"
                  value={address.mobile}
                  onChange={(e) => setAddress({ ...address, mobile: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#17231C]/75 mb-1">State / UT *</label>
                <input
                  required
                  value={address.state}
                  onChange={(e) => setAddress({ ...address, state: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#17231C]/75 mb-1">District *</label>
                <input
                  required
                  value={address.district}
                  onChange={(e) => setAddress({ ...address, district: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#17231C]/75 mb-1">Tehsil *</label>
                <input
                  required
                  placeholder="e.g. Kishtwar"
                  value={address.tehsil}
                  onChange={(e) => setAddress({ ...address, tehsil: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#17231C]/75 mb-1">Village / City *</label>
                <input
                  required
                  placeholder="Village or town name"
                  value={address.villageCity}
                  onChange={(e) => setAddress({ ...address, villageCity: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#17231C]/75 mb-1">PIN Code *</label>
                <input
                  required
                  placeholder="e.g. 182204"
                  value={address.pincode}
                  onChange={(e) => setAddress({ ...address, pincode: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#17231C]/75 mb-1">Orchard Name (Optional)</label>
                <input
                  placeholder="Optional"
                  value={address.orchardName}
                  onChange={(e) => setAddress({ ...address, orchardName: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-[#17231C]/75 mb-1">Complete Address *</label>
                <input
                  required
                  placeholder="House/landmark, street, post office"
                  value={address.addressLine}
                  onChange={(e) => setAddress({ ...address, addressLine: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#14452B]"
                />
              </div>
            </div>

            <div className="pt-1">
              <label className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
                Delivery Preference
              </label>
              <select
                value={deliveryPreference}
                onChange={(e) => setDeliveryPreference(e.target.value as 'TRANSPORTER_DELIVERY' | 'SELF_PICKUP')}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm font-medium"
              >
                <option value="TRANSPORTER_DELIVERY">Transporter Delivery</option>
                <option value="SELF_PICKUP">Self-Pickup from Nursery</option>
              </select>
            </div>

            <textarea
              placeholder="Optional remarks or delivery instructions"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm"
              rows={2}
            />
          </section>
        </div>

        {/* Summary Sidebar */}
        <div className="lg:col-span-5">
          <div className="bg-white rounded-2xl border border-stone-200/90 p-6 shadow-sm space-y-5 sticky top-24">
            <h2 className="font-bold text-lg text-[#17231C] border-b border-stone-200 pb-3">Booking Summary</h2>
            {lineItems.length === 0 ? (
              <p className="text-sm text-[#17231C]/60 py-2">Select plant quantities on the left to calculate totals.</p>
            ) : (
              <div className="space-y-2.5 text-sm">
                {lineItems.map((l) => (
                  <div key={l.variety.id} className="flex justify-between">
                    <span className="text-[#17231C]/80">
                      {l.variety.name} × <strong>{l.quantity}</strong>
                    </span>
                    <span className="font-bold tabular-nums">{formatInrFromPaise(l.lineTotalPaise)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="bg-[#F6F4EC] rounded-xl p-4 space-y-2 text-sm border border-stone-200/70">
              <div className="flex justify-between font-extrabold text-base text-[#17231C]">
                <span>Total Booking Value</span>
                <span className="tabular-nums">{formatInrFromPaise(totalPaise)}</span>
              </div>
              <div className="flex justify-between text-[#14452B] font-bold">
                <span>Required Advance (10%)</span>
                <span className="tabular-nums">{formatInrFromPaise(requiredAdvancePaise)}</span>
              </div>
              <div className="flex justify-between text-xs text-[#17231C]/70 pt-1 border-t border-stone-200">
                <span>Remaining Before Dispatch (90%)</span>
                <span className="tabular-nums">{formatInrFromPaise(totalPaise - requiredAdvancePaise)}</span>
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#17231C]/80 cursor-pointer">
              <input
                type="checkbox"
                checked={acceptedPolicy}
                onChange={(e) => setAcceptedPolicy(e.target.checked)}
                className="mt-0.5 accent-[#14452B]"
              />
              <span>
                I accept the 24-hour unpaid reservation policy, 10% verified advance confirmation rule, and
                100% full-payment-before-dispatch requirement.
              </span>
            </label>

            {error && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs">{error}</div>}

            <button
              type="submit"
              disabled={submitting || lineItems.length === 0}
              className="w-full py-3.5 rounded-xl bg-[#14452B] text-white font-bold text-sm hover:bg-[#0F3822] disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{submitting ? 'Reserving Inventory...' : 'Reserve Plants & Proceed to Payment'}</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
