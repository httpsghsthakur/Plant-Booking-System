import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CheckCircle2, Clock, ShieldCheck, Sprout } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';

interface PlantItem {
  id: string;
  slug: string;
  name: string;
  nameHi: string;
  botanicalName: string;
  category: string;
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
      {/* Hero */}
      <section className="bg-[#214B35] text-white py-14 sm:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-7 space-y-6">
            <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 text-[#C5A46B] text-xs font-semibold uppercase tracking-wider">
              <Sprout className="w-3.5 h-3.5" />
              {plants[0]?.currentSeasonName ?? 'Walnut Pre-Booking Open'}
            </span>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight leading-tight">
              {t('hero.title')}
            </h1>
            <p className="text-base sm:text-lg text-white/85 max-w-2xl">
              {t('hero.subtitle')}
            </p>
            <div className="flex flex-wrap gap-3 pt-2">
              <Link
                to="/plants"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-[#C5A46B] text-[#17231C] font-semibold hover:bg-[#d3b47c] transition-colors"
              >
                {t('hero.cta')}
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                to="/booking/checkout"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-lg bg-white/10 border border-white/25 text-white font-semibold hover:bg-white/20 transition-colors"
              >
                {t('hero.ctaSecondary')}
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5 bg-white text-[#17231C] rounded-2xl p-6 shadow-sm border border-[#214B35]/10 space-y-4">
            <h2 className="font-bold text-lg text-[#214B35]">How Pre-Booking Works</h2>
            <div className="space-y-3 text-sm">
              <div className="flex gap-3">
                <Clock className="w-5 h-5 text-[#214B35] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">{t('rules.reservationTitle')}</p>
                  <p className="text-[#17231C]/75">{t('rules.reservationDesc')}</p>
                </div>
              </div>
              <div className="flex gap-3">
                <CheckCircle2 className="w-5 h-5 text-[#214B35] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">{t('rules.advanceTitle')}</p>
                  <p className="text-[#17231C]/75">{t('rules.advanceDesc')}</p>
                </div>
              </div>
              <div className="flex gap-3">
                <ShieldCheck className="w-5 h-5 text-[#214B35] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">{t('rules.fullPayTitle')}</p>
                  <p className="text-[#17231C]/75">{t('rules.fullPayDesc')}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Varieties */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 py-14">
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-2xl font-bold text-[#17231C]">{t('nav.plants')}</h2>
          <Link to="/plants" className="text-sm font-semibold text-[#214B35] hover:underline">
            View all →
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {plants.map((p) => (
            <div
              key={p.id}
              className="bg-white rounded-xl border border-[#214B35]/15 p-5 flex flex-col justify-between shadow-xs"
            >
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#73966C] mb-1">
                  {p.category}
                </p>
                <h3 className="text-lg font-bold text-[#17231C]">
                  {i18n.language === 'hi' ? p.nameHi : p.name}
                </h3>
                <p className="text-xs italic text-[#17231C]/65 mb-4">{p.botanicalName}</p>
              </div>
              <div className="pt-4 border-t border-[#214B35]/10 flex items-center justify-between">
                <div>
                  <p className="text-lg font-bold text-[#214B35]">
                    {p.unitPricePaise ? formatInrFromPaise(p.unitPricePaise) : '—'}
                    <span className="text-xs font-normal text-[#17231C]/65"> / plant</span>
                  </p>
                  <p className="text-xs text-[#17231C]/70">{p.availableQty.toLocaleString()} available</p>
                </div>
                <Link
                  to={`/plants/${p.slug}`}
                  className="px-4 py-2 rounded-lg bg-[#214B35] text-white text-sm font-medium hover:bg-[#1a3c2a]"
                >
                  Details
                </Link>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
