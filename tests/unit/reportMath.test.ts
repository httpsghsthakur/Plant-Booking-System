import { describe, expect, it } from 'vitest';
import { csvCell, ratio } from '../../src/pages/admin/reportMath';

describe('admin reporting', () => {
  it('rounds exact ratios without losing paise at the safe integer limit', () => {
    expect(ratio(90071992547409931n, 180143985094819862n)).toBe('50.0%');
    expect(ratio(2n, 3n)).toBe('66.7%');
    expect(ratio(0n, 0n)).toBe('—');
  });

  it('quotes spreadsheet cells and neutralizes formula prefixes', () => {
    for (const value of ['=1', '  +1', '\tdata', '＠name', '-1', '\r@name']) {
      expect(csvCell(value).startsWith('"\'')).toBe(true);
    }
    expect(csvCell('a,"b"')).toBe('"a,""b"""');
  });
});
