import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  HelpCircle,
  ShieldCheck,
  Sprout,
  Truck,
} from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';

interface PlantItem {
  id: string;
  slug: string;
  name: string;
  nameHi: string;
  varietyCode: string;
  botanicalName: string;
  category: string;
  plantAge: string;
  unitPricePaise: string | null;
  availableQty: number;
  currentSeasonName: string | null;
}

interface SeasonInfo {
  id: string;
  name: string;
  status: string;
  bookingOpensAt: string;
  bookingClosesAt: string;
  expectedDispatchStart: string;
  expectedDispatchEnd: string;
}

export function HomePage() {
  const { t, i18n } = useTranslation();
  const [plants, setPlants] = useState<PlantItem[]>([]);
  const [season, setSeason] = useState<SeasonInfo | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      apiFetch<PlantItem[]>('/plants').catch(() => []),
      apiFetch<SeasonInfo[]>('/seasons').catch(() => []),
    ])
      .then(([pList, sList]) => {
        setPlants(pList.slice(0, 6));
        setSeason(sList[0] ?? null);
      })
      .finally(() => setLoading(false));
  }, []);

  const faqs = [
    {
      q: 'How much advance payment is required to confirm my booking?',
      a: 'A minimum 10% advance payment is required. Once you upload your UPI or bank transfer screenshot and our team verifies receipt, your booking is confirmed.',
    },
    {
      q: 'How long are plants reserved while I pay the 10% advance?',
      a: 'Unpaid bookings hold your plants for 24 hours. Submitting payment proof keeps your reservation active while our finance team verifies it.',
    },
    {
      q: 'When do I pay the remaining 90%?',
      a: 'You can pay the remaining 90% in one or multiple instalments before the seasonal dispatch deadline. Dispatch unlocks only after 100% payment verification.',
    },
  ];

  return (
    <div className="space-y-16 pb-12">
      {/* Clean Hero Section */}
      <section className="bg-[#0F3822] text-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14 sm:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-5">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-[#D7B77B] text-xs font-semibold">
              <Sprout className="w-4 h-4" />
              <span>{season ? `${season.name} • Pre-Booking ${season.status}` : 'Kishtwar Gold Nuts LLP Nursery'}</span>
            </div>

            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-tight">
              {t('hero.title')}
            </h1>

            <p className="text-base sm:text-lg text-white/85 max-w-2xl leading-relaxed">
              {t('hero.subtitle')}
            </p>

            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                to="/plants"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-[#D7B77B] text-[#0F3822] font-bold text-sm hover:bg-[#e1c692] transition-colors"
              >
                {t('hero.cta')}
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/booking/checkout"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-white/10 border border-white/25 text-white font-semibold text-sm hover:bg-white/20 transition-colors"
              >
                {t('hero.ctaSecondary')}
              </Link>
            </div>
          </div>

          {/* Right Quick Summary Card */}
          <div className="lg:col-span-5 bg-white text-[#17231C] rounded-2xl p-6 shadow-lg space-y-4">
            <h2 className="font-bold text-lg text-[#0F3822]">Booking &amp; Payment Rules</h2>
            <div className="space-y-3 text-sm">
              <div className="flex items-start gap-3">
                <Clock className="w-5 h-5 text-[#14452B] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">24-Hour Reservation</p>
                  <p className="text-xs text-[#17231C]/70">Plants are held for 24 hours while you submit advance proof.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#14452B] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">10% Advance Confirms Booking</p>
                  <p className="text-xs text-[#17231C]/70">Confirmed after admin verifies your UPI / bank transfer.</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <Truck className="w-5 h-5 text-[#14452B] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">100% Payment Before Dispatch</p>
                  <p className="text-xs text-[#17231C]/70">Pay remaining 90% in instalments before seasonal dispatch.</p>
                </div>
              </div>
            </div>
            {season && (
              <div className="pt-3 border-t border-stone-200 flex items-center justify-between text-xs text-[#17231C]/75">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#14452B]">
                  <Calendar className="w-4 h-4" /> Dispatch Window:
                </span>
                <span className="font-semibold">
                  {new Date(season.expectedDispatchStart).toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })} –{' '}
                  {new Date(season.expectedDispatchEnd).toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' })}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Available Walnut Plants */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h2 className="text-2xl sm:text-3xl font-bold text-[#17231C]">{t('nav.plants')}</h2>
            <p className="text-sm text-[#17231C]/70 mt-1">Fixed seasonal prices directly from our Kishtwar nursery.</p>
          </div>
          <Link to="/plants" className="text-sm font-bold text-[#14452B] hover:underline">
            View full catalogue →
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-52 rounded-2xl bg-white animate-pulse border border-stone-200" />
            ))}
          </div>
        ) : plants.length === 0 ? (
          <div className="bg-white rounded-2xl border border-stone-200 p-10 text-center space-y-2">
            <Sprout className="w-8 h-8 mx-auto text-[#14452B]" />
            <p className="font-bold text-[#17231C]">No Varieties Open Right Now</p>
            <p className="text-sm text-[#17231C]/65">Check back soon or contact the nursery for seasonal availability.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {plants.map((p) => (
              <div
                key={p.id}
                className="bg-white rounded-2xl border border-stone-200 p-6 flex flex-col justify-between shadow-xs hover:shadow-md transition-shadow"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="px-2.5 py-0.5 rounded bg-[#E7F2EA] text-[#14452B] font-bold">
                      {p.varietyCode}
                    </span>
                    <span className="text-[#17231C]/70 font-medium tabular-nums">
                      {p.availableQty.toLocaleString()} available
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-[#17231C]">
                    {i18n.language === 'hi' ? p.nameHi : p.name}
                  </h3>
                  <p className="text-xs italic text-[#17231C]/60">{p.botanicalName}</p>
                  <p className="text-xs text-[#17231C]/75">{p.plantAge} • {p.category}</p>
                </div>

                <div className="pt-5 mt-5 border-t border-stone-200 flex items-center justify-between">
                  <div>
                    <p className="text-xl font-extrabold text-[#14452B] tabular-nums">
                      {p.unitPricePaise ? formatInrFromPaise(p.unitPricePaise) : '—'}
                    </p>
                    <p className="text-[11px] text-[#17231C]/60">per plant</p>
                  </div>
                  <div className="flex gap-2">
                    <Link
                      to={`/plants/${p.slug}`}
                      className="px-3.5 py-2 rounded-xl border border-stone-300 text-xs font-semibold hover:bg-[#F6F4EC]"
                    >
                      Details
                    </Link>
                    <Link
                      to={`/booking/checkout?variety=${p.id}`}
                      className="px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
                    >
                      Book Now
                    </Link>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Simple 3-Step How It Works */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="bg-white rounded-2xl border border-stone-200 p-6 sm:p-10 space-y-6">
          <h2 className="text-2xl font-bold text-[#17231C]">How Pre-Booking Works</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 text-sm">
            <div className="p-5 rounded-xl bg-[#F6F4EC] space-y-2">
              <span className="inline-flex w-7 h-7 rounded-full bg-[#14452B] text-white text-xs font-bold items-center justify-center">1</span>
              <h3 className="font-bold text-[#17231C]">Select Plants &amp; Reserve</h3>
              <p className="text-xs text-[#17231C]/75 leading-relaxed">
                Choose your walnut varieties and quantity. Your plants are held for 24 hours.
              </p>
            </div>
            <div className="p-5 rounded-xl bg-[#F6F4EC] space-y-2">
              <span className="inline-flex w-7 h-7 rounded-full bg-[#14452B] text-white text-xs font-bold items-center justify-center">2</span>
              <h3 className="font-bold text-[#17231C]">Pay 10% Advance via UPI / Bank</h3>
              <p className="text-xs text-[#17231C]/75 leading-relaxed">
                Upload your payment screenshot and UTR number. Admin verification confirms your booking.
              </p>
            </div>
            <div className="p-5 rounded-xl bg-[#F6F4EC] space-y-2">
              <span className="inline-flex w-7 h-7 rounded-full bg-[#14452B] text-white text-xs font-bold items-center justify-center">3</span>
              <h3 className="font-bold text-[#17231C]">Pay Balance &amp; Receive Plants</h3>
              <p className="text-xs text-[#17231C]/75 leading-relaxed">
                Pay the remaining 90% before dispatch. Once 100% verified, your plants are dispatched or ready for pickup.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Simple FAQs */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 space-y-4">
        <h2 className="text-xl font-bold text-[#17231C] flex items-center gap-2">
          <HelpCircle className="w-5 h-5 text-[#14452B]" />
          Frequently Asked Questions
        </h2>
        <div className="space-y-3">
          {faqs.map((item) => (
            <div key={item.q} className="bg-white rounded-xl border border-stone-200 p-5 space-y-1.5">
              <p className="font-bold text-sm text-[#17231C] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#14452B] shrink-0" />
                {item.q}
              </p>
              <p className="text-xs text-[#17231C]/75 leading-relaxed pl-6">{item.a}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
