export function ratio(part: bigint, total: bigint) {
  if (!total) return '—';
  const tenths = (part * 1000n + total / 2n) / total;
  return tenths / 10n + '.' + (tenths % 10n) + '%';
}
export function csvCell(value: unknown) {
  const text = String(value);
  const prefix = /^(?:\s*[=+@＝＋－＠-]|[\t\n\r])/u.test(text) ? "'" : '';
  return '"' + prefix + text.replaceAll('"', '""') + '"';
}
