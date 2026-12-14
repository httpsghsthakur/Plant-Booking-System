import { useYearUrl } from '../../lib/seasonYear';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Download, RefreshCw } from 'lucide-react';
import { apiFetch, formatInrFromPaise as money, formatIstDateTime } from '../../lib/api';
import { ratio, csvCell } from './reportMath';

type Row = Record<string, string | number | boolean | string[] | null>;
type Option = { id: string; name: string };
type Report = {
  asOf: string;
  canExport: boolean;
  canDrill: boolean;
  canStock: boolean;
  seasons: Option[];
  plants: Option[];
  locations: Option[];
  summary: Record<
    | 'total'
    | 'valid'
    | 'confirmed'
    | 'paid'
    | 'handed'
    | 'cancelled'
    | 'expired'
    | 'historical'
    | 'short_advance'
    | 'plants'
    | 'customers'
    | 'repeat'
    | 'requested'
    | 'due_week'
    | 'past_start',
    number
  >;
  finance: Record<'value' | 'cancelled' | 'due' | 'overdue' | 'covered' | 'excess', string> | null;
  exceptions: Row | null;
  series: Row[];
  groups: Row[];
  varieties: Row[];
  cash: Row[];
  methods: Row[];
  aging: Row[];
  overdue: Row[];
  queue: Row[];
  operations: Row[];
  stock: Row[];
  lots: Row[];
};
const panel = 'min-w-0 rounded-2xl bg-white border border-stone-200 p-4 shadow-sm space-y-3';
const btn =
  'inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl border border-stone-200 font-semibold text-xs bg-white hover:bg-teal-50 disabled:opacity-50';
const field =
  'min-w-0 w-full rounded-lg border border-stone-200 bg-white p-2 text-xs font-medium text-stone-800';
