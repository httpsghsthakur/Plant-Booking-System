import Papa from 'papaparse';
import { Worker } from 'node:worker_threads';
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
  unitPriceInr: string;
  seasonCode: string;
  bookingDate: string;
  bookingSource: string;
  remarks: string;
}

const FORMULA_PREFIX_RE = /^(?:\s*[=+@＝＋－＠-]|[\t\n\r])/u;

export function sanitizeCsvCell(value: unknown): string {
  const str = String(value ?? '');
  if (FORMULA_PREFIX_RE.test(str)) {
    return `'${str}`;
  }
  return str;
}

export function exportRowsToSafeCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const safeRows = rows.map((row) => row.map(sanitizeCsvCell));
  return Papa.unparse({ fields: headers.map(sanitizeCsvCell), data: safeRows });
}

export async function parseImportFileBuffer(
  filename: string,
  buffer: Buffer
): Promise<Array<Record<string, string>>> {
  const format = filename.toLowerCase().split('.').pop();
  if (!filename.includes('.') || (format !== 'csv' && format !== 'xlsx')) {
    throw new AppError(400, 'UNSUPPORTED_IMPORT_FORMAT', 'Only CSV and XLSX files are supported.');
  }
  if (!buffer.length || buffer.length > 10 * 1024 * 1024) {
    throw new AppError(400, 'IMPORT_SIZE', 'Upload a non-empty file up to 10 MiB.');
  }

  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./spreadsheet.worker.mjs', import.meta.url), {
      workerData: { format, bytes: buffer },
      execArgv: [],
      resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 16 },
    });
    const messages = {
      HEADERS: 'Use unique, non-empty column names and check the column count.',
      EMPTY: 'The first worksheet or CSV must contain headers and data.',
      LIMIT: 'Reduce the file to 50,000 rows and 128 columns or fewer.',
      INVALID: 'Invalid or unsupported spreadsheet.',
    };
    let settled = false;
    function fail(code: keyof typeof messages) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new AppError(400, 'IMPORT_' + code, messages[code]));
    }
    const timer = setTimeout(() => {
      fail('LIMIT');
      void worker.terminate();
    }, 15000);
    worker.once('message', (result: { rows: Array<Record<string, string>> } | { error: keyof typeof messages }) => {
      clearTimeout(timer);
      if ('rows' in result) {
        settled = true;
        resolve(result.rows);
      }
      else fail(result.error);
    });
    worker.once('error', () => fail('INVALID'));
    worker.once('exit', () => {
      clearTimeout(timer);
      // A worker that exits before sending results must not leave an import pending.
      fail('INVALID');
    });
  });
}

// Persist decimal text in staged JSON. Older staged rows may have a numeric price.
export function importPricePaise(price: string | number): bigint | null {
  const match = /^(\d{1,17})(?:\.(\d{1,2})0*)?$/.exec(String(price).trim());
  if (!match) return null;
  const paise = BigInt(match[1]!) * 100n + BigInt((match[2] ?? '').padEnd(2, '0'));
  return paise <= 9223372036854775807n ? paise : null;
}

export function validateImportRow(raw: Record<string, string>, rowNumber: number) {
  const errors: Array<{ rowNumber: number; field: string; message: string }> = [];
  const externalReference = (raw.external_reference ?? '').trim();
  const customerName = (raw.customer_name ?? '').trim();
  const mobile = (raw.mobile ?? '').trim();
  const plantVariety = (raw.plant_variety ?? '').trim();
  const seasonCode = (raw.season ?? '').trim();
  const quantity = Number(raw.quantity ?? 0);
  const unitPriceInr = (raw.unit_price ?? '').trim();
  const price = importPricePaise(unitPriceInr);

  if (!customerName) errors.push({ rowNumber, field: 'customer_name', message: 'Customer name is required.' });
  if (!mobile || mobile.length < 7) errors.push({ rowNumber, field: 'mobile', message: 'Valid mobile number is required.' });
  if (!plantVariety) errors.push({ rowNumber, field: 'plant_variety', message: 'Plant variety is required.' });
  if (!seasonCode) errors.push({ rowNumber, field: 'season', message: 'Season is required.' });
  if (!Number.isSafeInteger(quantity) || quantity <= 0 || quantity > 2147483647) {
    errors.push({ rowNumber, field: 'quantity', message: 'Quantity must be a positive integer.' });
  }
  if (price === null || (Number.isSafeInteger(quantity) && BigInt(quantity) * price > 9223372036854775807n)) {
    errors.push({ rowNumber, field: 'unit_price', message: 'Enter a non-negative price in rupees with at most two decimal places and a valid total.' });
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

      const unitPricePaise = importPricePaise(data.unitPriceInr);
      if (unitPricePaise === null) {
        throw new AppError(400, 'IMPORT_PRICE', 'Invalid staged price. Check and re-stage the file.');
      }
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
