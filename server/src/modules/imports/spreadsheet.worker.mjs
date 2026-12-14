import { parentPort, workerData } from 'node:worker_threads';
import Papa from 'papaparse';
import { readSheet } from 'read-excel-file/node';

// Keep parsing and row materialization off the request thread. Never extract files to disk.
const { bytes, format } = workerData;
const MAX_ROWS = 50000;
const MAX_COLUMNS = 128;
const MAX_TEXT = 16 * 1024 * 1024;
const reserved = new Set(['constructor', 'prototype', '__proto__']);

async function parse() {
  let matrix;
  if (format === 'csv') {
    const csv = Papa.parse(Buffer.from(bytes).toString('utf8'), {
      skipEmptyLines: 'greedy',
      preview: MAX_ROWS + 2,
    });
    if (csv.errors.some(e => e.code !== 'UndetectableDelimiter')) return { error: 'INVALID' };
    matrix = csv.data;
  } else {
    matrix = await readSheet(Buffer.from(bytes), 1, {
      worker: false,
      parseNumber: value => value,
    });
  }

  const [first, ...rows] = matrix;
  if (!first || !rows.length) return { error: 'EMPTY' };
  if (rows.length > MAX_ROWS || first.length > MAX_COLUMNS) return { error: 'LIMIT' };
  const headers = first.map(value => String(value ?? '').trim().toLowerCase());
  if (headers.some(h => !h || reserved.has(h)) || new Set(headers).size !== headers.length) {
    return { error: 'HEADERS' };
  }

  let size = 0;
  const results = [];
  for (const row of rows) {
    if (row.length > headers.length) return { error: 'HEADERS' };
    if (row.every(value => value == null || value === '')) continue;
    const item = {};
    for (const [i, header] of headers.entries()) {
      const value = row[i];
      const text = value instanceof Date ? value.toISOString() : String(value ?? '').trim();
      size += text.length;
      if (size > MAX_TEXT) return { error: 'LIMIT' };
      item[header] = text;
    }
    results.push(item);
  }
  return results.length ? { rows: results } : { error: 'EMPTY' };
}

try {
  parentPort.postMessage(await parse());
} catch {
  parentPort.postMessage({ error: 'INVALID' });
}
