import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Search, Sprout } from 'lucide-react';
import { apiFetch, formatInrFromPaise } from '../../lib/api';

interface Variety {
  id: string;
  slug: string;
  name: string;
  nameHi: string;
  varietyCode: string;
  botanicalName: string;
  category: string;
  description: string;
  descriptionHi: string;
  plantAge: string;
  rootstockInfo: string;
  climaticConditions: string;
  plantingGuide: string;
  plantingGuideHi: string;
  expectedFruitingInfo: string | null;
  minBookingQty: number;
  maxBookingQty: number;
  unitPricePaise: string | null;
  availableQty: number;
  currentSeasonName: string | null;
}

export function CataloguePage() {
  const { i18n } = useTranslation();
  const [plants, setPlants] = useState<Variety[]>([]);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    apiFetch<Variety[]>(`/plants?q=${encodeURIComponent(query)}`)
      .then(setPlants)
      .catch(() => setPlants([]))
      .finally(() => setLoading(false));
  }, [query]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="bg-white rounded-2xl border border-stone-200/80 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xs">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-[#14452B]">Nursery Catalogue</p>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-[#17231C] mt-0.5">Walnut Plant Varieties</h1>
          <p className="text-sm text-[#17231C]/70 mt-1">
            Fixed seasonal prices configured by Kishtwar Gold Nuts LLP. Book with 10% verified advance.
          </p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-[#17231C]/45" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search varieties..."
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#F6F4EC] border border-stone-200 text-sm focus:outline-none focus:ring-2 focus:ring-[#14452B]"
          />
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-64 rounded-2xl bg-white/80 animate-pulse border border-stone-200" />
          ))}
        </div>
      ) : plants.length === 0 ? (
        <div className="bg-white rounded-2xl border border-stone-200 p-12 text-center space-y-3">
          <Sprout className="w-8 h-8 mx-auto text-[#14452B]" />
          <p className="font-bold text-[#17231C]">No Matching Varieties Found</p>
          <p className="text-sm text-[#17231C]/65">Try clearing your search or check back when the season opens.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {plants.map((p) => (
            <div
              key={p.id}
              className="bg-white rounded-2xl border border-stone-200/90 p-6 flex flex-col justify-between shadow-xs hover:shadow-md transition-shadow"
            >
              <div>
                <div className="flex items-center justify-between text-xs mb-3">
                  <span className="px-2.5 py-1 rounded-md bg-[#E7F2EA] text-[#14452B] font-bold">
                    {p.varietyCode}
                  </span>
                  <span className="font-semibold text-[#14452B] tabular-nums">
                    {p.availableQty.toLocaleString()} in stock
                  </span>
                </div>
                <h2 className="text-lg font-bold text-[#17231C]">
                  {i18n.language === 'hi' ? p.nameHi : p.name}
                </h2>
                <p className="text-xs italic text-[#17231C]/60 mb-3">{p.botanicalName}</p>
                <p className="text-sm text-[#17231C]/80 line-clamp-3 leading-relaxed">
                  {i18n.language === 'hi' ? p.descriptionHi : p.description}
                </p>
              </div>
              <div className="mt-6 pt-4 border-t border-stone-200/80 flex items-center justify-between">
                <div>
                  <p className="text-xl font-extrabold text-[#14452B] tabular-nums">
                    {p.unitPricePaise ? formatInrFromPaise(p.unitPricePaise) : '—'}
                  </p>
                  <p className="text-[11px] text-[#17231C]/60">Min qty: {p.minBookingQty}</p>
                </div>
                <div className="flex gap-2">
                  <Link
                    to={`/plants/${p.slug}`}
                    className="px-3.5 py-2 rounded-xl border border-stone-300 text-xs font-semibold hover:bg-[#F6F4EC]"
                  >
                    Specs
                  </Link>
                  <Link
                    to={`/booking/checkout?variety=${p.id}`}
                    className="px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
                  >
                    Book
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function PlantDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const { i18n } = useTranslation();
  const [plant, setPlant] = useState<Variety | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!slug) return;
    apiFetch<Variety>(`/plants/${slug}`)
      .then(setPlant)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'));
  }, [slug]);

  if (error) return <div className="max-w-4xl mx-auto p-6 text-red-700">{error}</div>;
  if (!plant) return <div className="max-w-4xl mx-auto p-8 text-sm">Loading variety details...</div>;

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="bg-white rounded-2xl border border-stone-200/90 p-6 sm:p-10 shadow-xs space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-6">
          <div>
            <span className="px-2.5 py-1 rounded-md bg-[#E7F2EA] text-[#14452B] text-xs font-bold">
              {plant.category}
            </span>
            <h1 className="text-2xl sm:text-4xl font-extrabold text-[#17231C] mt-2">
              {i18n.language === 'hi' ? plant.nameHi : plant.name}
            </h1>
            <p className="text-sm italic text-[#17231C]/65 mt-1">{plant.botanicalName}</p>
          </div>
          <div className="bg-[#F6F4EC] rounded-xl p-4 text-right border border-stone-200/80">
            <p className="text-3xl font-extrabold text-[#14452B] tabular-nums">
              {plant.unitPricePaise ? formatInrFromPaise(plant.unitPricePaise) : '—'}
            </p>
            <p className="text-xs text-[#17231C]/70 mt-0.5">
              Fixed price per plant • {plant.currentSeasonName}
            </p>
          </div>
        </div>

        <p className="text-base text-[#17231C]/85 leading-relaxed">
          {i18n.language === 'hi' ? plant.descriptionHi : plant.description}
        </p>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F6F4EC] p-5 rounded-xl text-sm border border-stone-200/70">
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">Plant Age</dt>
            <dd className="mt-1 font-medium">{plant.plantAge}</dd>
          </div>
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">Rootstock</dt>
            <dd className="mt-1 font-medium">{plant.rootstockInfo}</dd>
          </div>
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">Suitable Climate</dt>
            <dd className="mt-1 font-medium">{plant.climaticConditions}</dd>
          </div>
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">Available Stock</dt>
            <dd className="mt-1 font-bold text-[#14452B] tabular-nums">
              {plant.availableQty.toLocaleString()} plants available
            </dd>
          </div>
        </dl>

        <div className="space-y-1.5">
          <h2 className="font-bold text-[#14452B]">Planting Recommendations</h2>
          <p className="text-sm text-[#17231C]/80 leading-relaxed">
            {i18n.language === 'hi' ? plant.plantingGuideHi : plant.plantingGuide}
          </p>
        </div>

        <div className="pt-4 border-t border-stone-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-[#14452B] font-semibold">
            <CheckCircle2 className="w-4 h-4" />
            <span>10% Verified Advance Confirms Allocation • 24h Reservation Hold</span>
          </div>
          <Link
            to={`/booking/checkout?variety=${plant.id}`}
            className="inline-flex items-center px-6 py-3 rounded-xl bg-[#14452B] text-white text-sm font-bold hover:bg-[#0F3822] transition-colors"
          >
            Pre-Book This Variety →
          </Link>
        </div>
      </div>
    </div>
  );
}
