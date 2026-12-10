import { PlantImage } from '../../components/PlantImage';
import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  HelpCircle,
  Mountain,
  ShieldCheck,
  Sprout,
  Truck,
} from 'lucide-react';
import { apiFetch } from '../../lib/api';
import { formatOfferPrice, getSeasonBadge, getUnbookableMessage, isVarietyBookable } from '../../lib/availability';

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
  imageUrl?: string | null;
  currentSeasonName: string | null;
  currentSeasonStatus?: string | null;
  bookable?: boolean;
  unbookableReason?: string | null;
}

interface SeasonInfo {
  id: string;
  name: string;
  nameHi?: string;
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
  const [openFaq, setOpenFaq] = useState<number>(0);
  const [alertEmail, setAlertEmail] = useState('');
  const [alertStatus, setAlertStatus] = useState<'idle' | 'saving' | 'saved' | 'unsubscribed' | 'error'>('idle');
  const [alertMsg, setAlertMsg] = useState('');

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

  const isHi = i18n.language === 'hi';
  const locale = isHi ? 'hi-IN' : 'en-IN';

  const faqs = [
    { q: t('home.faq1Q'), a: t('home.faq1A') },
    { q: t('home.faq2Q'), a: t('home.faq2A') },
    { q: t('home.faq3Q'), a: t('home.faq3A') },
  ];

