import { PastDispatches } from './PastDispatches';
import { useYearUrl } from '../../lib/seasonYear';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch, formatInrFromPaise as money, formatIstDateTime } from '../../lib/api';

type Details = Record<string, string | number | boolean | null>;
type Entry = Details & { kind: string; created_at: string; public_reference?: string };
type Profile = { customer: Details; canCreate: boolean; sections: string[]; events: Entry[] };
const label = (key: string) => key.replace(/_paise$/, '').replaceAll('_', ' ');
function format(key: string, value: unknown): string {
  if (value == null || value === '') return '—';
  if (typeof value === 'object')
    return Object.entries(value)
      .map(([k, v]) => label(k) + ' · ' + format(k, v))
      .join(', ');
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (key.endsWith('_paise')) return money(String(value));
  if (/(_at|_date|_deadline)$/.test(key)) return formatIstDateTime(String(value));
  return String(value);
}
function Fields({ record, skip = [] }: { record: Details; skip?: string[] }) {
  return (
    <dl className="grid gap-x-4 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
      {Object.entries(record)
        .filter(([k, v]) => v != null && !skip.includes(k))
        .map(([k, v]) => (
          <div key={k} className="min-w-0">
            <dt className="capitalize text-stone-500">{label(k)}</dt>
            <dd className="mt-0.5 font-medium whitespace-pre-wrap break-words">{format(k, v)}</dd>
          </div>
        ))}
    </dl>
  );
}
const button = 'px-3 py-2 rounded-lg border border-stone-200 font-semibold';
export function CustomerProfile({ id }: { id: string }) {
  const yearUrl = useYearUrl();
  const [profile, set] = useState<Profile>();
  const [error, fail] = useState('');
  const [attempt, retry] = useState(0);
  const [kind, choose] = useState('');
  const [query, search] = useState('');
  const [limit, more] = useState(30);
  useEffect(() => {
    const ctl = new AbortController();
    apiFetch<Profile>(yearUrl('/admin/customers/' + id + '/profile'), { signal: ctl.signal, cache: 'no-store' })
      .then((p) => {
        if (!ctl.signal.aborted) set(p);
      })
      .catch((e) => {
        if (!ctl.signal.aborted) fail(e.message || 'Unable to load history');
      });
    return () => ctl.abort();
  }, [yearUrl, id, attempt]);
  if (error)
    return (
      <div role="alert">
        {error}{' '}
        <button
          className={button}
          onClick={() => {
            fail('');
            retry(attempt + 1);
          }}
        >
          Retry
        </button>
      </div>
    );
  if (!profile) return <p role="status">Loading linked history…</p>;
  const { customer, sections, events } = profile;
  const orders = events.filter((e) => e.kind === 'Order');
  const current = orders.filter(
    (o) => !o.is_archived && !['EXPIRED', 'CANCELLED'].includes(String(o.booking_status)),
  );
  const due = (o: Entry) => {
    const net = BigInt(String(o.net_paise)),
      total = BigInt(String(o.total_paise));
    return net >= total ? 0n : total - (net < 0n ? 0n : net);
  };
  const rows = events.filter(
    (e) =>
      (!kind || e.kind === kind) &&
      (!query.trim() ||
        Object.entries(e).some(([k, v]) => format(k, v).toLowerCase().includes(query.trim().toLowerCase()))),
  );
  const finance = sections.includes('Ledger');
  return (
    <section className="space-y-4 text-xs">
      {sections.includes('Order') && <PastDispatches key={id} customerId={id} />}
      <div className="flex flex-wrap gap-3 items-center">
        {sections.includes('Order') && (
          <strong>
            {orders.length} orders in view · {current.length} valid, unarchived
          </strong>
        )}
        {finance && (
          <strong className="text-emerald-900">
            Open balance ·{' '}
            {money(current.filter((o) => o.booking_status !== 'COMPLETED').reduce((a, o) => a + due(o), 0n))}
          </strong>
        )}
        {profile.canCreate && (
          <Link
            className="ml-auto rounded-lg px-3 py-2 font-semibold bg-[#14452B] text-white"
            to={'/admin/bookings?new=1&customerId=' + id}
          >
            + Create booking
          </Link>
        )}
      </div>
      <div className="rounded-xl bg-stone-50 border border-stone-200 p-4">
        <Fields record={customer} />
      </div>
      <h3 className="font-bold text-base">Activity history · {rows.length}</h3>
      <p>
        Newest first, in IST. Includes archived orders and records explicitly linked to this profile. Sections
        depend on your permissions.
      </p>
      <div className="flex gap-2 flex-wrap">
        <select
          aria-label="History type"
          className={button}
          value={kind}
          onChange={(e) => {
            choose(e.target.value);
            more(30);
          }}
        >
          <option value="">All activity ({events.length})</option>
          {sections.map((k) => (
            <option key={k} value={k}>
              {k} ({events.filter((e) => e.kind === k).length})
            </option>
          ))}
        </select>
        <input
          type="search"
          aria-label="Search history"
          placeholder="Search reference, variety, status or notes"
          className="flex-1 min-w-0 border border-stone-200 rounded-lg px-3 py-2"
          value={query}
          onChange={(e) => {
            search(e.target.value);
            more(30);
          }}
        />
      </div>
      {!rows.length && <p>No matching activity.</p>}
      <div className="border-l-2 border-emerald-100 pl-3 space-y-2">
        {rows.slice(0, limit).map((e, i) => (
          <details
            key={[kind, query, e.created_at, e.kind, i].join('/')}
            className="rounded-xl border border-stone-200 p-3"
            open={i === 0}
          >
            <summary className="cursor-pointer text-emerald-900 font-semibold break-words">
              <span className="float-right text-stone-500 font-normal">
                {formatIstDateTime(e.created_at)}
              </span>
              {[
                e.kind,
                e.public_reference,
                e.booking_status ||
                  e.status ||
                  e.new_status ||
                  e.entry_type ||
                  e.variety_name_snapshot ||
                  e.document_number ||
                  e.title,
              ]
                .filter(Boolean)
                .join(' · ')}{' '}
              {e.total_paise != null && money(String(e.total_paise))}
            </summary>
            <div className="border-t border-stone-100 mt-3 pt-3 space-y-3">
              <Fields record={e} skip={['id', 'kind', 'created_at', 'public_reference']} />
              {e.kind === 'Order' && (
                <div className="flex items-center flex-wrap gap-3">
                  {finance && current.includes(e) && e.booking_status !== 'COMPLETED' && (
                    <b>Balance · {money(due(e))}</b>
                  )}
                  <Link className={button} to={'/admin/bookings?bookingId=' + e.id}>
                    Open order
                  </Link>
                  <button
                    className={button}
                    onClick={() => {
                      choose('');
                      search(e.public_reference ?? '');
                      more(30);
                    }}
                  >
                    Related activity
                  </button>
                </div>
              )}
            </div>
          </details>
        ))}
      </div>
      {rows.length > limit && (
        <button className={button} onClick={() => more(limit + 30)}>
          Show more
        </button>
      )}
    </section>
  );
}
