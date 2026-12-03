import Papa from 'papaparse';
import ExcelJS from 'exceljs';
import { BookingSource, BookingStatus, CustomerCategory, DeliveryPreference, PaymentStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/errors.js';
import { generatePublicRef, sha256Hex } from '../../lib/crypto.js';
import { calculateRequiredAdvancePaise } from '../payments/financial-math.js';
import { recordAuditLog } from '../audit/audit.service.js';

export interface ParsedImportRow {
  rowNumber: number;
  externalReference: string;
  customerName: string;
  email: string;
  mobile: string;
  state: string;
  district: string;
  tehsil: string;
  village: string;
  pincode: string;
  address: string;
  plantVariety: string;
  quantity: number;
  unitPriceInr: number;
  seasonCode: string;
  bookingDate: string;
  bookingSource: string;
  remarks: string;
}

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (FORMULA_PREFIX_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function exportRowsToSafeCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const safeRows = rows.map((row) => row.map(sanitizeCsvCell));
  return Papa.unparse({ fields: headers, data: safeRows });
}

export async function parseImportFileBuffer(
  filename: string,
  buffer: Buffer
): Promise<Array<Record<string, string>>> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv')) {
    const text = buffer.toString('utf8');
    const parsed = Papa.parse<Record<string, string>>(text, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase(),
    });
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new AppError(400, 'CSV_PARSE_ERROR', parsed.errors[0]?.message ?? 'Invalid CSV file.');
    }
    return parsed.data;
  }

  if (lower.endsWith('.xlsx')) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
    const sheet = wb.worksheets[0];
    if (!sheet) {
      throw new AppError(400, 'EMPTY_WORKBOOK', 'Excel workbook has no worksheets.');
    }
    const headers: string[] = [];
    const rows: Array<Record<string, string>> = [];
    sheet.eachRow((row, rowNumber) => {
      const vals = row.values as Array<unknown>;
      if (rowNumber === 1) {
        for (let i = 1; i < vals.length; i += 1) {
          headers.push(String(vals[i] ?? '').trim().toLowerCase());
        }
      } else {
        const obj: Record<string, string> = {};
        for (let i = 0; i < headers.length; i += 1) {
          const h = headers[i];
          if (h) {
            obj[h] = String(vals[i + 1] ?? '').trim();
          }
        }
        rows.push(obj);
      }
    });
    return rows;
  }

  throw new AppError(400, 'UNSUPPORTED_IMPORT_FORMAT', 'Only CSV and XLSX files are supported.');
}

export function validateImportRow(raw: Record<string, string>, rowNumber: number) {
  const errors: Array<{ rowNumber: number; field: string; message: string }> = [];
  const externalReference = (raw.external_reference ?? '').trim();
  const customerName = (raw.customer_name ?? '').trim();
  const mobile = (raw.mobile ?? '').trim();
  const plantVariety = (raw.plant_variety ?? '').trim();
  const seasonCode = (raw.season ?? '').trim();
  const quantity = Number(raw.quantity ?? 0);
  const unitPriceInr = Number(raw.unit_price ?? 0);

  if (!customerName) errors.push({ rowNumber, field: 'customer_name', message: 'Customer name is required.' });
  if (!mobile || mobile.length < 7) errors.push({ rowNumber, field: 'mobile', message: 'Valid mobile number is required.' });
  if (!plantVariety) errors.push({ rowNumber, field: 'plant_variety', message: 'Plant variety is required.' });
  if (!seasonCode) errors.push({ rowNumber, field: 'season', message: 'Season is required.' });
  if (!Number.isInteger(quantity) || quantity <= 0) {
    errors.push({ rowNumber, field: 'quantity', message: 'Quantity must be a positive integer.' });
  }
  if (!Number.isFinite(unitPriceInr) || unitPriceInr < 0) {
    errors.push({ rowNumber, field: 'unit_price', message: 'Unit price must be non-negative.' });
  }

  return {
    valid: errors.length === 0,
    errors,
    normalized: {
      rowNumber,
      externalReference: externalReference || `ROW-${rowNumber}`,
      customerName,
      email: (raw.email ?? '').trim().toLowerCase(),
      mobile,
      state: (raw.state ?? 'Unknown').trim(),
      district: (raw.district ?? 'Unknown').trim(),
      tehsil: (raw.tehsil ?? '').trim(),
      village: (raw.village ?? '').trim(),
      pincode: (raw.pincode ?? '').trim(),
      address: (raw.address ?? '').trim(),
      plantVariety,
      quantity,
      unitPriceInr,
      seasonCode,
      bookingDate: (raw.booking_date ?? '').trim(),
      bookingSource: (raw.booking_source ?? 'HISTORICAL_IMPORT').trim(),
      remarks: (raw.remarks ?? '').trim(),
    } satisfies ParsedImportRow,
  };
}