const amounts = ['value', 'price', 'receipts', 'refunds', 'reversals', 'net', 'due'];
const pretty = (v: unknown) => String(v).replaceAll('_', ' ');
const show = (r: Row, key: string) => {
  const v = r[key];
  if (v == null) return '—';
  if (amounts.includes(key)) return money(String(v));
  if (Array.isArray(v)) return v.join(' · ') || 'None';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return v.toLocaleString('en-IN');
  return ['label', 'method', 'stage', 'readiness', 'qc'].includes(key) ? pretty(v) : v;
};
const integer = (v: Row[string] | undefined) => BigInt(String(v ?? 0));
const sum = (rows: Row[], key: string) => rows.reduce((a, r) => a + integer(r[key]), 0n);
function Cards({ items }: { items: Record<string, string | number> }) {
  return (
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
      {Object.entries(items).map(([label, value], i) => (
        <div
          key={label}
          className={
            'rounded-2xl border p-4 min-w-0 ' +
            (i ? 'bg-white border-stone-200' : 'bg-[#123f30] border-[#123f30] text-white')
          }
        >
          <p className="text-xs opacity-80">{label}</p>
          <p className="text-xl font-bold tabular-nums mt-2 break-words">{value.toLocaleString('en-IN')}</p>
        </div>
      ))}
    </div>
  );
}
function Bars({
  title,
  rows,
  metric,
  accent = false,
}: {
  title: string;
  rows: Row[];
  metric: string;
  accent?: boolean;
}) {
  const peak = rows.reduce((a, r) => (integer(r[metric]) > a ? integer(r[metric]) : a), 0n);
  return (
    <section className={panel}>
      <h3 className="font-bold text-sm">{title}</h3>
      {!rows.length && <p>No matching activity</p>}
      {rows.map((r, i) => (
        <div key={i}>
          <div className="flex justify-between gap-2 mb-1 text-xs">
            <span className="break-words">{show(r, 'label')}</span>
            <b>{show(r, metric)}</b>
          </div>
          <div className="rounded-full h-2 bg-stone-100 overflow-hidden">
            <div
              className={'h-full rounded-full ' + (accent ? 'bg-amber-600' : 'bg-emerald-700')}
              style={{ width: peak ? ratio(integer(r[metric]), peak) : 0 }}
            />
          </div>
        </div>
      ))}
    </section>
  );
}
function Table({
  title,
  rows,
  columns,
  download,
}: {
  title: string;
  rows: Row[];
  columns: string;
  download: boolean;
}) {
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState({ key: '', dir: 1 });
  const keys = columns.split(' ').filter((k) => rows.some((r) => r[k] != null));
  const filtered = rows.filter((r) =>
    keys.some((k) => show(r, k).toLowerCase().includes(query.toLowerCase())),
  );
  const k = sort.key;
  if (k)
    filtered.sort(
      (a, b) =>
        sort.dir *
        (amounts.includes(k)
          ? Number(integer(a[k]) > integer(b[k])) - Number(integer(a[k]) < integer(b[k]))
          : String(a[k]).localeCompare(String(b[k]), 'en', { numeric: true })),
    );
  const p = Math.min(page, Math.max(0, Math.ceil(filtered.length / 12) - 1));
  const save = () => {
    const csv = [
      keys.map((key) => key + (amounts.includes(key) ? ' (paise)' : '')),
      ...filtered.map((row) => keys.map((key) => row[key] ?? '')),
    ]
      .map((line) => line.map(csvCell).join(','))
      .join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
    a.download = title + '.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <section className={panel}>
      <div className="flex items-center gap-2 flex-wrap">
        <h3 className="font-bold text-sm mr-auto">
          {title} · {filtered.length}
        </h3>
        {rows.length > 0 && (
          <>
            <label>
              <input
                aria-label={'Search ' + title}
                placeholder="Search rows"
                className={field}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPage(0);
                }}
              />
            </label>
            {download && (
              <button className={btn} disabled={!filtered.length} onClick={save}>
                <Download size={14} /> CSV
              </button>
            )}
          </>
        )}
      </div>
      {!filtered.length ? (
        <p>No matching rows</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs tabular-nums whitespace-nowrap">
            <thead className="bg-stone-50 text-stone-600">
              <tr>
                {keys.map((key) => (
                  <th key={key} aria-sort={k === key ? (sort.dir > 0 ? 'ascending' : 'descending') : 'none'}>
                    <button
                      className="capitalize p-3"
                      onClick={() => {
                        setSort({ key, dir: k === key ? -sort.dir : 1 });
                        setPage(0);
                      }}
                    >
                      {pretty(key)} {k === key ? (sort.dir > 0 ? '↑' : '↓') : '↕'}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.slice(p * 12, p * 12 + 12).map((r, i) => (
                <tr className="border-t border-stone-100 hover:bg-emerald-50" key={i}>
                  {keys.map((key) => (
                    <td
                      key={key}
                      className={
                        'p-3 ' + (key === 'available' && Number(r[key]) < 0 ? 'text-red-700 font-bold' : '')
                      }
                    >
                      {key === 'label' && r.id && ['Overdue orders', 'Handover queue'].includes(title) ? (
                        <Link className="underline text-teal-800" to={'/admin/bookings?bookingId=' + r.id}>
                          {show(r, key)}
                        </Link>
                      ) : (
                        show(r, key)
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {filtered.length > 12 && (
        <div className="flex items-center justify-end gap-3">
          <button className={btn} disabled={!p} onClick={() => setPage(p - 1)}>
            Previous
          </button>
          {p + 1} / {Math.ceil(filtered.length / 12)}
          <button className={btn} disabled={(p + 1) * 12 >= filtered.length} onClick={() => setPage(p + 1)}>
            Next
          </button>
        </div>
      )}
    </section>
  );
}

const blank = { seasonId: '', varietyId: '', locationId: '', source: '', from: '', to: '' };
const two = 'grid gap-4 md:grid-cols-2';
export function AdminAnalyticsPage() {
  const yearUrl = useYearUrl();
  const [draft, setDraft] = useState(blank);
  const [params, setParams] = useState(blank);
  const [tab, setTab] = useState('Overview');
  const [data, setData] = useState<Report>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    setError('');
    const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v));
    apiFetch<Report>(yearUrl('/admin/analytics/summary?' + query), { signal: ctl.signal, cache: 'no-store' })
      .then((d) => {
        if (!ctl.signal.aborted) setData(d);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) setError(e.message || 'Unable to load report');
      })
      .finally(() => {
        if (!ctl.signal.aborted) setLoading(false);
      });
    return () => ctl.abort();
  }, [yearUrl, params]);
  const select = (key: keyof typeof draft, label: string, options: Option[] = []) => (
    <label className="space-y-1">
      {label}
      <select
        className={field}
        value={draft[key]}
        onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
      >
        <option value="">All</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
  const changed = JSON.stringify(draft) !== JSON.stringify(params);
  return (
    <main className="space-y-4 min-w-0 text-xs text-stone-700">
      <header className="flex items-center gap-3 justify-between flex-wrap">
        <div>
          <h1 className="text-2xl text-[#14452B] font-bold">Business analytics</h1>
          <p className="mt-1">
            {data ? 'Snapshot · ' + formatIstDateTime(data.asOf) : 'Booking, finance and nursery performance'}
          </p>
        </div>
        <button className={btn} onClick={() => setParams({ ...params })}>
          <RefreshCw size={14} />
          Refresh
        </button>
      </header>
      <form
        className={panel}
        onSubmit={(e) => {
          e.preventDefault();
          setParams({ ...draft });
        }}
      >
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {select('seasonId', 'Season', data?.seasons)}
          {select('varietyId', 'Variety', data?.plants)}
          {select(
            'source',
            'Source',
            'ONLINE_WEB ADMIN_MANUAL TELEPHONE WHATSAPP FARM_VISIT OFFLINE HISTORICAL_IMPORT'
              .split(' ')
              .map((id) => ({ id, name: pretty(id) })),
          )}
          {(['from', 'to'] as const).map((k) => (
            <label key={k} className="space-y-1 capitalize">
              {k} · IST
              <input
                className={field}
                type="date"
                value={draft[k]}
                min={k === 'to' ? draft.from : undefined}
                onChange={(e) => setDraft({ ...draft, [k]: e.target.value })}
              />
            </label>
          ))}
          {data?.canStock && select('locationId', 'Stock location', data.locations)}
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          <button className="bg-[#14452B] rounded-xl px-4 py-2 text-white font-bold">Apply filters</button>
          <button
            className={btn}
            type="button"
            onClick={() => {
              setParams({ ...blank });
              setDraft(blank);
            }}
          >
            Clear
          </button>
          {changed ? (
            <b className="text-amber-800">Filters changed · apply to update results</b>
          ) : (
            <span>
              By booking date. Includes historical orders, excludes archived orders. Variety matches whole
              orders except in variety rows.
            </span>
          )}
        </div>
      </form>
      {loading ? (
        <p role="status" className={panel}>
          Calculating report…
        </p>
      ) : error ? (
        <p role="alert" className={panel}>
          {error}
        </p>
      ) : (
        data && <Results key={JSON.stringify(params)} data={data} selected={tab} onTab={setTab} />
      )}
    </main>
  );
}
function Results({
  data: d,
  selected,
  onTab,
}: {
  data: Report;
  selected: string;
  onTab: (tab: string) => void;
}) {
  const { summary: s, finance: f, exceptions: x } = d;
  const tabs = [
    'Overview',
    'Customers',
    'Demand',
    ...(f ? ['Finance'] : []),
    ...(d.canStock ? ['Inventory'] : []),
    'Dispatch',
  ];
  const tab = tabs.includes(selected) ? selected : 'Overview';
  const table = (title: string, rows: Row[], columns: string) => (
    <Table key={title} title={title} rows={rows} columns={columns} download={d.canExport} />
  );
  const group = (name: string) =>
    d.groups
      .filter((r) => r.kind === name)
      .map((r) => ({ ...r, conversion: ratio(BigInt(String(r.confirmed)), BigInt(String(r.valid))) }));
  const breakdown = (name: string) =>
    table(name, group(name), 'label orders valid confirmed conversion plants fulfilled customers value');
  const receipts = sum(d.cash, 'receipts'),
    refunds = sum(d.cash, 'refunds'),
    reversed = sum(d.cash, 'reversals');
  const cash = d.cash.map((r) => ({
    ...r,
    net: String(integer(r.receipts) - integer(r.refunds) - integer(r.reversals)),
  }));
  return (
    <>
      <nav className="flex gap-2 overflow-auto pb-1" aria-label="Reports">
        {tabs.map((t) => (
          <button
            key={t}
            aria-pressed={t === tab}
            onClick={() => onTab(t)}
            className={t === tab ? 'rounded-xl bg-[#14452B] px-4 py-2 text-white font-bold' : btn}
          >
            {t}
          </button>
        ))}
      </nav>
      {!s.total && tab !== 'Inventory' && <p className={panel}>No bookings match this selection.</p>}
      {tab === 'Overview' && (
        <>
          <Cards
            items={{
              'Confirmed orders': s.confirmed,
              'Valid → confirmed': ratio(BigInt(s.confirmed), BigInt(s.valid)),
              'Confirmed plants': s.plants,
              ...(f ? { 'Confirmed value': money(f.value) } : { 'Handed over': s.handed }),
            }}
          />
          <div className={two}>
            <Bars
              title="Booking progress · counts"
              rows={(['total', 'valid', 'confirmed', 'paid', 'handed'] as const).map((k, i) => ({
                label:
                  ['All orders', 'Valid', 'Confirmed', 'Fully paid · confirmed', 'Handed over · confirmed'][
                    i
                  ] ?? k,
                count: s[k],
              }))}
              metric="count"
            />
            <Bars
              title="Confirmed plants · last six active months"
              rows={d.series.slice(-6)}
              metric="plants"
              accent
            />
          </div>
          <Cards
            items={{
              Cancelled: s.cancelled,
              Expired: s.expired,
              'Historical orders': s.historical,
              'Below advance · some credit': s.short_advance,
            }}
          />
          {table('Monthly bookings', d.series, 'label orders confirmed plants value')}
          {breakdown('Booking')}
          {breakdown('Payment')}
        </>
      )}
      {tab === 'Customers' && (
        <>
          <Cards
            items={{
              'Distinct buyers': s.customers,
              'One order': s.customers - s.repeat,
              'Repeat buyers': s.repeat,
              'Repeat rate': ratio(BigInt(s.repeat), BigInt(s.customers)),
            }}
          />
          <p>
            Buyers count once per group with at least one valid order. Repeat buyers have two or more valid
            orders in this selection. District and category use the current customer profile.
          </p>
          <div className={two}>
            {['District', 'Source'].map((name) => (
              <Bars
                key={name}
                title={name + ' · top by orders'}
                rows={group(name).slice(0, 8)}
                metric="orders"
              />
            ))}
          </div>
          {breakdown('Source')}
          {breakdown('District')}
          {breakdown('Customer type')}
        </>
      )}
      {tab === 'Demand' && (
        <>
          <div className={two}>
            <Bars title="Most requested · all orders" rows={d.varieties.slice(0, 8)} metric="requested" />
            <Bars
              title="Top confirmed varieties · units"
              rows={[...d.varieties].sort((a, b) => Number(b.confirmed) - Number(a.confirmed)).slice(0, 8)}
              metric="confirmed"
              accent
            />
          </div>
          <p>
            Variety values use confirmed line totals before order-level charges. Price is the weighted average
            per valid plant rounded to the nearest paise. Requested includes expired and cancelled lines.
          </p>
          {table(
            'Variety performance',
            d.varieties,
            'label code active requested confirmed handed cancelled expired price value names',
          )}
        </>
      )}

      {tab === 'Finance' && f && x && (
        <>
          <Cards
            items={{
              'Net credited': money(receipts - refunds - reversed),
              'Verified receipts': money(receipts),
              Refunds: money(refunds),
              Reversals: money(reversed),
            }}
          />
          <Cards
            items={{
              'Outstanding · open confirmed': money(f.due),
              'Past deadline': money(f.overdue),
              'Covered · confirmed': money(f.covered),
              'Overpayments · valid': money(f.excess),
            }}
          />
          <p>
            Cash includes all ledger activity on selected bookings, grouped by posting week (Monday IST). Net
            excludes adjustments. Outstanding uses each open confirmed order separately. Aging uses the
            season’s final payment deadline.
          </p>
          <div className={two}>
            <Bars title="Receipts · last eight active weeks" rows={cash.slice(-8)} metric="receipts" />
            <Bars title="Outstanding by age" rows={d.aging} metric="value" accent />
          </div>
          <Cards
            items={{
              'Proofs in review': String(x.pending),
              'Pending allocations': money(String(x.claimed)),
              'Duplicate flags': String(x.duplicates),
              'Approved refunds awaiting payout': String(x.awaiting_refunds),
              'Reversed payments': String(x.reversed),
              'Cancelled order value': money(f.cancelled),
              'Coverage · confirmed': ratio(BigInt(f.covered), BigInt(f.value)),
            }}
          />
          {table('Weekly ledger', cash, 'label receipts refunds reversals net')}
          {table('Receipts by method', d.methods, 'label account payments value')}
          {table('Balance aging', d.aging, 'label orders value')}
          {d.canDrill && table('Overdue orders', d.overdue, 'label late value')}
        </>
      )}
      {tab === 'Inventory' && (
        <>
          <p>
            Current balances by season, variety and location. Booking dates and sources do not filter
            inventory. Available is ready QC-passed stock after holds, unassigned allocations and buffer.
            Negative balances flag discrepancies.
          </p>
          <Cards
            items={{
              'Available · active varieties': sum(
                d.stock.filter((r) => r.active && Number(r.available) > 0),
                'available',
              ).toLocaleString('en-IN'),
              'Physical stock': sum(d.stock, 'physical').toLocaleString('en-IN'),
              'Future stock': sum(d.stock, 'future').toLocaleString('en-IN'),
              'Negative balances': d.stock.filter((r) => Number(r.available) < 0).length,
            }}
          />
          <div className={two}>
            <Bars
              title="Stock and commitments"
              rows={['physical', 'passed', 'holds', 'allocated', 'buffer', 'future'].map((k) => ({
                label: k,
                count: String(sum(d.stock, k)),
              }))}
              metric="count"
            />
            <Bars
              title="Losses · plants"
              rows={['damaged', 'rejected', 'mortality'].map((k) => ({
                label: k,
                count: String(sum(d.stock, k)),
              }))}
              metric="count"
              accent
            />
          </div>
          {table(
            'Stock balances',
            d.stock,
            'label location season active physical passed pending holds allocated buffer available future damaged rejected mortality',
          )}
          {table(
            'Lot readiness',
            d.lots,
            'code label location season qc readiness initial remaining expected',
          )}
        </>
      )}
      {tab === 'Dispatch' && (
        <>
          <Cards
            items={{
              'Starts within 7 days': s.due_week,
              'Past start date': s.past_start,
              'Handed over · confirmed': s.handed,
              'Open handovers': String(sum(d.operations, 'orders')),
            }}
          />
          <p>
            Start date uses the later of the individual handover date and season opening for dispatch. Flags
            are planning indicators. Check release eligibility before handover.
          </p>
          <div className={two}>
            <Bars title="Fulfilment · orders" rows={group('Fulfilment')} metric="orders" />
            <Bars
              title="Delivery preference · valid plants"
              rows={group('Delivery')}
              metric="plants"
              accent
            />
          </div>
          {table('Open confirmed orders', d.operations, 'stage method orders unpaid')}
          {d.canDrill && table('Handover queue', d.queue, 'label scheduled method stage due flags')}
          {breakdown('Fulfilment')}
          {breakdown('Delivery')}
        </>
      )}
      <footer className="text-stone-600 leading-relaxed border-t pt-3">
        Valid excludes cancelled and expired bookings. Confirmed means confirmed or completed with the
        required advance covered by net credits. Value is confirmed order value. Grouped plants and fulfilled
        units count valid orders. Empty rates have no denominator. Only permitted sections are shown.
      </footer>
    </>
  );
}
