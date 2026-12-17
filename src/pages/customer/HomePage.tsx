import {magnetic} from '../../components/Interactions';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CalendarDays, Clock3, ShieldCheck, Truck, Plus, MountainSnow } from 'lucide-react';
import { apiFetch, formatIstDate } from '../../lib/api';
import { getSeasonBadge } from '../../lib/availability';
import { Retry } from '../../components/Feedback';
import { PlantList, usePublicData } from '../../components/Plants';
import type { Variety } from './CataloguePages';

interface Season {
  name: string;
  nameHi?: string;
  status: string;
  bookingOpensAt: string;
  bookingClosesAt: string;
  expectedDispatchStart: string;
  expectedDispatchEnd: string;
}
function Alerts() {
  const hi = useTranslation().i18n.language === 'hi';
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [message, setMessage] = useState('');
  return (
    <form
      className="alerts"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          await apiFetch('/alerts/' + (saved ? 'unsubscribe' : 'subscribe'), {
            method: 'POST',
            body: JSON.stringify({ email }),
          });
          setSaved(!saved);
          setMessage(
            saved
              ? hi
                ? 'सूचना बंद हुई।'
                : 'Unsubscribed.'
              : hi
                ? 'सूचना के लिए ईमेल दर्ज हुआ। बुकिंग नहीं हुई है।'
                : 'Alert saved. This does not reserve plants.',
          );
        } catch {
          setMessage(hi ? 'अनुरोध विफल हुआ। फिर प्रयास करें।' : 'Could not update your alert. Please retry.');
        } finally {
          setBusy(false);
        }
      }}
    >
      <label htmlFor="alert-email">{hi ? 'बुकिंग खुलने की सूचना पाएँ' : 'Get an email when booking opens'}</label>
      <div className="actions">
        <input
          type="email"
          id="alert-email"
          required
          readOnly={saved || busy}
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <button className="action" aria-busy={busy} disabled={busy}>
          {saved ? (hi ? 'बंद करें' : 'Unsubscribe') : hi ? 'सूचित करें' : 'Notify me'}
        </button>
      </div>
      <p role="status">{message}</p>
    </form>
  );
}

