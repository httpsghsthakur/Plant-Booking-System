import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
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
  climaticConditions: string;
  unitPricePaise: string | null;
  availableQty: number;
  currentSeasonName: string | null;
}

export function HomePage() {
  const { t, i18n } = useTranslation();
  const [plants, setPlants] = useState<PlantItem[]>([]);

  useEffect(() => {
    apiFetch<PlantItem[]>('/plants')
      .then((data) => setPlants(data.slice(0, 3)))
      .catch(() => setPlants([]));
  }, []);

  return (
    <div>
      {/* Hero Section */}
      <section className="relative overflow-hidden bg-gradient-to-br from-[#0F3822] via-[#174B2F] to-[#1D5A39] text-white py-16 sm:py-24">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/15 text-[#D7B77B] text-xs font-semibold tracking-wide">
              <Sprout className="w-4 h-4" />
              <span>{plants[0]?.currentSeasonName ?? 'Seasonal Walnut Pre-Booking'}</span>
            </div>

            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-[1.12]">
              {t('hero.title')}
            </h1>

            <p className="text-base sm:text-lg text-white/85 max-w-2xl leading-relaxed">
              {t('hero.subtitle')}
            </p>

            <div className="flex flex-wrap gap-3.5 pt-2">
              <Link
                to="/plants"
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-[#D7B77B] text-[#0F3822] font-bold text-sm hover:bg-[#e1c692] transition-all shadow-sm"
              >
                {t('hero.cta')}
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/booking/checkout"
                className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-white/10 border border-white/25 text-white font-semibold text-sm hover:bg-white/20 transition-all"
              >
                {t('hero.ctaSecondary')}
              </Link>
            </div>

            {/* Trust Strip */}
            <div className="grid grid-cols-3 gap-4 pt-6 border-t border-white/15 text-xs">
              <div>
                <p className="text-[#D7B77B] font-bold text-base">10%</p>
                <p className="text-white/75">Verified Advance</p>
              </div>
              <div>
                <p className="text-[#D7B77B] font-bold text-base">24 Hours</p>
                <p className="text-white/75">Inventory Hold</p>
              </div>
              <div>
                <p className="text-[#D7B77B] font-bold text-base">Fixed Price</p>
                <p className="text-white/75">Per Season</p>
              </div>
            </div>
          </div>

          {/* Right Process Card */}
          <div className="lg:col-span-5">
            <div className="bg-white text-[#17231C] rounded-2xl p-6 sm:p-8 shadow-xl border border-black/5 space-y-5">
              <div className="flex items-center justify-between border-b border-stone-200 pb-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#214B35]">Booking Lifecycle</p>
                  <h2 className="text-lg font-bold mt-0.5">Transparent 3-Step Process</h2>
                </div>
                <span className="w-10 h-10 rounded-xl bg-[#E7F2EA] text-[#14452B] flex items-center justify-center">
                  <ShieldCheck className="w-5 h-5" />
                </span>
              </div>

              <div className="space-y-4 text-sm">
                <div className="flex gap-3.5">
                  <div className="w-8 h-8 rounded-lg bg-[#E7F2EA] text-[#14452B] flex items-center justify-center shrink-0">
                    <Clock className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="font-bold text-[#17231C]">{t('rules.reservationTitle')}</p>
                    <p className="text-xs text-[#17231C]/70 mt-0.5 leading-relaxed">{t('rules.reservationDesc')}</p>
                  </div>
                </div>

                <div className="flex gap-3.5">
                  <div className="w-8 h-8 rounded-lg bg-[#E7F2EA] text-[#14452B] flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="font-bold text-[#17231C]">{t('rules.advanceTitle')}</p>
                    <p className="text-xs text-[#17231C]/70 mt-0.5 leading-relaxed">{t('rules.advanceDesc')}</p>
                  </div>
                </div>

                <div className="flex gap-3.5">
                  <div className="w-8 h-8 rounded-lg bg-[#E7F2EA] text-[#14452B] flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div>
                    <p className="font-bold text-[#17231C]">{t('rules.fullPayTitle')}</p>
                    <p className="text-xs text-[#17231C]/70 mt-0.5 leading-relaxed">{t('rules.fullPayDesc')}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Seasonal Cycle Overview */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 -mt-6 relative z-10">
        <div className="bg-white rounded-2xl border border-stone-200/80 shadow-sm p-5 sm:p-6 grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
          <div className="flex items-center gap-3">
            <Calendar className="w-5 h-5 text-[#14452B] shrink-0" />
            <div>
              <p className="font-bold text-[#17231C]">1. Pre-Booking Window</p>
              <p className="text-[#17231C]/65">Reserve varieties with 10% advance</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Sprout className="w-5 h-5 text-[#14452B] shrink-0" />
            <div>
              <p className="font-bold text-[#17231C]">2. Nursery Preparation</p>
              <p className="text-[#17231C]/65">Grading &amp; quality inspection</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <ShieldCheck className="w-5 h-5 text-[#14452B] shrink-0" />
            <div>
              <p className="font-bold text-[#17231C]">3. Final 90% Payment</p>
              <p className="text-[#17231C]/65">Single or multiple instalments</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Truck className="w-5 h-5 text-[#14452B] shrink-0" />
            <div>
              <p className="font-bold text-[#17231C]">4. Seasonal Dispatch</p>
              <p className="text-[#17231C]/65">Transporter or nursery pickup</p>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Walnut Varieties */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-16">
        <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[#14452B]">Nursery Catalogue</p>
            <h2 className="text-2xl sm:text-3xl font-bold text-[#17231C] mt-1">{t('nav.plants')}</h2>
          </div>
          <Link
            to="/plants"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#14452B] hover:underline"
          >
            View all varieties <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {plants.length === 0 ? (
          <div className="bg-white rounded-2xl border border-stone-200 p-10 text-center space-y-3">
            <Sprout className="w-8 h-8 mx-auto text-[#14452B]" />
            <p className="font-semibold text-[#17231C]">Seasonal Catalogue Being Configured</p>
            <p className="text-sm text-[#17231C]/65 max-w-md mx-auto">
              Plant varieties and fixed seasonal prices will appear here as soon as the nursery administrator opens the season.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {plants.map((p) => (
              <div
                key={p.id}
                className="bg-white rounded-2xl border border-stone-200/90 p-6 flex flex-col justify-between shadow-xs hover:shadow-md transition-shadow"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-3">
                    <span className="px-2.5 py-1 rounded-md bg-[#E7F2EA] text-[#14452B] text-[11px] font-bold">
                      {p.varietyCode}
                    </span>
                    <span className="text-xs font-medium text-[#17231C]/65 tabular-nums">
                      {p.availableQty.toLocaleString()} available
                    </span>
                  </div>
                  <h3 className="text-lg font-bold text-[#17231C]">
                    {i18n.language === 'hi' ? p.nameHi : p.name}
                  </h3>
                  <p className="text-xs italic text-[#17231C]/60 mb-3">{p.botanicalName}</p>
                  <div className="space-y-1 text-xs text-[#17231C]/75 bg-[#F6F4EC] p-3 rounded-xl">
                    <p><span className="font-semibold">Category:</span> {p.category}</p>
                    <p><span className="font-semibold">Age:</span> {p.plantAge}</p>
                  </div>
                </div>

                <div className="pt-5 mt-5 border-t border-stone-200/80 flex items-center justify-between">
                  <div>
                    <p className="text-xl font-extrabold text-[#14452B] tabular-nums">
                      {p.unitPricePaise ? formatInrFromPaise(p.unitPricePaise) : '—'}
                    </p>
                    <p className="text-[11px] text-[#17231C]/60">Fixed seasonal price / plant</p>
                  </div>
                  <Link
                    to={`/plants/${p.slug}`}
                    className="px-4 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822] transition-colors"
                  >
                    View Details
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
