import { copy } from '../../i18n/copy';
import { BookingProgress, HoldClock } from '../../components/BookingProgress';
import { Retry } from '../../components/Feedback';
import { PlantImage } from '../../components/PlantImage';
import { PaymentAccountInfo, UpiPaymentDetailsCard } from '../../components/UpiPaymentDetailsCard';
import { PaymentHelpCard } from '../../components/PaymentHelpCard';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertCircle, CheckCircle2, MapPin, ShieldCheck, Sprout } from 'lucide-react';
import { apiFetch, formatInrFromPaise, invalidateApiCache } from '../../lib/api';
import {
  formatOfferPrice,
  getSeasonBadge,
  getUnbookableMessage,
  isVarietyBookable,
} from '../../lib/availability';
import { useAuth } from '../../context/AuthContext';

interface Variety {
  id: string;
  name: string;
  nameHi: string;
  varietyCode: string;
  unitPricePaise: string | null;
  availableQty: number;
  imageUrl?: string | null;
  minBookingQty: number;
  maxBookingQty: number;
  currentSeasonId: string | null;
  currentSeasonName: string | null;
  currentSeasonStatus?: string | null;
  bookable?: boolean;
  unbookableReason?: string | null;
}

interface PolicyMeta {
  id: string;
  versionCode: string;
  title: string;
}