export function HomePage() {
  const { t, i18n } = useTranslation(),
    hi = i18n.language === 'hi';
  const plants = usePublicData<Variety[]>('/plants');
  const seasons = usePublicData<Season[]>('/seasons');
  const season = seasons.data?.[0];
  const facts = [
    [CalendarDays, hi ? 'प्री-बुकिंग' : 'Pre-booking', hi ? 'सितंबर – नवंबर' : 'September – November'],
    [Clock3, hi ? 'आरक्षण' : 'Reservation hold', hi ? '24 घंटे' : '24 hours'],
    [ShieldCheck, hi ? 'अग्रिम भुगतान' : 'Advance payment', hi ? 'सत्यापन पर 10%' : '10% · manually verified'],
    [Truck, hi ? 'सामान्य प्रेषण' : 'Usual dispatch', hi ? 'मध्य दिसंबर – जनवरी' : 'Mid-December – January'],
  ] as const;
  return (
    <>
      <section className="landscape">
        <img
          src="/orchard.webp"
          srcSet="/orchard-small.webp 800w, /orchard.webp 1920w"
          sizes="100vw"
          alt=""
          fetchPriority="high"
        />
        <div className="wrap">
          <p className="kicker">
            <MountainSnow size={22} />
            {hi ? 'किश्तवाड़ · जम्मू और कश्मीर' : 'Kishtwar · Jammu & Kashmir'}
          </p>
          <h1>
            {hi ? 'कल की बगिया।' : 'Cultivating tomorrow.'}
            <br />
            <em>{hi ? 'जड़ें हिमालय में।' : 'Rooted in the Himalayas.'}</em>
          </h1>
          <p>
            {hi
              ? 'किश्तवाड़ की नर्सरी से अपने बाग़ के लिए कलमी अखरोट के पौधे चुनें।'
              : 'Choose grafted walnut plants for your orchard, grown in the Himalayan foothills of Kishtwar.'}
          </p>
          <div className="actions">
            <Link {...magnetic} className="action magnetic" to="/plants">
              {hi ? 'पौधे देखें' : 'Explore plants'}
              <ArrowRight size={18} />
            </Link>
            <Link className="outline-action" to="/account/bookings">
              {hi ? 'बुकिंग ट्रैक करें' : 'Track your booking'}
            </Link>
          </div>
          <p className="season-state min-h-6">
            {season ? (
              <>
                {(hi && season.nameHi) || season.name} · {getSeasonBadge(season.status).label}
              </>
            ) : seasons.failed ? (
              hi ? (
                'सत्र की जानकारी उपलब्ध नहीं है'
              ) : (
                'Season information unavailable'
              )
            ) : null}
          </p>
        </div>
        <small>{hi ? 'हिमालय का काल्पनिक चित्र' : 'Himalayan orchard illustration'}</small>
      </section>
      <div className="fact-strip">
        <dl className="wrap">
          {facts.map(([Icon, title, desc]) => (
            <div key={title}>
              <dt>
                <Icon strokeWidth={1.5} />
                {title}
              </dt>
              <dd>{desc}</dd>
            </div>
          ))}
        </dl>
      </div>
      <section className="wrap block-space">
        <div className="section-head">
          <div>
            <p className="kicker">{hi ? 'नर्सरी से' : 'From the nursery'}</p>
            <h2 className="editorial">{t('catalogue.title')}</h2>
          </div>
          <Link to="/plants">{t('home.viewCatalogue')}</Link>
        </div>
        {plants.failed ? (
          <Retry retry={plants.retry} />
        ) : plants.data?.length === 0 ? (
          <p>{t('home.noVarietiesDesc')}</p>
        ) : (
          <PlantList plants={plants.data?.slice(0, 3)} />
        )}
      </section>
      <section className="story" id="nursery">
        <div className="wrap block-space split">
          <div>
            <p className="kicker">{t('brand')}</p>
            <h2 className="editorial">{hi ? 'किश्तवाड़ से आपके बाग़ तक' : 'From Kishtwar to your orchard'}</h2>
            <p>
              {hi
                ? 'हमारी नर्सरी कलमी अखरोट के पौधों पर केंद्रित है। किस्म चुनने से पहले पौधे की आयु, मूलवृंत और जलवायु की जानकारी देखें। प्रेषण से पहले हमारी टीम पौधों की तैयारी अलग से जाँचती है।'
                : 'Our nursery in Kishtwar specialises in grafted walnut plants. Compare plant age, rootstock and climate guidance before choosing a variety. Our team checks plant readiness separately from payment before authorising dispatch.'}
            </p>
            <Link to="/contact">{hi ? 'हमसे बात करें' : 'Talk to the nursery'} ↗</Link>
          </div>
          <div>
            <h3>{hi ? 'बुकिंग सत्र' : 'Booking season'}</h3>
            {seasons.failed ? (
              <Retry retry={seasons.retry} />
            ) : season ? (
              <>
                <b>
                  {(hi && season.nameHi) || season.name} · {getSeasonBadge(season.status).label}
                </b>
                <p>
                  {t('hero.prebooking')} · {formatIstDate(season.bookingOpensAt)} –{' '}
                  {formatIstDate(season.bookingClosesAt)}
                </p>
                <p>
                  {t('hero.dispatchWindow')} {formatIstDate(season.expectedDispatchStart)} –{' '}
                  {formatIstDate(season.expectedDispatchEnd)}
                </p>
              </>
            ) : seasons.data ? (
              <p>{t('home.noVarietiesDesc')}</p>
            ) : (
              <div className="skeleton" />
            )}
            {seasons.data && season?.status !== 'OPEN' && <Alerts />}
          </div>
        </div>
      </section>
      <section className="wrap block-space">
        <h2 className="editorial">{t('home.howTitle')}</h2>
        <ol className="process">
          {[1, 2, 3].map((n) => (
            <li key={n}>
              <span>0{n}</span>
              <h3>{t('home.step' + n + 'Title')}</h3>
              <p>{t('home.step' + n + 'Desc')}</p>
            </li>
          ))}
        </ol>
      </section>
      <section className="wrap block-space split faq">
        <h2 className="editorial">{t('home.faqTitle')}</h2>
        <div>
          {[1, 2, 3].map((n) => (
            <details key={n}>
              <summary>
                {t('home.faq' + n + 'Q')}
                <Plus size={18} />
              </summary>
              <p>{t('home.faq' + n + 'A')}</p>
            </details>
          ))}
        </div>
      </section>
    </>
  );
}
