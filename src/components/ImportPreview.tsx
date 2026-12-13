import Papa from 'papaparse';
import { useEffect, useState } from 'react';

type Row = Record<string, string>;
export function ImportPreview({ file }: { file: File }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setRows([]);
    setError('');
    Papa.parse<Row>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      preview: 51,
      complete: (result) => {
        if (!current) return;
        setRows(result.data);
        if (result.errors.length) setError(result.errors[0]!.message);
      },
      error: () => {
        if (current) setError('Could not read this CSV. Choose a UTF-8 file.');
      },
    });
    return () => {
      current = false;
    };
  }, [file]);
  const cols = Object.keys(rows[0] ?? {}).filter((c) => rows.some((row) => row[c]));
  const duplicates = new Set<string>();
  return (
    <section className="space-y-2 text-sm">
      <h2 className="font-bold">File preview · {file.name}</h2>
      <p>First 50 rows. Exact repeats in this sample are flagged. Run validation for the server’s full report.</p>
      {error && (
        <p role="alert" className="text-red-800">
          {error}
        </p>
      )}
      <div
        className="max-h-72 overflow-auto border border-stone-200 rounded-lg"
        tabIndex={0}
        aria-label="File preview"
      >
        <table className="text-left w-full whitespace-nowrap">
          <thead className="sticky top-0">
            <tr>
              <th className="p-3">Row</th>
              {cols.map((c) => (
                <th className="p-3" key={c}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 50).map((row, i) => {
              const key = JSON.stringify(row),
                repeat = duplicates.has(key);
              duplicates.add(key);
              return (
                <tr className="border-t border-stone-200" key={i}>
                  <th className="p-3">
                    {i + 2}
                    {repeat && <span className="text-amber-900"> · Possible duplicate</span>}
                  </th>
                  {cols.map((c) => (
                    <td className="p-3" key={c}>
                      {row[c]}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
