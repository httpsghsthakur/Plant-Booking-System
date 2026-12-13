export function parseRupees(input: string): bigint {
  const match = /^(\d{1,17})(?:\.(\d{1,2}))?$/.exec(input.trim());
  return match ? BigInt(match[1]!) * 100n + BigInt((match[2] || '').padEnd(2, '0')) : 0n;
}
export function paymentInput(paise: bigint): string {
  if (paise <= 0n) return '0';
  return String(paise / 100n) + '.' + String(paise % 100n).padStart(2, '0');
}
