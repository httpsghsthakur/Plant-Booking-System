import { SavePlant } from './SavePlant';
import {useTilt} from './Interactions';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowUpRight, Minus, Plus } from 'lucide-react';
import { PlantImage } from './PlantImage';
import { apiFetch, publicSnapshot, formatInrFromPaise } from '../lib/api';
import { formatOfferPrice, getUnbookableMessage, isVarietyBookable } from '../lib/availability';
import type { Variety } from '../pages/customer/CataloguePages';

export function usePublicData<T>(path: string) {
  const [data, setData] = useState<T | undefined>(() => publicSnapshot<T>(path));
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setFailed(false);
    setData(publicSnapshot<T>(path));
    apiFetch<T>(path)
      .then((value) => {
        if (current) setData(value);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [path, attempt]);
  return { data, failed, retry: () => setAttempt((a) => a + 1) };
}
export function PlantList({ plants }: { plants?: Variety[] }) {
  const { i18n, t } = useTranslation();
  if (!plants) return <div className="plant-list" aria-busy="true" role="status" aria-label={i18n.language==='hi'?'पौधे लोड हो रहे हैं':'Loading plants'}>
    {[0,1,2].map(n=><div className="plant-placeholder" key={n} aria-hidden="true"><div/><div/><div/><div/></div>)}
  </div>;
  const hi = i18n.language === 'hi';
  return (
    <div className="plant-list">
      {plants.map((p, index) => {
        const name = (hi && p.nameHi) || p.name;
        return (
          <article className="plant-card" key={p.id}>
            <SavePlant id={p.id} name={name}/>
            <Link to={'/plants/' + p.slug}>
              <TiltingPlant plant={p} study={index % 3} />
              <small>
                {p.varietyCode} · {p.plantAge}
              </small>
              <h3>
                {name}
                <ArrowUpRight />
              </h3>
            </Link>
            <p>
              {formatOfferPrice(p.unitPricePaise)} / {t('home.perPlant')} · {p.availableQty} {t('home.available')}
            </p>
            <div className="actions">
              <Link className="outline-action" to={'/plants/' + p.slug}>
                {t('home.details')}
              </Link>
              {isVarietyBookable(p) ? (
                <Link className="action" to={'/booking/checkout?variety=' + p.id}>
                  {t('home.bookNow')}
                </Link>
              ) : (
                <small>{getUnbookableMessage(p)}</small>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}

function TiltingPlant({plant,study}:{plant:Variety;study:number}) {
 const tilt=useTilt();
 return <span className="tilting-plant" {...tilt}><PlantVisual plant={plant} study={study}/></span>
}

export function PlantVisual({
  plant,
  study = 1,
  gallery = false,
}: {
  plant: Variety;
  study?: number;
  gallery?: boolean;
}) {
  const hi = useTranslation().i18n.language === 'hi';
  const [active, setActive] = useState(0);
  const photos = [
    ...new Set([plant.imageUrl, ...(plant.images || []).map((i) => i.url)].filter((url): url is string => !!url)),
  ];
  const name = (hi && plant.nameHi) || plant.name;
  if (!photos.length)
    return (
      <span className="study">
        <img loading="lazy" width="620" height="620" alt="" src={'/study-' + study + '.webp'} />
        <span>{hi ? 'सांकेतिक चित्र' : 'Botanical illustration'}</span>
      </span>
    );
  return (
    <>
      <PlantImage
        loading={gallery ? 'eager' : 'lazy'}
        src={photos[active]}
        alt={plant.images?.find((i) => i.url === photos[active])?.altText || name}
        className="aspect-[4/3] w-full object-cover rounded-lg"
      />
      {gallery && photos.length > 1 && (
        <div className="actions mt-3">
          {photos.map((url, i) => (
            <button
              key={url}
              aria-pressed={active === i}
              aria-label={name + ' ' + (i + 1)}
              onClick={() => setActive(i)}
              className="aria-pressed:ring-2 ring-green-800 rounded-lg"
            >
              <PlantImage src={url} alt="" className="size-16 object-cover rounded-lg" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
export function Quantity({ plant }: { plant: Variety }) {
  const { t, i18n } = useTranslation(),
    hi = i18n.language === 'hi';
  const min = plant.minBookingQty,
    max = Math.min(plant.availableQty, plant.maxBookingQty);
  const [value, setValue] = useState(String(min));
  const qty = Number(value),
    valid = Number.isSafeInteger(qty) && qty >= min && qty <= max;
  const total = valid ? BigInt(plant.unitPricePaise!) * BigInt(qty) : 0n;
  return (
    <section className="quantity">
      <label htmlFor="qty">
        {hi ? 'पौधों की संख्या' : 'Plant quantity'} ({min}–{max})
      </label>
      <div className="actions">
        <button
          disabled={!valid || qty <= min}
          onClick={() => setValue(String(qty - 1))}
          aria-label={hi ? 'घटाएँ' : 'Decrease'}
        >
          <Minus />
        </button>
        <input
          id="qty"
          type="number"
          inputMode="numeric"
          min={min}
          max={max}
          value={value}
          aria-invalid={!valid}
          onChange={(e) => setValue(e.target.value)}
        />
        <button
          disabled={!valid || qty >= max}
          onClick={() => setValue(String(qty + 1))}
          aria-label={hi ? 'बढ़ाएँ' : 'Increase'}
        >
          <Plus />
        </button>
      </div>
      <p aria-live="polite">
        {valid ? (
          <>
            {hi ? 'कुल' : 'Subtotal'} <b>{formatInrFromPaise(total)}</b> · {hi ? '10% अग्रिम' : '10% advance'}{' '}
            <b>{formatInrFromPaise((total + 9n) / 10n)}</b>
          </>
        ) : hi ? (
          'मान्य संख्या भरें।'
        ) : (
          'Enter a quantity in range.'
        )}
      </p>
      {valid && (
        <Link className="action" to={'/booking/checkout?variety=' + plant.id + '&qty=' + qty}>
          {t('catalogue.prebookVariety')}
        </Link>
      )}
    </section>
  );
}
