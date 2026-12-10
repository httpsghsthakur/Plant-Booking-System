import { PlantImage } from '../../components/PlantImage';
import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Search, Sprout } from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatOfferPrice, getSeasonBadge, getUnbookableMessage, isVarietyBookable } from '../../lib/availability';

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
  imageUrl?: string | null;
  currentSeasonName: string | null;
  currentSeasonStatus?: string | null;
  bookable?: boolean;
  unbookableReason?: string | null;
}

export function CataloguePage() {
  const { t, i18n } = useTranslation();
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

  const isHi = i18n.language === 'hi';

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-10 space-y-8">
      <div className="kgn-card rounded-2xl p-6 sm:p-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#5C3D24]">{t('catalogue.eyebrow')}</p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#17231C] mt-1">{t('catalogue.title')}</h1>
          <p className="text-sm text-[#17231C]/70 mt-1">{t('catalogue.subtitle')}</p>
        </div>
        <div className="relative w-full sm:w-80">
          <Search className="w-4 h-4 absolute left-3.5 top-3 text-[#17231C]/45" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('catalogue.searchPlaceholder')}
            className="w-full pl-10 pr-4 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:outline-none focus:ring-2 focus:ring-[#123B26]"
          />
        </div>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-64 rounded-2xl bg-[#FDFCF8] animate-pulse border border-[#E2DDD0]" />
          ))}
        </div>
      ) : plants.length === 0 ? (
        <div className="kgn-card rounded-2xl p-12 text-center space-y-3">
          <Sprout className="w-8 h-8 mx-auto text-[#123B26]" />
          <p className="font-bold text-[#17231C]">{t('catalogue.noResults')}</p>
          <p className="text-sm text-[#17231C]/65">{t('catalogue.noResultsDesc')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {plants.map((p) => {
            const bookable = isVarietyBookable(p);
            const unbookableMsg = getUnbookableMessage(p);
            return (
              <div
                key={p.id}
                className="kgn-card-interactive rounded-2xl overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <div className="px-5 py-3 bg-[#F3EFE4] border-b border-[#E2DDD0] flex items-center justify-between text-xs">
                    <span className="px-2.5 py-0.5 rounded-md bg-[#123B26] text-[#FDFCF8] font-bold tracking-wide">
                      {p.varietyCode}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-semibold text-[#123B26] tabular-nums">
                      <span className={`w-2 h-2 rounded-full ${bookable ? 'bg-emerald-600' : 'bg-amber-500'}`} />
                      {bookable ? `${p.availableQty.toLocaleString()} ${t('catalogue.inStock')}` : getSeasonBadge(p.currentSeasonStatus).label}
                    </span>
                  </div>
                  {p.imageUrl && (
                    <div className="aspect-[16/10] w-full overflow-hidden bg-[#F3EFE4] border-b border-[#E2DDD0]">
                      <PlantImage
                        src={p.imageUrl}
                        alt={isHi ? p.nameHi : p.name}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  )}
                  <div className="p-6">
                    <h2 className="font-display text-xl font-bold text-[#17231C] leading-snug">
                      {isHi ? p.nameHi : p.name}
                    </h2>
                    <p className="text-xs italic text-[#5C3D24]/85 mt-0.5 mb-3">{p.botanicalName}</p>
                    <p className="text-sm text-[#17231C]/80 line-clamp-3 leading-relaxed">
                      {isHi ? p.descriptionHi : p.description}
                    </p>
                    {unbookableMsg && (
                      <p className="mt-3 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-1.5">
                        {unbookableMsg}
                      </p>
                    )}
                  </div>
                </div>
                <div className="px-6 py-4 bg-[#FAF8F2] border-t border-[#E5E0D3] flex items-center justify-between">
                  <div>
                    <p className="text-xl font-extrabold text-[#123B26] tabular-nums">
                      {formatOfferPrice(p.unitPricePaise)}
                    </p>
                    <p className="text-[11px] text-[#17231C]/60">
                      {t('catalogue.minQty')} {p.minBookingQty}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Link
                      to={`/plants/${p.slug}`}
                      className="px-3.5 py-2 rounded-xl border border-[#D4CEC0] bg-white text-xs font-semibold hover:bg-[#F3EFE4] transition-colors"
                    >
                      {t('catalogue.specs')}
                    </Link>
                    {bookable ? (
                      <Link
                        to={`/booking/checkout?variety=${p.id}`}
                        className="px-4 py-2 rounded-xl bg-[#123B26] text-white text-xs font-bold hover:bg-[#0B2618] transition-colors active:scale-[0.98]"
                      >
                        {t('catalogue.book')}
                      </Link>
                    ) : (
                      <Link
                        to={`/plants/${p.slug}`}
                        className="px-3.5 py-2 rounded-xl bg-stone-200 text-stone-700 text-xs font-semibold hover:bg-stone-300 transition-colors"
                      >
                        Unavailable
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function PlantDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const [plant, setPlant] = useState<(Variety & { canonicalSlug?: string }) | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!slug) return;
    apiFetch<Variety & { canonicalSlug?: string }>(`/plants/${slug}`)
      .then((p) => {
        if (p.canonicalSlug && p.canonicalSlug !== slug) {
          navigate(`/plants/${p.canonicalSlug}`, { replace: true });
          return;
        }
        setPlant(p);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'));
  }, [slug, navigate]);

  if (error) return <div className="max-w-4xl mx-auto p-6 text-red-700">{error}</div>;
  if (!plant) return <div className="max-w-4xl mx-auto p-8 text-sm">Loading...</div>;

  const isHi = i18n.language === 'hi';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="bg-white rounded-2xl border border-stone-200/90 p-6 sm:p-10 shadow-xs space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-6">
          <div>
            <span className="px-2.5 py-1 rounded-md bg-[#E7F2EA] text-[#14452B] text-xs font-bold">
              {plant.category}
            </span>
            <h1 className="text-2xl sm:text-4xl font-extrabold text-[#17231C] mt-2">
              {isHi ? plant.nameHi : plant.name}
            </h1>
            <p className="text-sm italic text-[#17231C]/65 mt-1">{plant.botanicalName}</p>
          </div>
          <div className="bg-[#F6F4EC] rounded-xl p-4 text-right border border-stone-200/80">
            <p className="text-3xl font-extrabold text-[#14452B] tabular-nums">
              {formatOfferPrice(plant.unitPricePaise)}
            </p>
            <p className="text-xs text-[#17231C]/70 mt-0.5">
              {t('catalogue.fixedPricePer')} • {plant.currentSeasonName ?? 'Current Season'}
            </p>
          </div>
        </div>

        {!isVarietyBookable(plant) && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-semibold">
            {getUnbookableMessage(plant)}
          </div>
        )}

        {plant.imageUrl && (
          <div className="aspect-[16/9] max-h-96 w-full overflow-hidden rounded-2xl border border-[#DAD3C5] bg-[#F3EFE4]">
            <PlantImage
              src={plant.imageUrl}
              alt={isHi ? plant.nameHi : plant.name}
              className="w-full h-full object-cover"
            />
          </div>
        )}

        <p className="text-base text-[#17231C]/85 leading-relaxed">
          {isHi ? plant.descriptionHi : plant.description}
        </p>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F6F4EC] p-5 rounded-xl text-sm border border-stone-200/70">
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">{t('catalogue.plantAge')}</dt>
            <dd className="mt-1 font-medium">{plant.plantAge}</dd>
          </div>
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">{t('catalogue.rootstock')}</dt>
            <dd className="mt-1 font-medium">{plant.rootstockInfo}</dd>
          </div>
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">{t('catalogue.climate')}</dt>
            <dd className="mt-1 font-medium">{plant.climaticConditions}</dd>
          </div>
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">{t('catalogue.availableStock')}</dt>
            <dd className="mt-1 font-bold text-[#14452B] tabular-nums">
              {plant.availableQty.toLocaleString()} {t('catalogue.plantsAvailable')}
            </dd>
          </div>
        </dl>

        <div className="space-y-1.5">
          <h2 className="font-bold text-[#14452B]">{t('catalogue.plantingRec')}</h2>
          <p className="text-sm text-[#17231C]/80 leading-relaxed">
            {isHi ? plant.plantingGuideHi : plant.plantingGuide}
          </p>
        </div>

        <div className="pt-4 border-t border-stone-200 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-xs text-[#14452B] font-semibold">
            <CheckCircle2 className="w-4 h-4" />
            <span>{t('checkout.badge')}</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="px-3 py-1.5 rounded-full bg-[#F3EFE4] border border-[#E2DDD0] text-xs font-semibold text-[#5C3D24]">
              {getSeasonBadge(plant.currentSeasonStatus).label}
            </span>
            {isVarietyBookable(plant) ? (
              <Link
                to={`/booking/checkout?variety=${plant.id}`}
                className="inline-flex items-center px-6 py-3 rounded-xl bg-[#14452B] text-white text-sm font-bold hover:bg-[#0F3822] transition-colors"
              >
                {t('catalogue.prebookVariety')}
              </Link>
            ) : (
              <span className="inline-flex items-center px-6 py-3 rounded-xl bg-stone-200 text-stone-600 text-sm font-bold cursor-not-allowed">
                Booking Currently Unavailable
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
