import { useSavedPlants, SavePlant } from '../../components/SavePlant';
import { PlantList, PlantVisual, Quantity, usePublicData } from '../../components/Plants';
import { Retry } from '../../components/Feedback';

import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Search } from 'lucide-react';
import { apiFetch, publicSnapshot } from '../../lib/api';
import {
  formatOfferPrice,
  getSeasonBadge,
  getUnbookableMessage,
  isVarietyBookable,
} from '../../lib/availability';

export interface Variety {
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
  images?: Array<{ url: string; altText?: string }>;
  imageUrl?: string | null;
  currentSeasonName: string | null;
  currentSeasonStatus?: string | null;
  bookable?: boolean;
  unbookableReason?: string | null;
}

export function CataloguePage() {
  const { t, i18n } = useTranslation();
  const hi = i18n.language === 'hi';
  const [query, setQuery] = useState('');
  const saved=useSavedPlants();
  const [savedOnly,setSavedOnly]=useState(false);
  const [open, setOpen] = useState(false);
  const [sort, setSort] = useState('name');
  const { data, failed, retry } = usePublicData<Variety[]>('/plants');
  const filtered = data
    ?.filter(
      (p) =>
        (!savedOnly || saved.has(p.id)) &&
        (!open || isVarietyBookable(p)) &&
        [p.name, p.nameHi, p.varietyCode, p.botanicalName, p.category]
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
    )
    .sort((a, b) => {
      if (sort === 'stock') return b.availableQty - a.availableQty;
      if (sort === 'price') {
        const x = BigInt(a.unitPricePaise || 0),
          y = BigInt(b.unitPricePaise || 0);
        return x === y ? 0 : !x ? 1 : !y ? -1 : x < y ? -1 : 1;
      }
      return ((hi && a.nameHi) || a.name).localeCompare((hi && b.nameHi) || b.name, i18n.language);
    });
  return (
    <section className="wrap block-space">
      <p className="kicker">{t('catalogue.eyebrow')}</p>
      <h1 className="editorial">{t('catalogue.title')}</h1>
      <p>{t('catalogue.subtitle')}</p>
      <div className="filters">
        <label className="catalogue-search">
          <Search size={18} />
          <input
            type="search"
            aria-label={t('catalogue.searchPlaceholder')}
            placeholder={t('catalogue.searchPlaceholder')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <select aria-label={hi ? 'क्रम' : 'Sort by'} value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="name">{hi ? 'नाम' : 'Plant name'}</option>
          <option value="price">{hi ? 'सबसे कम कीमत' : 'Lowest price'}</option>
          <option value="stock">{hi ? 'सबसे अधिक स्टॉक' : 'Most available'}</option>
        </select>
        <label className="plant-switch">
          <input type="checkbox" role="switch" checked={open} onChange={(e) => setOpen(e.target.checked)} />
          {hi ? 'बुकिंग उपलब्ध' : 'Bookable only'}
        </label>
        <label className="plant-switch">
          <input type="checkbox" role="switch" checked={savedOnly} onChange={e=>setSavedOnly(e.target.checked)}/>
          {hi?'सहेजे गए':'Saved'} ({data?.filter(p=>saved.has(p.id)).length??0})
        </label>
      </div>
      {failed ? (
        <Retry retry={retry} />
      ) : filtered?.length === 0 ? (
        <p role="status">
          {t('catalogue.noResults')} · {t('catalogue.noResultsDesc')}
        </p>
      ) : (
        <PlantList plants={filtered} />
      )}
    </section>
  );
}
export function PlantDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const [detail, setPlant] = useState<(Variety & { canonicalSlug?: string }) | null>(null);
  const plant =
    detail && detail.slug === slug
      ? detail
      : (publicSnapshot<Variety>('/plants/' + slug) ??
        publicSnapshot<Variety[]>('/plants')?.find((p) => p.slug === slug));
  const [error, setError] = useState('');

  useEffect(() => {
    if (!slug) return;
    let active = true;
    setPlant(null);
    setError('');
    apiFetch<Variety & { canonicalSlug?: string }>(`/plants/${slug}`)
      .then((p) => {
        if (!active) return;
        if (p.canonicalSlug && p.canonicalSlug !== slug) {
          navigate(`/plants/${p.canonicalSlug}`, { replace: true });
          return;
        }
        setPlant(p);
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Failed to load');
      });
    return () => {
      active = false;
    };
  }, [slug, navigate]);

  if (error) return <Retry />;
  if (!plant) return <div className="skeleton" />;

  const isHi = i18n.language === 'hi';

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <Link className="font-bold" to="/plants">
        ← {t('nav.plants')}
      </Link>
      <div className="bg-white rounded-2xl border border-stone-200/90 p-6 sm:p-10 shadow-xs space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-6">
          <div>
            <span className="px-2.5 py-1 rounded-md bg-[#E7F2EA] text-[#14452B] text-xs font-bold">
              {plant.category}
            </span>
            <h1 className="text-2xl sm:text-4xl font-extrabold text-[#17231C] mt-2">
              {(isHi && plant.nameHi) || plant.name}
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

        <div className="grid gap-6 md:grid-cols-2 items-center">
          <div>
            <div className="relative"><SavePlant id={plant.id} name={(isHi && plant.nameHi) || plant.name}/><PlantVisual key={plant.id} plant={plant} gallery /></div>
          </div>
          <div className="space-y-5">
            <p className="text-base text-[#17231C]/85 leading-relaxed">
              {(isHi && plant.descriptionHi) || plant.description}
            </p>

            {plant.expectedFruitingInfo && <p>{plant.expectedFruitingInfo}</p>}
            {isVarietyBookable(plant) && <Quantity key={plant.id} plant={plant} />}
          </div>
        </div>
        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F6F4EC] p-5 rounded-xl text-sm border border-stone-200/70">
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">
              {t('catalogue.plantAge')}
            </dt>
            <dd className="mt-1 font-medium">{plant.plantAge}</dd>
          </div>
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">
              {t('catalogue.rootstock')}
            </dt>
            <dd className="mt-1 font-medium">{plant.rootstockInfo}</dd>
          </div>
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">
              {t('catalogue.climate')}
            </dt>
            <dd className="mt-1 font-medium">{plant.climaticConditions}</dd>
          </div>
          <div>
            <dt className="font-bold text-[#14452B] text-xs uppercase tracking-wider">
              {t('catalogue.availableStock')}
            </dt>
            <dd className="mt-1 font-bold text-[#14452B] tabular-nums">
              {plant.availableQty.toLocaleString()} {t('catalogue.plantsAvailable')}
            </dd>
          </div>
        </dl>

        <div className="space-y-1.5">
          <h2 className="font-bold text-[#14452B]">{t('catalogue.plantingRec')}</h2>
          <p className="text-sm text-[#17231C]/80 leading-relaxed">
            {(isHi && plant.plantingGuideHi) || plant.plantingGuide}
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
            {!isVarietyBookable(plant) && (
              <span className="inline-flex items-center px-6 py-3 rounded-xl bg-stone-200 text-stone-600 text-sm font-bold cursor-not-allowed">
                {isHi ? 'अभी बुकिंग उपलब्ध नहीं है' : 'Booking currently unavailable'}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