  return (
    <div className="space-y-20 pb-14">
      {/* Editorial Orchard Hero */}
      <section className="kgn-contour-bg text-white border-b border-[#081F13]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-14 sm:py-20 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          <div className="lg:col-span-7 space-y-6">
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/15 text-[#DFC085] text-xs font-semibold tracking-wide">
              <Sprout className="w-3.5 h-3.5" />
              <span>
                {season
                  ? `${isHi && season.nameHi ? season.nameHi : season.name} • ${t('hero.prebooking')} ${season.status}`
                  : t('hero.badge')}
              </span>
            </div>

            <h1 className="font-display text-3xl sm:text-5xl lg:text-[3.35rem] font-bold tracking-tight leading-[1.12] text-[#FDFCF8]">
              {isHi ? t('hero.title') : 'Grafted walnut saplings from Kishtwar'}
            </h1>

            <p className="text-base sm:text-lg text-[#E8E2D0]/85 max-w-2xl leading-relaxed">
              {t('hero.subtitle')}
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              {season?.status === 'OPEN' ? (
                <>
                  <Link
                    to="/booking/checkout"
                    className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-[#C69D58] text-[#0B2618] font-bold text-sm hover:bg-[#d6b273] transition-colors shadow-sm active:scale-[0.98]"
                  >
                    {t('hero.ctaSecondary')}
                    <ArrowRight className="w-4 h-4" />
                  </Link>
                  <Link
                    to="/plants"
                    className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-white/10 border border-white/25 text-white font-semibold text-sm hover:bg-white/18 transition-colors active:scale-[0.98]"
                  >
                    {t('hero.cta')}
                  </Link>
                </>
              ) : (
                <Link
                  to="/plants"
                  className="inline-flex items-center gap-2 px-6 py-3.5 rounded-xl bg-[#C69D58] text-[#0B2618] font-bold text-sm hover:bg-[#d6b273] transition-colors shadow-sm active:scale-[0.98]"
                >
                  Browse varieties
                  <ArrowRight className="w-4 h-4" />
                </Link>
              )}
              {(() => {
                const badge = getSeasonBadge(season?.status);
                return (
                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold border ${
                      badge.tone === 'open'
                        ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/40'
                        : badge.tone === 'paused'
                          ? 'bg-amber-500/20 text-amber-200 border-amber-400/40'
                          : 'bg-white/10 text-white/80 border-white/20'
                    }`}
                  >
                    <span
                      className={`w-2 h-2 rounded-full ${
                        badge.tone === 'open' ? 'bg-emerald-400' : badge.tone === 'paused' ? 'bg-amber-400' : 'bg-stone-400'
                      }`}
                    />
                    {badge.label}
                  </span>
                );
              })()}
            </div>

            {season?.status !== 'OPEN' && (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setAlertStatus('saving');
                  setAlertMsg('');
                  try {
                    await apiFetch('/alerts/subscribe', {
                      method: 'POST',
                      body: JSON.stringify({ email: alertEmail }),
                    });
                    setAlertStatus('saved');
                    setAlertMsg('Subscribed. We will email you when priced stock reopens (not a reservation).');
                  } catch (err) {
                    setAlertStatus('error');
                    setAlertMsg(err instanceof Error ? err.message : 'Could not save alert');
                  }
                }}
                className="mt-4 p-3.5 rounded-xl bg-white/10 border border-white/15 max-w-xl space-y-2"
              >
                <p className="text-xs font-semibold text-[#DFC085]">
                  Notify me when I can book (alert only — not a reservation)
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="email"
                    required
                    aria-label="Email for booking reopen alert"
                    placeholder="Enter your email address"
                    value={alertEmail}
                    onChange={(e) => setAlertEmail(e.target.value)}
                    className="flex-1 min-w-[190px] px-3 py-2 rounded-lg bg-white text-[#17231C] text-xs focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={alertStatus === 'saving'}
                    className="px-4 py-2 rounded-lg bg-[#C69D58] text-[#0B2618] text-xs font-bold hover:bg-[#d6b273]"
                  >
                    {alertStatus === 'saving' ? 'Saving...' : 'Notify Me'}
                  </button>
                  {alertStatus === 'saved' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch('/alerts/unsubscribe', {
                          method: 'POST',
                          body: JSON.stringify({ email: alertEmail }),
                        });
                        setAlertStatus('unsubscribed');
                        setAlertMsg('You have been unsubscribed from reopen alerts.');
                      }}
                      className="px-3 py-2 rounded-lg border border-white/25 text-white text-xs hover:bg-white/10"
                    >
                      Opt out
                    </button>
                  )}
                </div>
                {alertMsg && <p className="text-[11px] text-[#E8E2D0]">{alertMsg}</p>}
              </form>
            )}

            {/* Grounded Nursery Trust Strip */}
            <div className="pt-6 border-t border-white/15 grid grid-cols-3 gap-4 max-w-xl text-xs">
              <div>
                <p className="text-[#C69D58] font-semibold flex items-center gap-1">
                  <Mountain className="w-3.5 h-3.5" /> Kishtwar, J&amp;K
                </p>
                <p className="text-white/70 mt-0.5">Himalayan rootstock</p>
              </div>
              <div>
                <p className="text-[#C69D58] font-semibold">10% Advance</p>
                <p className="text-white/70 mt-0.5">Locks nursery lot</p>
              </div>
              <div>
                <p className="text-[#C69D58] font-semibold">Dec – Jan</p>
                <p className="text-white/70 mt-0.5">Dormant-season dispatch</p>
              </div>
            </div>
          </div>

          {/* Booking Charter Card */}
          <div className="lg:col-span-5 bg-[#FDFCF8] text-[#17231C] rounded-2xl border border-[#DFD9C8] p-6 sm:p-7 shadow-xl space-y-5">
            <div className="flex items-center justify-between border-b border-[#E5E0D3] pb-3.5">
              <h2 className="font-display font-bold text-xl text-[#0E3320]">{t('hero.rulesTitle')}</h2>
              <span className="text-[11px] font-bold uppercase tracking-wider px-2.5 py-1 rounded bg-[#E7EFE9] text-[#123B26]">
                Nursery Policy
              </span>
            </div>

            <div className="space-y-4 text-sm">
              <div className="flex items-start gap-3.5">
                <span className="w-8 h-8 rounded-lg bg-[#F3EFE4] border border-[#E2DDD0] flex items-center justify-center shrink-0 mt-0.5">
                  <Clock className="w-4 h-4 text-[#5C3D24]" />
                </span>
                <div>
                  <p className="font-bold text-[#17231C]">{t('rules.resTitle')}</p>
                  <p className="text-xs text-[#17231C]/70 leading-relaxed mt-0.5">{t('rules.resDesc')}</p>
                </div>
              </div>
              <div className="flex items-start gap-3.5">
                <span className="w-8 h-8 rounded-lg bg-[#EBF2ED] border border-[#D4E2D8] flex items-center justify-center shrink-0 mt-0.5">
                  <CheckCircle2 className="w-4 h-4 text-[#123B26]" />
                </span>
                <div>
                  <p className="font-bold text-[#17231C]">{t('rules.advTitle')}</p>
                  <p className="text-xs text-[#17231C]/70 leading-relaxed mt-0.5">{t('rules.advDesc')}</p>
                </div>
              </div>
              <div className="flex items-start gap-3.5">
                <span className="w-8 h-8 rounded-lg bg-[#F5EFE2] border border-[#E5D7BC] flex items-center justify-center shrink-0 mt-0.5">
                  <Truck className="w-4 h-4 text-[#8C6220]" />
                </span>
                <div>
                  <p className="font-bold text-[#17231C]">{t('rules.fullTitle')}</p>
                  <p className="text-xs text-[#17231C]/70 leading-relaxed mt-0.5">{t('rules.fullDesc')}</p>
                </div>
              </div>
            </div>

            {season && (
              <div className="pt-4 border-t border-[#E5E0D3] flex items-center justify-between text-xs">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[#123B26]">
                  <Calendar className="w-4 h-4 text-[#C69D58]" /> {t('hero.dispatchWindow')}
                </span>
                <span className="font-bold text-[#17231C] tabular-nums">
                  {new Date(season.expectedDispatchStart).toLocaleDateString(locale, { month: 'short', day: 'numeric' })} –{' '}
                  {new Date(season.expectedDispatchEnd).toLocaleDateString(locale, { month: 'short', day: 'numeric', year: 'numeric' })}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Available Walnut Plants */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 space-y-7">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2DDD0] pb-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#5C3D24]">
              Certified Nursery Stock
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#17231C] mt-1">{t('nav.plants')}</h2>
            <p className="text-sm text-[#17231C]/70 mt-1">{t('home.availableSub')}</p>
          </div>
          <Link
            to="/plants"
            className="inline-flex items-center gap-1.5 text-sm font-bold text-[#123B26] hover:text-[#5C3D24] transition-colors"
          >
            <span>{t('home.viewCatalogue')}</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-56 rounded-2xl bg-[#FDFCF8] animate-pulse border border-[#E2DDD0]" />
            ))}
          </div>
        ) : plants.length === 0 ? (
          <div className="kgn-card rounded-2xl p-10 text-center space-y-2">
            <Sprout className="w-8 h-8 mx-auto text-[#123B26]" />
            <p className="font-bold text-[#17231C]">{t('home.noVarieties')}</p>
            <p className="text-sm text-[#17231C]/65">{t('home.noVarietiesDesc')}</p>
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
                  {/* Specimen Header Bar */}
                  <div className="px-5 py-3 bg-[#F3EFE4] border-b border-[#E2DDD0] flex items-center justify-between text-xs">
                    <span className="px-2.5 py-0.5 rounded-md bg-[#123B26] text-[#FDFCF8] font-bold tracking-wide">
                      {p.varietyCode}
                    </span>
                    <span className="inline-flex items-center gap-1.5 font-semibold tabular-nums text-[#17231C]/80">
                      <span
                        className={`w-2 h-2 rounded-full ${bookable ? 'bg-emerald-600' : 'bg-amber-500'}`}
                      />
                      {bookable ? `${p.availableQty.toLocaleString(locale)} ${t('home.available')}` : getSeasonBadge(p.currentSeasonStatus).label}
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

                  <div className="p-6 space-y-2 flex-1">
                    <h3 className="font-display text-xl font-bold text-[#17231C] leading-snug">
                      {isHi ? p.nameHi : p.name}
                    </h3>
                    <p className="text-xs italic text-[#5C3D24]/85">{p.botanicalName}</p>
                    <p className="text-xs text-[#17231C]/75 pt-1">
                      {p.plantAge} • {p.category}
                    </p>
                    {unbookableMsg && (
                      <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200/80 rounded-lg px-2.5 py-1.5 mt-2">
                        {unbookableMsg}
                      </p>
                    )}
                  </div>

                  <div className="px-6 py-4 bg-[#FAF8F2] border-t border-[#E5E0D3] flex items-center justify-between">
                    <div>
                      <p className="text-xl font-extrabold text-[#123B26] tabular-nums">
                        {formatOfferPrice(p.unitPricePaise)}
                      </p>
                      <p className="text-[11px] text-[#17231C]/60">{t('home.perPlant')}</p>
                    </div>
                    <div className="flex gap-2">
                      <Link
                        to={`/plants/${p.slug}`}
                        className="px-3.5 py-2 rounded-xl border border-[#D4CEC0] bg-white text-xs font-semibold hover:bg-[#F3EFE4] transition-colors"
                      >
                        {t('home.details')}
                      </Link>
                      {bookable ? (
                        <Link
                          to={`/booking/checkout?variety=${p.id}`}
                          className="px-4 py-2 rounded-xl bg-[#123B26] text-white text-xs font-bold hover:bg-[#0B2618] transition-colors active:scale-[0.98]"
                        >
                          {t('home.bookNow')}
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
      </section>

      {/* Editorial 3-Step Orchard Booking Rhythm */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6">
        <div className="kgn-card rounded-2xl p-6 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-4 space-y-3">
            <p className="text-[11px] font-bold uppercase tracking-widest text-[#5C3D24]">
              How Allotment Works
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#17231C] leading-tight">
              {t('home.howTitle')}
            </h2>
            <p className="text-xs text-[#17231C]/70 leading-relaxed">
              Every reservation is tracked from advance verification through dormant-season lifting and dispatch.
            </p>
          </div>
          <div className="lg:col-span-8 grid grid-cols-1 md:grid-cols-3 gap-5 text-sm">
            <div className="p-5 rounded-xl bg-[#F6F3EA] border border-[#E2DDD0] space-y-2.5">
              <span className="inline-flex w-7 h-7 rounded-lg bg-[#123B26] text-[#DFC085] text-xs font-bold items-center justify-center">
                01
              </span>
              <h3 className="font-bold text-[#17231C]">{t('home.step1Title')}</h3>
              <p className="text-xs text-[#17231C]/75 leading-relaxed">{t('home.step1Desc')}</p>
            </div>
            <div className="p-5 rounded-xl bg-[#F6F3EA] border border-[#E2DDD0] space-y-2.5">
              <span className="inline-flex w-7 h-7 rounded-lg bg-[#123B26] text-[#DFC085] text-xs font-bold items-center justify-center">
                02
              </span>
              <h3 className="font-bold text-[#17231C]">{t('home.step2Title')}</h3>
              <p className="text-xs text-[#17231C]/75 leading-relaxed">{t('home.step2Desc')}</p>
            </div>
            <div className="p-5 rounded-xl bg-[#F6F3EA] border border-[#E2DDD0] space-y-2.5">
              <span className="inline-flex w-7 h-7 rounded-lg bg-[#123B26] text-[#DFC085] text-xs font-bold items-center justify-center">
                03
              </span>
              <h3 className="font-bold text-[#17231C]">{t('home.step3Title')}</h3>
              <p className="text-xs text-[#17231C]/75 leading-relaxed">{t('home.step3Desc')}</p>
            </div>
          </div>
        </div>
      </section>

      {/* Interactive FAQ Accordion */}
      <section className="max-w-4xl mx-auto px-4 sm:px-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <HelpCircle className="w-5 h-5 text-[#123B26]" />
          <h2 className="font-display text-2xl font-bold text-[#17231C]">{t('home.faqTitle')}</h2>
        </div>
        <div className="space-y-3">
          {faqs.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q} className="kgn-card rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? -1 : idx)}
                  className="w-full px-5 py-4 flex items-center justify-between gap-4 text-left hover:bg-[#FAF8F2] transition-colors"
                >
                  <span className="font-bold text-sm text-[#17231C] flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-[#123B26] shrink-0" />
                    {item.q}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#17231C]/60 shrink-0 transition-transform duration-200 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 pb-4 pt-1 text-xs text-[#17231C]/75 leading-relaxed pl-11 border-t border-[#ECE7DA]">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
