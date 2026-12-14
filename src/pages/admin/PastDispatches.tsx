import { useState, useEffect } from 'react';
import { apiFetch, formatInrFromPaise as money } from '../../lib/api';
import { seasonLabel, useYearUrl } from '../../lib/seasonYear';

export type PastLine = {
  year: number;
  season: string;
  line: number;
  reference: string | null;
  customer_name: string | null;
  mobile: string | null;
  customer_reference: string | null;
  variety: string;
  quantity: number;
  amount_paise: string | null;
  notes: string | null;
};
type Report = { rows: PastLine[]; personal: boolean; finance: boolean };

export function PastDispatches({
  customerId,
  expanded = false,
}: {
  customerId?: string;
  expanded?: boolean;
}) {
  const [data, setData] = useState<Report>();
  const [error, setError] = useState(false);
  const url = useYearUrl()(
    '/admin/past-dispatches' + (customerId ? '?customerId=' + encodeURIComponent(customerId) : ''),
  );
  useEffect(() => {
    const ctl = new AbortController();
    const refresh = () =>
      apiFetch<Report>(url, { signal: ctl.signal })
        .then((result) => {
          setData(result);
          setError(false);
        })
        .catch(() => {
          if (!ctl.signal.aborted) setError(true);
        });
    void refresh();
    window.addEventListener('past-dispatch-imported', refresh);
    return () => {
      ctl.abort();
      window.removeEventListener('past-dispatch-imported', refresh);
    };
  }, [url]);
  if (error) return <p role="alert">Could not load past notebook dispatches.</p>;
  if (!data?.rows.length)
    return expanded ? (
      <p className="mb-4 text-sm text-stone-600">
        {data ? 'No past notebook dispatches for this selection.' : 'Loading past dispatches…'}
      </p>
    ) : null;
  return (
    <details open={expanded} className="mb-5 rounded-2xl border border-emerald-900/15 bg-white p-4">
      <summary className="cursor-pointer text-sm font-semibold text-[#14452B]">
        Past notebook dispatches · {data.rows.filter((r) => r.line === 1).length.toLocaleString()} orders
      </summary>
      <NotebookReport {...data} />
    </details>
  );
}

export function NotebookReport({ rows, personal, finance }: Report) {
  const [search, setSearch] = useState('');
  const [groupBy, setGroupBy] = useState('variety');
  const [limit, setLimit] = useState(25);
  const matches = rows.filter((r) =>
    [r.year, r.reference, r.customer_name, r.customer_reference, r.mobile, r.variety, r.notes]
      .join(' ')
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  const groups = new Map<string, { plants: number; amount: bigint }>();
  let plants = 0,
    amount = 0n;
  for (const r of matches) {
    const label = seasonLabel(r.year) + (groupBy === 'year' ? '' : ' · ' + r.variety);
    const group = groups.get(label) ?? { plants: 0, amount: 0n };
    group.plants += r.quantity;
    group.amount += BigInt(r.amount_paise ?? 0);
    plants += r.quantity;
    amount += BigInt(r.amount_paise ?? 0);
    groups.set(label, group);
  }
  const sorted = [...groups].sort((a, b) => b[1].plants - a[1].plants);
  return (
    <div className="space-y-3 pt-3 text-sm">
      <p className="text-xs text-stone-600">
        Dispatched · Season only. These records are separate from live orders, verified receipts and stock.
        Live order filters do not apply to notebook records.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          aria-label="Search past dispatches"
          className="min-w-0 rounded-lg border border-stone-300 px-3 py-2"
          placeholder={personal ? 'Name, ref, variety or mobile' : 'Search variety'}
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setLimit(25);
          }}
        />
        <select
          aria-label="Group past dispatches"
          value={groupBy}
          onChange={(e) => setGroupBy(e.target.value)}
          className="rounded-lg border border-stone-300 px-3 py-2"
        >
          <option value="variety">By season and variety</option>
          <option value="year">Season totals</option>
        </select>
        <strong>{plants.toLocaleString()} plants</strong>
        {finance && <strong>{money(amount)} recorded</strong>}
      </div>
      <div className="max-h-52 overflow-auto space-y-2">
        {sorted.map(([label, g]) => (
          <div key={label}>
            <div className="flex flex-wrap justify-between gap-1 text-xs">
              <span>{label}</span>
              <span>
                {g.plants.toLocaleString()} plants {finance && ' · ' + money(g.amount)}
              </span>
            </div>
            <div className="mt-1 h-1.5 rounded-full bg-stone-100">
              <div
                className="h-full rounded-full bg-emerald-700"
                style={{ width: (100 * g.plants) / (sorted[0]?.[1].plants || 1) + '%' }}
              />
            </div>
          </div>
        ))}
        {!matches.length && <p>No matches.</p>}
      </div>
      {personal && matches.length > 0 && (
        <div className="overflow-auto max-h-96">
          <table className="w-full text-left text-xs whitespace-nowrap">
            <thead className="sticky top-0 bg-stone-100">
              <tr>
                {[
                  'Season',
                  'Notebook ref',
                  'Customer',
                  'Variety',
                  'Plants',
                  ...(finance ? ['Recorded value'] : []),
                  'Notes',
                ].map((h) => (
                  <th key={h} className="p-2">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {matches.slice(0, limit).map((r) => (
                <tr
                  key={JSON.stringify([r.year, r.reference, r.line])}
                  className="border-b border-stone-100 [&>td]:p-2"
                >
                  <td>{r.season}</td>
                  <td>
                    {r.reference}
                    <div className="text-emerald-800">Dispatched</div>
                  </td>
                  <td>
                    {r.customer_name}
                    <div>
                      {r.mobile} {r.customer_reference}
                    </div>
                  </td>
                  <td>{r.variety}</td>
                  <td>{r.quantity}</td>
                  {finance && <td>{money(r.amount_paise)}</td>}
                  <td>{r.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {limit < matches.length && (
            <button type="button" className="p-2 font-semibold" onClick={() => setLimit(limit + 50)}>
              Show more lines
            </button>
          )}
        </div>
      )}
    </div>
  );
}