export function BookingCheckoutPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [step, setStep] = useState(0);
  const [failed, setFailed] = useState(false);
  const draftKey = 'kgn:selection:' + user?.userId;
  const [varieties, setVarieties] = useState<Variety[]>([]);
  const [policyMeta, setPolicyMeta] = useState<PolicyMeta | null>(null);
  const [policyLoading, setPolicyLoading] = useState(true);
  const [loadingVarieties, setLoadingVarieties] = useState(true);
  const [selected, setSelected] = useState<Record<string, number>>({});
  const [deliveryPreference, setDeliveryPreference] = useState<'TRANSPORTER_DELIVERY' | 'SELF_PICKUP'>(
    'TRANSPORTER_DELIVERY',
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
  const [paymentAccount, setPaymentAccount] = useState<PaymentAccountInfo | null>(null);
  const [createdBooking, setCreatedBooking] = useState<{
    id: string;
    publicReference?: string;
    reservationExpiresAt?: string;
    requiredAdvancePaise?: string;
  } | null>(null);

  useEffect(() => {
    apiFetch<PolicyMeta | null>('/policies/current', { cache: 'no-store' })
      .then(setPolicyMeta)
      .catch(() => setPolicyMeta(null))
      .finally(() => setPolicyLoading(false));
    apiFetch<{ paymentAccounts?: PaymentAccountInfo[] }>('/company', { cache: 'no-store' })
      .then((comp) => setPaymentAccount(comp?.paymentAccounts?.[0] ?? null))
      .catch(() => setPaymentAccount(null));
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingVarieties(true);
    apiFetch<Variety[]>('/plants', { cache: 'no-store' })
      .then((list) => {
        if (!active) return;
        setVarieties(list);
        try {
          const saved = JSON.parse(sessionStorage.getItem(draftKey) || 'null');
          if (saved?.season === list[0]?.currentSeasonId && !params.has('variety')) {
            setSelected(
              Object.fromEntries(
                list
                  .filter(isVarietyBookable)
                  .map((v) => [v.id, Number.isSafeInteger(saved.items[v.id]) ? saved.items[v.id] : 0]),
              ),
            );
          }
        } catch {
          /* Storage can be unavailable */
        }
        const pre = params.get('variety');
        if (pre) {
          const match = list.find((v) => v.id === pre);
          if (match && isVarietyBookable(match)) {
            const requested = Number(params.get('qty'));
            const initialQty =
              Number.isSafeInteger(requested) &&
              requested >= match.minBookingQty &&
              requested <= Math.min(match.availableQty, match.maxBookingQty)
                ? requested
                : match.minBookingQty;
            setSelected({ [match.id]: initialQty });
          }
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoadingVarieties(false);
      });
    return () => {
      active = false;
    };
  }, [params, draftKey]);
  useEffect(() => {
    if (loadingVarieties || createdBooking || !varieties.length) return;
    try {
      sessionStorage.setItem(
        draftKey,
        JSON.stringify({ season: varieties[0]?.currentSeasonId, items: selected }),
      );
    } catch {
      /* Optional draft */
    }
  }, [loadingVarieties, createdBooking, draftKey, varieties, selected]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step, createdBooking]);

  const seasonId = varieties[0]?.currentSeasonId ?? null;
  const seasonName = varieties[0]?.currentSeasonName ?? null;
  const seasonStatus = varieties[0]?.currentSeasonStatus ?? null;
  const seasonBadge = getSeasonBadge(seasonStatus);
  const isHi = i18n.language === 'hi';

  const validationErrors: Record<string, string> = {};
  for (const v of varieties) {
    const qty = selected[v.id] ?? 0;
    if (qty <= 0) continue;
    if (!isVarietyBookable(v)) {
      validationErrors[v.id] = getUnbookableMessage(v) ?? 'Variety is not currently bookable.';
    } else {
      const effectiveMax = Math.min(v.maxBookingQty, v.availableQty);
      if (qty < v.minBookingQty) {
        validationErrors[v.id] = isHi
          ? `न्यूनतम ${v.minBookingQty} पौधे चुनें।`
          : `Minimum booking is ${v.minBookingQty} plants.`;
      } else if (qty > v.availableQty) {
        validationErrors[v.id] = isHi
          ? `अभी केवल ${v.availableQty} पौधे उपलब्ध हैं।`
          : `Only ${v.availableQty.toLocaleString()} plants available right now.`;
      } else if (qty > effectiveMax) {
        validationErrors[v.id] = isHi
          ? `अधिकतम ${effectiveMax} पौधे चुनें।`
          : `Maximum allowed per booking is ${effectiveMax.toLocaleString()} plants.`;
      }
    }
  }

  const lineItems = varieties
    .filter((v) => isVarietyBookable(v) && (selected[v.id] ?? 0) > 0 && !validationErrors[v.id])
    .map((v) => ({
      variety: v,
      quantity: selected[v.id] ?? 0,
      lineTotalPaise: BigInt(selected[v.id] ?? 0) * BigInt(v.unitPricePaise!),
    }));

  const hasValidationError = Object.keys(validationErrors).length > 0;
  const totalPaise = lineItems.reduce((acc, l) => acc + l.lineTotalPaise, 0n);
  const requiredAdvancePaise = totalPaise > 0n ? (totalPaise * 10n + 99n) / 100n : 0n;

  const getReserveBlockReason = (): string | null => {
    if (seasonStatus !== 'OPEN') return seasonBadge.label;
    if (hasValidationError) return Object.values(validationErrors)[0] ?? t('checkout.selectPrompt');
    if (lineItems.length === 0)
      return copy(
        'Enter a valid plant quantity for at least one bookable variety.',
        'कम से कम एक उपलब्ध किस्म की सही संख्या भरें।',
      );
    if (policyLoading) return copy('Loading policy…', 'नीति लोड हो रही है…');
    if (!acceptedPolicy)
      return copy(
        'Please accept the booking & cancellation policy before reserving.',
        'आरक्षण से पहले बुकिंग और रद्द करने की नीति स्वीकार करें।',
      );
    return null;
  };
  const reserveBlockReason = getReserveBlockReason();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (step < 2) {
      if (!lineItems.length || hasValidationError) return;
      setStep(step + 1);
      return;
    }
    if (!user) {
      navigate('/login?redirect=/booking/checkout');
      return;
    }
    if (reserveBlockReason || !seasonId) {
      setError(reserveBlockReason ?? t('checkout.selectPrompt'));
      return;
    }

    const payloadAddress =
      deliveryPreference === 'SELF_PICKUP'
        ? {
            fullName: address.fullName.trim(),
            mobile: address.mobile.trim(),
            whatsapp: address.whatsapp.trim(),
            country: 'India',
            state: 'Jammu & Kashmir',
            district: 'Kishtwar',
            tehsil: 'Kishtwar',
            villageCity: 'Nursery Self-Pickup',
            pincode: '182204',
            addressLine: 'Self-Pickup from Kishtwar Gold Nuts LLP Nursery',
            orchardName: address.orchardName.trim(),
          }
        : address;

    setError('');
    setSubmitting(true);
    try {
      const booking = await apiFetch<{ id: string; publicReference?: string; requiredAdvancePaise?: string }>(
        '/bookings',
        {
          method: 'POST',
          headers: {
            'Idempotency-Key': `checkout-${user.userId}-${Date.now()}`,
          },
          body: JSON.stringify({
            seasonId,
            deliveryPreference,
            deliveryAddressSnapshot: payloadAddress,
            items: lineItems.map((l) => ({ plantVarietyId: l.variety.id, quantity: l.quantity })),
            remarks,
            acceptedPolicy: true,
            policyVersionId: policyMeta?.id ?? null,
            policyVersionCode: policyMeta?.versionCode ?? null,
          }),
        },
      );
      setCreatedBooking(booking);
      try {
        sessionStorage.removeItem(draftKey);
      } catch {
        /* Optional draft */
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Booking creation failed';
      if (msg.includes('policy has been updated') || msg.includes('POLICY_VERSION_CHANGED')) {
        invalidateApiCache('/policies/current');
        const freshPol = await apiFetch<PolicyMeta | null>('/policies/current').catch(() => null);
        if (freshPol) setPolicyMeta(freshPol);
        setAcceptedPolicy(false);
      }
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  if (failed) return <Retry />;
  if (createdBooking) {
    const advToPay = createdBooking.requiredAdvancePaise
      ? BigInt(createdBooking.requiredAdvancePaise)
      : requiredAdvancePaise;
    return (
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
        <BookingProgress step={3} />
        {createdBooking.reservationExpiresAt && <HoldClock expires={createdBooking.reservationExpiresAt} />}
        <div className="bg-white rounded-2xl border border-[#D4E2D8] p-6 space-y-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="inline-block px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold">
                {isHi ? '24 घंटे का आरक्षण · 10% अग्रिम बाकी' : '24-hour hold · Awaiting 10% advance'}
              </span>
              <h1 className="font-display text-2xl font-bold text-[#14452B] mt-2">
                {isHi ? 'अग्रिम भुगतान करें' : 'Pay your advance'}
              </h1>
            </div>
            {createdBooking.publicReference && (
              <span className="font-mono font-bold text-sm px-3 py-1.5 rounded-xl bg-[#F6F4EC] border border-stone-200">
                {createdBooking.publicReference}
              </span>
            )}
          </div>
          <p className="text-xs text-[#17231C]/75">
            {isHi
              ? 'यूपीआई या बैंक से भुगतान करें। सत्यापन के बाद ही बुकिंग पक्की होगी।'
              : 'Transfer the advance by UPI or bank. Booking is confirmed after manual verification.'}{' '}
            <strong>{formatInrFromPaise(advToPay)}</strong>
          </p>

          <UpiPaymentDetailsCard
            account={paymentAccount}
            amountPaise={advToPay}
            bookingReference={createdBooking.publicReference}
            title={t('payment.officialDetails')}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            <Link
              to={`/account/bookings/${createdBooking.id}`}
              className="px-4 py-2.5 rounded-xl border border-stone-300 text-xs font-semibold text-[#17231C] hover:bg-stone-50"
            >
              {t('payment.viewStatus')}
            </Link>
            <button
              type="button"
              onClick={() => navigate(`/booking/payment/${createdBooking.id}`)}
              className="px-6 py-3 rounded-xl bg-[#123B26] text-white font-bold text-sm hover:bg-[#0B2618] transition-colors"
            >
              {isHi ? 'भुगतान का प्रमाण अपलोड करें' : 'Upload payment proof'} →
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#14452B]">
            {seasonName ?? t('hero.prebooking')}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#17231C]">
            {t('checkout.title')}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 text-xs font-bold px-3.5 py-2 rounded-xl border ${
              seasonBadge.tone === 'open'
                ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                : 'bg-amber-50 text-amber-900 border-amber-200'
            }`}
          >
            {seasonBadge.label}
          </span>
          <div className="flex items-center gap-2 text-xs font-semibold text-[#14452B] bg-[#E7F2EA] px-3.5 py-2 rounded-xl">
            <ShieldCheck className="w-4 h-4" />
            <span>{t('checkout.badge')}</span>
          </div>
        </div>
      </div>

      <BookingProgress step={step} />
      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 space-y-6">
          <fieldset
            hidden={step !== 0}
            disabled={step !== 0}
            className="kgn-card rounded-2xl p-6 space-y-4 min-w-0"
          >
            <h2 className="font-bold text-lg text-[#17231C] flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#123B26] text-white text-xs flex items-center justify-center font-bold">
                1
              </span>
              {t('checkout.step1')}
            </h2>

            {loadingVarieties ? (
              <div className="h-24 rounded-xl bg-stone-100 animate-pulse" />
            ) : varieties.length === 0 ? (
              <div className="p-6 rounded-xl bg-[#F6F3EA] text-center space-y-2 border border-[#E2DDD0]">
                <Sprout className="w-6 h-6 mx-auto text-[#123B26]" />
                <p className="text-sm font-semibold">{t('home.noVarieties')}</p>
              </div>
            ) : (
              <div className="space-y-3">
                {varieties.map((v) => {
                  const qty = selected[v.id] ?? 0;
                  const bookable = isVarietyBookable(v);
                  const unbookableMsg = getUnbookableMessage(v);
                  const rowError = validationErrors[v.id];
                  const effectiveMax = Math.min(v.maxBookingQty, v.availableQty);
                  const inputId = `qty-${v.id}`;

                  return (
                    <div
                      key={v.id}
                      className={`p-4 rounded-xl border transition-colors ${
                        !bookable
                          ? 'bg-stone-100/80 border-stone-200 opacity-85'
                          : qty > 0
                            ? 'bg-[#E7F2EA]/50 border-[#123B26]/40'
                            : 'bg-[#F6F3EA] border-[#E2DDD0]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex items-center gap-3">
                          {v.imageUrl && (
                            <PlantImage
                              src={v.imageUrl}
                              alt={isHi ? v.nameHi : v.name}
                              className="w-12 h-12 rounded-xl object-cover border border-[#DAD3C5] shrink-0"
                            />
                          )}
                          <div className="space-y-0.5">
                            <label htmlFor={inputId} className="font-bold text-sm text-[#17231C] block">
                              {isHi ? v.nameHi : v.name}
                            </label>
                            <p className="text-xs text-[#17231C]/75 tabular-nums">
                              <span className="font-semibold text-[#123B26]">
                                {formatOfferPrice(v.unitPricePaise)}
                              </span>{' '}
                              / {t('home.perPlant')} •{' '}
                              {bookable
                                ? `${v.availableQty.toLocaleString()} ${t('home.available')}`
                                : getSeasonBadge(v.currentSeasonStatus).label}
                            </p>
                            {bookable && (
                              <p className="text-[11px] text-[#17231C]/60 tabular-nums">
                                {copy('Min:', 'न्यूनतम')} {v.minBookingQty} {copy('• Max:', '• अधिकतम')}{' '}
                                {effectiveMax.toLocaleString()} {copy('plants', 'पौधे')}
                              </p>
                            )}
                          </div>
                        </div>
                        <input
                          id={inputId}
                          type="number"
                          min={0}
                          max={bookable ? effectiveMax : 0}
                          disabled={!bookable}
                          aria-label={isHi ? `${v.nameHi || v.name} की संख्या` : `Quantity for ${v.name}`}
                          value={bookable ? qty : 0}
                          onChange={(e) =>
                            setSelected({
                              ...selected,
                              [v.id]: Math.max(0, Math.floor(Number(e.target.value) || 0)),
                            })
                          }
                          className="w-28 px-3 py-2 rounded-xl bg-white border border-stone-300 text-sm font-semibold text-center tabular-nums disabled:bg-stone-200 disabled:text-stone-500 disabled:cursor-not-allowed"
                        />
                      </div>

                      {unbookableMsg && (
                        <p className="mt-2.5 text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5 flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{unbookableMsg}</span>
                        </p>
                      )}

                      {rowError && <p className="mt-2 text-xs font-semibold text-red-700">{rowError}</p>}

                      {bookable && (
                        <div className="flex flex-wrap gap-1.5 mt-2.5">
                          {[0, v.minBookingQty, 50, 100, 250]
                            .filter(
                              (preset, idx, arr) => arr.indexOf(preset) === idx && preset <= effectiveMax,
                            )
                            .map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setSelected({ ...selected, [v.id]: preset })}
                                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                                  qty === preset
                                    ? 'bg-[#123B26] text-white'
                                    : 'bg-white border border-stone-200 text-[#17231C]/75 hover:bg-stone-50'
                                }`}
                              >
                                {preset === 0
                                  ? t('checkout.clear')
                                  : `${preset} ${t('checkout.plantsLabel')}`}
                              </button>
                            ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </fieldset>
          <fieldset
            hidden={step !== 1}
            disabled={step !== 1}
            className="kgn-card rounded-2xl p-6 space-y-5 min-w-0"
          >
            <h2 className="font-bold text-lg text-[#17231C] flex items-center gap-2">
              <span className="w-6 h-6 rounded-full bg-[#123B26] text-white text-xs flex items-center justify-center font-bold">
                2
              </span>
              {t('checkout.step2')}
            </h2>

            <div>
              <label
                htmlFor="checkout-delivery-pref"
                className="block text-xs font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
              >
                {t('checkout.deliveryPref')}
              </label>
              <select
                id="checkout-delivery-pref"
                value={deliveryPreference}
                onChange={(e) =>
                  setDeliveryPreference(e.target.value as 'TRANSPORTER_DELIVERY' | 'SELF_PICKUP')
                }
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm font-medium focus:outline-none focus:ring-2 focus:ring-[#123B26]"
              >
                <option value="TRANSPORTER_DELIVERY">{t('checkout.transporter')}</option>
                <option value="SELF_PICKUP">{t('checkout.selfPickup')}</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm">
              <div>
                <label
                  htmlFor="checkout-fullname"
                  className="block text-xs font-semibold text-[#17231C]/75 mb-1"
                >
                  {t('checkout.fullName')}
                </label>
                <input
                  id="checkout-fullname"
                  minLength={2}
                  autoComplete="name"
                  required
                  value={address.fullName}
                  onChange={(e) => setAddress({ ...address, fullName: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                />
              </div>
              <div>
                <label
                  htmlFor="checkout-mobile"
                  className="block text-xs font-semibold text-[#17231C]/75 mb-1"
                >
                  {t('checkout.mobile')}
                </label>
                <input
                  id="checkout-mobile"
                  minLength={8}
                  maxLength={20}
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  required
                  value={address.mobile}
                  onChange={(e) => setAddress({ ...address, mobile: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                />
              </div>
              <div>
                <label
                  htmlFor="checkout-orchard"
                  className="block text-xs font-semibold text-[#17231C]/75 mb-1"
                >
                  {t('checkout.orchard')} {copy('(Optional)', '(वैकल्पिक)')}
                </label>
                <input
                  id="checkout-orchard"
                  value={address.orchardName}
                  onChange={(e) => setAddress({ ...address, orchardName: e.target.value })}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                />
              </div>
            </div>

            {deliveryPreference === 'SELF_PICKUP' ? (
              <div className="p-4 rounded-xl bg-[#EBF2ED] border border-[#D4E2D8] text-xs text-[#123B26] flex items-start gap-2.5">
                <MapPin className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">{copy('Nursery Self-Pickup Selected', 'नर्सरी से स्वयं लें')}</p>
                  <p className="text-[#17231C]/75 mt-0.5">
                    {copy(
                      'You will collect your plants directly from Kishtwar Gold Nuts LLP Nursery once your booking is fully paid and plants are marked ready for pickup.',
                      'पूरा भुगतान सत्यापित होने और पौधे तैयार होने पर अनुमति लेकर नर्सरी से पौधे लें।',
                    )}
                  </p>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-sm pt-2 border-t border-[#E5E0D3]">
                <p className="sm:col-span-2 text-xs font-bold uppercase tracking-wider text-[#5C3D24]">
                  {copy('Transporter Delivery Address', 'परिवहन का पता')}
                </p>
                <div>
                  <label
                    htmlFor="checkout-state"
                    className="block text-xs font-semibold text-[#17231C]/75 mb-1"
                  >
                    {t('checkout.state')}
                  </label>
                  <input
                    id="checkout-state"
                    autoComplete="address-level1"
                    required
                    value={address.state}
                    onChange={(e) => setAddress({ ...address, state: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="checkout-district"
                    className="block text-xs font-semibold text-[#17231C]/75 mb-1"
                  >
                    {t('checkout.district')}
                  </label>
                  <input
                    id="checkout-district"
                    autoComplete="address-level2"
                    required
                    value={address.district}
                    onChange={(e) => setAddress({ ...address, district: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="checkout-tehsil"
                    className="block text-xs font-semibold text-[#17231C]/75 mb-1"
                  >
                    {t('checkout.tehsil')}
                  </label>
                  <input
                    id="checkout-tehsil"
                    required
                    value={address.tehsil}
                    onChange={(e) => setAddress({ ...address, tehsil: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="checkout-village"
                    className="block text-xs font-semibold text-[#17231C]/75 mb-1"
                  >
                    {t('checkout.village')}
                  </label>
                  <input
                    id="checkout-village"
                    required
                    value={address.villageCity}
                    onChange={(e) => setAddress({ ...address, villageCity: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="checkout-pincode"
                    className="block text-xs font-semibold text-[#17231C]/75 mb-1"
                  >
                    {t('checkout.pincode')}
                  </label>
                  <input
                    id="checkout-pincode"
                    pattern="[0-9]{6}"
                    type="text"
                    inputMode="numeric"
                    autoComplete="postal-code"
                    maxLength={10}
                    required
                    value={address.pincode}
                    onChange={(e) => setAddress({ ...address, pincode: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label
                    htmlFor="checkout-address-line"
                    className="block text-xs font-semibold text-[#17231C]/75 mb-1"
                  >
                    {t('checkout.address')}
                  </label>
                  <input
                    id="checkout-address-line"
                    minLength={4}
                    autoComplete="street-address"
                    required
                    value={address.addressLine}
                    onChange={(e) => setAddress({ ...address, addressLine: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                  />
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="checkout-remarks"
                className="block text-xs font-semibold text-[#17231C]/75 mb-1"
              >
                {copy('Order Notes (Optional)', 'ऑर्डर के निर्देश (वैकल्पिक)')}
              </label>
              <textarea
                id="checkout-remarks"
                maxLength={500}
                placeholder={t('checkout.remarksPlaceholder')}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
                rows={2}
              />
            </div>
          </fieldset>
          {step === 2 && (
            <section className="kgn-card rounded-xl p-6 space-y-3">
              <h2 className="font-bold text-xl">{isHi ? 'बुकिंग की समीक्षा' : 'Review your booking'}</h2>
              <p>
                {address.fullName} · {address.mobile}
              </p>
              <p>
                {deliveryPreference === 'SELF_PICKUP'
                  ? isHi
                    ? 'नर्सरी से लें'
                    : 'Nursery pickup'
                  : [
                      address.addressLine,
                      address.villageCity,
                      address.tehsil,
                      address.district,
                      address.state,
                      address.pincode,
                    ].join(', ')}
              </p>
              <p>{remarks}</p>
              <button
                type="button"
                className="underline"
                onClick={() => {
                  setAcceptedPolicy(false);
                  setStep(0);
                }}
              >
                {isHi ? 'पौधे बदलें' : 'Edit plants'}
              </button>
            </section>
          )}
        </div>

        <div className="lg:col-span-5">
          <div className="kgn-card rounded-2xl p-6 space-y-5 lg:sticky lg:top-24 order-summary">
            <h2 className="font-bold text-lg text-[#17231C] border-b border-[#E5E0D3] pb-3">
              {t('checkout.summaryTitle')}
            </h2>
            {lineItems.length === 0 ? (
              <p className="text-sm text-[#17231C]/60 py-2">
                {seasonStatus !== 'OPEN' ? seasonBadge.label : t('checkout.selectPrompt')}
              </p>
            ) : (
              <div className="space-y-2.5 text-sm">
                {lineItems.map((l) => (
                  <div key={l.variety.id} className="flex justify-between">
                    <span className="text-[#17231C]/80">
                      {isHi ? l.variety.nameHi : l.variety.name} × <strong>{l.quantity}</strong>
                    </span>
                    <span className="font-bold tabular-nums">{formatInrFromPaise(l.lineTotalPaise)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="bg-[#F6F3EA] rounded-xl p-4 space-y-2 text-sm border border-[#E2DDD0]">
              <div className="flex justify-between font-semibold text-sm text-[#17231C]">
                <span>{copy('Plant Subtotal', 'पौधों की कुल राशि')}</span>
                <span className="tabular-nums">{totalPaise > 0n ? formatInrFromPaise(totalPaise) : '—'}</span>
              </div>
              <div className="flex justify-between text-xs text-[#17231C]/80">
                <span>{copy('Delivery Charge', 'परिवहन शुल्क')}</span>
                <span className="font-semibold">
                  {deliveryPreference === 'SELF_PICKUP'
                    ? copy('Not required (Self-Pickup)', 'लागू नहीं (स्वयं लें)')
                    : copy(
                        'Delivery charge pending (quoted after 10% advance)',
                        'परिवहन शुल्क 10% अग्रिम के बाद तय होगा',
                      )}
                </span>
              </div>
              <div className="flex justify-between text-[#123B26] font-bold pt-1 border-t border-[#E2DDD0]">
                <span>{t('checkout.reqAdvance')}</span>
                <span className="tabular-nums">
                  {requiredAdvancePaise > 0n ? formatInrFromPaise(requiredAdvancePaise) : '—'}
                </span>
              </div>
              <div className="flex justify-between text-xs text-[#17231C]/70 pt-1 border-t border-[#E2DDD0]">
                <span>{copy('Remaining Plant Balance', 'पौधों की शेष राशि')}</span>
                <span className="tabular-nums">
                  {totalPaise > 0n ? formatInrFromPaise(totalPaise - requiredAdvancePaise) : '—'}
                  {deliveryPreference === 'TRANSPORTER_DELIVERY' ? copy(' + delivery', ' + परिवहन') : ''}
                </span>
              </div>
              {deliveryPreference === 'TRANSPORTER_DELIVERY' && (
                <p className="text-[11px] text-[#5C3D24] pt-1">
                  {copy(
                    'Delivery charges depend on total packed shipment weight and destination PIN code, will be quoted by our nursery team after your 10% advance is verified, and are payable with your remaining balance.',
                    '10% अग्रिम के सत्यापन के बाद पैकेज के वज़न और पिन कोड से परिवहन शुल्क तय होगा। यह शेष राशि के साथ देय है।',
                  )}
                </p>
              )}
            </div>

            <div hidden={step !== 2} className="space-y-2">
              <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-[11px] text-[#17231C]/85 leading-relaxed">
                <p className="font-bold text-[#5C3D24] mb-0.5">
                  {isHi ? 'अंतिम-बुकिंग नियम' : 'Final-Booking Rule'}
                </p>
                <p>
                  {isHi
                    ? 'एक बार जब हम आपका अग्रिम सत्यापित कर लेते हैं और आपकी बुकिंग की पुष्टि हो जाती है, तो आप मन बदलने के कारण इसे रद्द नहीं कर सकते और न ही उस कारण से रिफंड प्राप्त कर सकते हैं। यदि भुगतान में कोई समस्या है, हम आपकी बुकिंग पूरी नहीं कर सकते, या आपको गलत या क्षतिग्रस्त पौधे मिलते हैं, तो भुगतान एवं ऑर्डर सहायता से संपर्क करें। यह नीति आपके कानूनी अधिकारों को सीमित नहीं करती है।'
                    : 'Once we verify your advance and confirm your booking, you cannot cancel for a change of mind or get a refund for that reason. If there is a payment problem, we cannot fulfil your booking, or you receive the wrong or damaged plants, contact Payment & Order Support. This policy does not limit your legal rights.'}
                </p>
              </div>
              <label
                htmlFor="checkout-policy"
                className="flex items-start gap-2.5 text-xs text-[#17231C]/80 cursor-pointer"
              >
                <input
                  id="checkout-policy"
                  type="checkbox"
                  checked={acceptedPolicy}
                  onChange={(e) => setAcceptedPolicy(e.target.checked)}
                  className="mt-0.5 size-5 shrink-0 cursor-pointer appearance-auto accent-[#123B26]"
                />
                <span>
                  {t('checkout.policyAccept')}{' '}
                  <Link
                    to="/policies"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-bold text-[#123B26] underline hover:text-[#5C3D24]"
                  >
                    {isHi ? 'नीति पढ़ें' : 'Read policy'}{' '}
                    {policyMeta?.versionCode ? `(${policyMeta.versionCode})` : ''}
                  </Link>
                </span>
              </label>
            </div>

            {step === 2 && reserveBlockReason && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-medium">
                {reserveBlockReason}
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs"
              >
                {error}
              </div>
            )}

            <div className="checkout-action flex items-center gap-3">
              {step > 0 && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setAcceptedPolicy(false);
                    setStep(step - 1);
                  }}
                >
                  {isHi ? 'पीछे' : 'Back'}
                </button>
              )}
              <button
                type="submit" aria-busy={submitting}
                disabled={
                  submitting ||
                  !lineItems.length ||
                  hasValidationError ||
                  (step === 2 && Boolean(reserveBlockReason))
                }
                className="w-full py-3.5 rounded-xl bg-[#123B26] text-white font-bold text-sm hover:bg-[#0B2618] disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {step < 2
                    ? isHi
                      ? 'आगे बढ़ें'
                      : 'Continue'
                    : submitting
                      ? t('checkout.submitting')
                      : t('checkout.submit')}
                </span>
              </button>
            </div>
            <PaymentHelpCard compact />
          </div>
        </div>
      </form>
    </div>
  );
}