export async function stageImportJob(params: {
  importType: 'HISTORICAL_BOOKINGS' | 'CURRENT_BOOKINGS' | 'CUSTOMERS';
  filename: string;
  buffer: Buffer;
  actorId: string;
}) {
  const fileHash = sha256Hex(params.buffer);
  const existing = await prisma.importJob.findUnique({ where: { fileHash } });
  if (existing) {
    throw new AppError(409, 'DUPLICATE_IMPORT_FILE', 'This exact file has already been uploaded.');
  }

  const rawRows = await parseImportFileBuffer(params.filename, params.buffer);
  const allErrors: Array<{ rowNumber: number; field: string; message: string }> = [];
  const validRows: ParsedImportRow[] = [];

  rawRows.forEach((raw, idx) => {
    const res = validateImportRow(raw, idx + 2);
    if (res.valid) {
      validRows.push(res.normalized);
    } else {
      allErrors.push(...res.errors);
    }
  });

  const job = await prisma.importJob.create({
    data: {
      importType: params.importType,
      filename: params.filename,
      fileHash,
      status: 'VALIDATED',
      totalRows: rawRows.length,
      validRows: validRows.length,
      errorRows: allErrors.length,
      createdBy: params.actorId,
      rows: {
        create: validRows.map((r) => ({
          rowNumber: r.rowNumber,
          rawData: r as unknown as object,
          status: 'VALID',
        })),
      },
      errors: {
        create: allErrors,
      },
    },
    include: { errors: true },
  });

  return job;
}

/**
 * Confirms a staged historical import.
 * Historical records NEVER modify current-season inventory and NEVER authorize new operational dispatches.
 */
export async function confirmHistoricalImportJob(params: {
  importJobId: string;
  actorId: string;
  actorRole: string;
}) {
  const job = await prisma.importJob.findUnique({
    where: { id: params.importJobId },
    include: { rows: true },
  });
  if (!job) {
    throw new AppError(404, 'IMPORT_JOB_NOT_FOUND', 'Import job not found.');
  }
  if (job.status === 'COMPLETED') {
    return { job, idempotentReplay: true };
  }

  const policy = await prisma.policyVersion.findFirst({ where: { isCurrent: true } });
  if (!policy) {
    throw new AppError(500, 'POLICY_NOT_CONFIGURED', 'No active policy version configured.');
  }

  let processed = 0;

  await prisma.$transaction(async (tx) => {
    for (const row of job.rows) {
      const data = row.rawData as unknown as ParsedImportRow;
      if (data.externalReference) {
        const dup = await tx.booking.findUnique({ where: { externalReference: data.externalReference } });
        if (dup) continue;
      }

      const season = await tx.season.findFirst({
        where: { OR: [{ code: data.seasonCode }, { name: data.seasonCode }] },
      });
      const variety = await tx.plantVariety.findFirst({
        where: { OR: [{ varietyCode: data.plantVariety }, { name: data.plantVariety }] },
      });
      if (!season || !variety) continue;

      let customer = await tx.customer.findFirst({
        where: { mobile: data.mobile },
      });
      if (!customer) {
        customer = await tx.customer.create({
          data: {
            publicReference: generatePublicRef('KGN-CUST'),
            fullName: data.customerName,
            email: data.email || null,
            mobile: data.mobile,
            category: CustomerCategory.INDIVIDUAL_FARMER,
            registrationSource: 'HISTORICAL_IMPORT',
          },
        });
      }

      const unitPricePaise = BigInt(Math.round(data.unitPriceInr * 100));
      const subtotalPaise = BigInt(data.quantity) * unitPricePaise;
      const requiredAdvancePaise = calculateRequiredAdvancePaise(subtotalPaise);

      const booking = await tx.booking.create({
        data: {
          publicReference: generatePublicRef('KGN-HIST'),
          externalReference: data.externalReference,
          customerId: customer.id,
          seasonId: season.id,
          bookingSource: BookingSource.HISTORICAL_IMPORT,
          bookingStatus: BookingStatus.COMPLETED,
          paymentStatus: PaymentStatus.UNPAID,
          subtotalPaise,
          totalPaise: subtotalPaise,
          requiredAdvancePaise,
          policyVersionId: policy.id,
          deliveryPreference: DeliveryPreference.TRANSPORTER_DELIVERY,
          deliveryAddressSnapshot: {
            state: data.state,
            district: data.district,
            tehsil: data.tehsil,
            village: data.village,
            pincode: data.pincode,
            address: data.address,
          },
          remarks: data.remarks,
          isHistorical: true,
          reservationExpiresAt: new Date(),
          createdBy: params.actorId,
        },
      });

      await tx.bookingItem.create({
        data: {
          bookingId: booking.id,
          plantVarietyId: variety.id,
          varietyNameSnapshot: variety.name,
          quantity: data.quantity,
          unitPricePaise,
          lineTotalPaise: subtotalPaise,
        },
      });

      await tx.importRow.update({
        where: { id: row.id },
        data: { status: 'IMPORTED' },
      });
      processed += 1;
    }

    await tx.importJob.update({
      where: { id: job.id },
      data: {
        status: 'COMPLETED',
        processedRows: processed,
        confirmedBy: params.actorId,
        completedAt: new Date(),
      },
    });

    await recordAuditLog(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'HISTORICAL_IMPORT_CONFIRMED',
        entityType: 'ImportJob',
        entityId: job.id,
        newValues: { processedRows: processed },
      },
      tx
    );
  });

  return { jobId: job.id, processedRows: processed, idempotentReplay: false };
}
