import { expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { importPricePaise, parseImportFileBuffer, sanitizeCsvCell } from '../../server/src/modules/imports/import.service';

function spreadsheet() {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const relationships = 'http://schemas.openxmlformats.org/package/2006/relationships';
  return Buffer.from(zipSync({
    '[Content_Types].xml': strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>'),
    '_rels/.rels': strToU8(`<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="Orders" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet xmlns="${ns}"><sheetData>
      <row r="1"><c r="A1" t="inlineStr"><is><t> Mobile </t></is></c><c r="B1" t="inlineStr"><is><t>Unit_Price</t></is></c></row>
      <row r="2"><c r="A2" t="inlineStr"><is><t>0012345678</t></is></c><c r="B2" t="n"><v>12.05</v></c></row>
      </sheetData></worksheet>`),
  }));
}

it('reads the same normalized columns from CSV and XLSX', async () => {
  const rows = [{ mobile: '0012345678', unit_price: '12.05' }];
  expect(await parseImportFileBuffer('orders.xlsx', spreadsheet())).toEqual(rows);
  expect(await parseImportFileBuffer('orders.csv', Buffer.from('Mobile,Unit_Price\n0012345678,12.05'))).toEqual(rows);
}, 30000);

it('rejects malformed files, duplicate headers, unsafe headers and oversized input', async () => {
  for (const [name, data, code] of [
    ['bad.xlsx', 'not an archive', 'IMPORT_INVALID'],
    ['bad.csv', 'Name,name\nA,B', 'IMPORT_HEADERS'],
    ['bad.csv', 'constructor,name\nA,B', 'IMPORT_HEADERS'],
  ] as const) {
    await expect(parseImportFileBuffer(name, Buffer.from(data))).rejects.toMatchObject({ code });
  }
  await expect(parseImportFileBuffer('large.xlsx', Buffer.alloc(10 * 1024 * 1024 + 1)))
    .rejects.toMatchObject({ code: 'IMPORT_SIZE' });
}, 30000);

it('keeps prices exact and quotes spreadsheet formulas', () => {
  expect(importPricePaise('90071992547409.93')).toBe(9007199254740993n);
  expect(importPricePaise('0.10')).toBe(10n);
  expect(importPricePaise(12.05)).toBe(1205n);
  for (const invalid of ['', '-1', '1.001', '99999999999999999', '1e8']) {
    expect(importPricePaise(invalid)).toBeNull();
  }
  expect(sanitizeCsvCell('  =1')).toBe("'  =1");
});
