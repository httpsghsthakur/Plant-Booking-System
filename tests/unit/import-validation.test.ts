import { describe, expect, it } from 'vitest';
import {
  exportRowsToSafeCsv,
  sanitizeCsvCell,
  validateImportRow,
} from '../../server/src/modules/imports/import.service.js';

describe('Bulk Import & CSV Safety', () => {
  it('neutralizes CSV formula injection payloads', () => {
    expect(sanitizeCsvCell('=CMD|"/C calc"!A0')).toBe("'=CMD|\"/C calc\"!A0");
    expect(sanitizeCsvCell('+1234')).toBe("'+1234");
    expect(sanitizeCsvCell('-SUM(A1:A2)')).toBe("'-SUM(A1:A2)");
    expect(sanitizeCsvCell('@HYPERLINK')).toBe("'@HYPERLINK");
    expect(sanitizeCsvCell('Normal Text')).toBe('Normal Text');

    const csv = exportRowsToSafeCsv(['Name', 'Formula'], [['Farmer', '=1+1']]);
    expect(csv).toContain("'=1+1");
  });

  it('validates required booking import fields', () => {
    const bad = validateImportRow({ customer_name: '', mobile: '12', quantity: '-5', unit_price: '700' }, 2);
    expect(bad.valid).toBe(false);
    expect(bad.errors.length).toBeGreaterThanOrEqual(4);

    const good = validateImportRow(
      {
        external_reference: 'HIST-2024-001',
        customer_name: 'Ramesh',
        mobile: '9816000001',
        plant_variety: 'WAL-CHANDLER',
        season: 'WINTER-2026-27',
        quantity: '50',
        unit_price: '700',
      },
      2
    );
    expect(good.valid).toBe(true);
    expect(good.normalized.quantity).toBe(50);
  });
});
