import React, { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Search } from 'lucide-react';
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
      .finally(() => setLoading(false));
  }, [query]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-[#214B35]">Walnut Plant Catalogue</h1>
          <p className="text-sm text-[#17231C]/75">
            Fixed seasonal prices configured by Kishtwar Gold Nuts LLP.
          </p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 absolute left-3 top-3 text-[#17231C]/50" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search varieties..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-white border border-[#214B35]/20 text-sm focus:outline-none focus:ring-2 focus:ring-[#214B35]"
          />
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-56 rounded-xl bg-white/70 animate-pulse border border-[#214B35]/10" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {plants.map((p) => (
            <div key={p.id} className="bg-white rounded-xl border border-[#214B35]/15 p-5 flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between text-xs text-[#73966C] font-semibold mb-1">
                  <span>{p.varietyCode}</span>
                  <span>{p.availableQty.toLocaleString()} in stock</span>
                </div>
                <h2 className="text-lg font-bold">{i18n.language === 'hi' ? p.nameHi : p.name}</h2>
                <p className="text-xs italic text-[#17231C]/65 mb-2">{p.botanicalName}</p>
                <p className="text-sm text-[#17231C]/80 line-clamp-3">
                  {i18n.language === 'hi' ? p.descriptionHi : p.description}
                </p>
              </div>
              <div className="mt-5 pt-4 border-t border-[#214B35]/10 flex items-center justify-between">
                <div>
                  <p className="text-xl font-bold text-[#214B35]">
                    {p.unitPricePaise ? formatInrFromPaise(p.unitPricePaise) : '—'}
                  </p>
                  <p className="text-xs text-[#17231C]/65">Min qty: {p.minBookingQty}</p>
                </div>
                <div className="flex gap-2">
                  <Link
                    to={`/plants/${p.slug}`}
                    className="px-3 py-2 rounded-lg border border-[#214B35]/25 text-sm font-medium hover:bg-[#F7F5EE]"
                  >
                    View
                  </Link>
                  <Link
                    to={`/booking/checkout?variety=${p.id}`}
                    className="px-3 py-2 rounded-lg bg-[#214B35] text-white text-sm font-medium hover:bg-[#1a3c2a]"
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
  if (!plant) return <div className="max-w-4xl mx-auto p-6">Loading...</div>;

  return (
    <div className="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="bg-white rounded-2xl border border-[#214B35]/15 p-6 sm:p-8 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase text-[#73966C]">{plant.category}</p>
            <h1 className="text-2xl sm:text-3xl font-bold text-[#17231C]">
              {i18n.language === 'hi' ? plant.nameHi : plant.name}
            </h1>
            <p className="text-sm italic text-[#17231C]/65">{plant.botanicalName}</p>
          </div>
          <div className="text-right">
            <p className="text-2xl font-bold text-[#214B35]">
              {plant.unitPricePaise ? formatInrFromPaise(plant.unitPricePaise) : '—'}
            </p>
            <p className="text-xs text-[#17231C]/70">Fixed price per plant ({plant.currentSeasonName})</p>
          </div>
        </div>

        <p className="text-base text-[#17231C]/85">
          {i18n.language === 'hi' ? plant.descriptionHi : plant.description}
        </p>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F7F5EE] p-4 rounded-xl text-sm">
          <div>
            <dt className="font-semibold text-[#214B35]">Plant Age</dt>
            <dd>{plant.plantAge}</dd>
          </div>
          <div>
            <dt className="font-semibold text-[#214B35]">Rootstock</dt>
            <dd>{plant.rootstockInfo}</dd>
          </div>
          <div>
            <dt className="font-semibold text-[#214B35]">Suitable Climate</dt>
            <dd>{plant.climaticConditions}</dd>
          </div>
          <div>
            <dt className="font-semibold text-[#214B35]">Availability</dt>
            <dd>{plant.availableQty.toLocaleString()} plants available</dd>
          </div>
        </dl>

        <div>
          <h2 className="font-semibold text-[#214B35] mb-1">Planting Recommendations</h2>
          <p className="text-sm text-[#17231C]/80">
            {i18n.language === 'hi' ? plant.plantingGuideHi : plant.plantingGuide}
          </p>
        </div>

        <div className="pt-2">
          <Link
            to={`/booking/checkout?variety=${plant.id}`}
            className="inline-flex items-center px-6 py-3 rounded-lg bg-[#214B35] text-white font-semibold hover:bg-[#1a3c2a]"
          >
            Pre-Book This Variety (10% Advance)
          </Link>
        </div>
      </div>
    </div>
  );
}
