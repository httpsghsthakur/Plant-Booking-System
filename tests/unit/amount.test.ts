import { expect, it } from 'vitest';
import { parseRupees, paymentInput } from '../../src/lib/amount';

it('round trips paise above the safe floating point range', () => {
  for (const paise of [1n, 50n, 101n, 9007199254740993n]) expect(parseRupees(paymentInput(paise))).toBe(paise);
});
it('accepts whole rupees or one or two decimals', () => {
  expect(parseRupees('15')).toBe(1500n);
  expect(parseRupees('1.2')).toBe(120n);
  expect(parseRupees('1.05')).toBe(105n);
});
it('does not round invalid payment input into a positive amount', () => {
  for (const input of ['-1', '1.001', '3e5', 'Infinity', '', '12,34']) expect(parseRupees(input)).toBe(0n);
});
