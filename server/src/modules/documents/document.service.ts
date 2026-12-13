import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import QRCode from 'qrcode';
import { prisma } from '../../lib/prisma.js';
import { generatePublicRef, randomToken } from '../../lib/crypto.js';
import { generatePrivateObjectKey, storePrivateObject } from '../../lib/storage.js';
import { formatInrFromPaise } from '../payments/financial-math.js';
import { env } from '../../config/env.js';
import { AppError } from '../../lib/errors.js';

// Standard PDF Helvetica uses WinAnsi and cannot encode the rupee glyph.
function pdfAmount(paise: bigint) {
  return formatInrFromPaise(paise).replace('₹', 'INR ');
}

export type DocumentType =
  | 'BOOKING_CONFIRMATION'
  | 'ADVANCE_PAYMENT_RECEIPT'
  | 'FINAL_PAYMENT_RECEIPT'
  | 'DELIVERY_CHALLAN'
  | 'REFUND_RECEIPT';

export async function generateBookingDocument(params: {
  bookingId: string;
  documentType: DocumentType;
  actorId: string;
}) {
  const booking = await prisma.booking.findUnique({
    where: { id: params.bookingId },
    include: {
      customer: true,
      season: true,
      items: true,
      ledgerEntries: true,
    },
  });
  if (!booking) {
    throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
  }

  const company = await prisma.companyProfile.findFirst();
  const documentNumber = generatePublicRef('KGN-DOC');
  const verificationToken = randomToken(16);
  const verifyUrl = `${env.appUrl}/verify-document/${verificationToken}`;

  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]); // A4
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontReg = await pdfDoc.embedFont(StandardFonts.Helvetica);

  const forestGreen = rgb(33 / 255, 75 / 255, 53 / 255);
  const darkText = rgb(23 / 255, 35 / 255, 28 / 255);
  const mutedText = rgb(90 / 255, 105 / 255, 95 / 255);

  let y = 790;
  page.drawText(company?.legalName ?? 'Kishtwar Gold Nuts LLP', {
    x: 50,
    y,
    size: 18,
    font: fontBold,
    color: forestGreen,
  });
  y -= 18;
  page.drawText(company?.address ?? 'Kishtwar, Jammu & Kashmir 182204, India', {
    x: 50,
    y,
    size: 9,
    font: fontReg,
    color: mutedText,
  });
  if (company?.gstin) {
    y -= 12;
    page.drawText(`GSTIN: ${company.gstin}`, { x: 50, y, size: 9, font: fontReg, color: mutedText });
  }

  y -= 30;
  page.drawText(params.documentType.replace(/_/g, ' '), {
    x: 50,
    y,
    size: 14,
    font: fontBold,
    color: darkText,
  });
  y -= 18;
  page.drawText(`Document No: ${documentNumber}   |   Issue Date: ${new Date().toISOString().slice(0, 10)}`, {
    x: 50,
    y,
    size: 10,
    font: fontReg,
    color: darkText,
  });
  y -= 14;
  page.drawText(`Booking Ref: ${booking.publicReference}   |   Season: ${booking.season.name}`, {
    x: 50,
    y,
    size: 10,
    font: fontReg,
    color: darkText,
  });
  y -= 14;
  page.drawText(`Customer: ${booking.customer.fullName} (${booking.customer.publicReference})`, {
    x: 50,
    y,
    size: 10,
    font: fontReg,
    color: darkText,
  });

  y -= 28;
  page.drawText('Plant Varieties', { x: 50, y, size: 11, font: fontBold, color: forestGreen });
  y -= 16;
  for (const item of booking.items) {
    page.drawText(
      `${item.varietyNameSnapshot}  x ${item.quantity}  @ ${pdfAmount(item.unitPricePaise)}  = ${pdfAmount(item.lineTotalPaise)}`,
      { x: 50, y, size: 10, font: fontReg, color: darkText }
    );
    y -= 14;
  }

  let verifiedSum = 0n;
  for (const e of booking.ledgerEntries) {
    if (e.entryType === 'VERIFIED_RECEIPT') verifiedSum += e.amountPaise;
    if (e.entryType === 'REFUND_COMPLETED' || e.entryType === 'PAYMENT_REVERSAL') verifiedSum -= e.amountPaise;
  }
  const outstanding = booking.totalPaise > verifiedSum ? booking.totalPaise - verifiedSum : 0n;

  y -= 18;
  page.drawText(`Total Booking Value: ${pdfAmount(booking.totalPaise)}`, {
    x: 50,
    y,
    size: 11,
    font: fontBold,
    color: darkText,
  });
  y -= 15;
  page.drawText(`Net Verified Payment: ${pdfAmount(verifiedSum)}`, {
    x: 50,
    y,
    size: 10,
    font: fontReg,
    color: forestGreen,
  });
  y -= 15;
  page.drawText(`Outstanding Balance: ${pdfAmount(outstanding)}`, {
    x: 50,
    y,
    size: 10,
    font: fontReg,
    color: darkText,
  });

  // Embed verification QR code
  const qrDataUrl = await QRCode.toDataURL(verifyUrl, { width: 120, margin: 1 });
  const qrBytes = Buffer.from(qrDataUrl.split(',')[1] ?? '', 'base64');
  const qrImage = await pdfDoc.embedPng(qrBytes);
  page.drawImage(qrImage, { x: 430, y: 680, width: 100, height: 100 });
  page.drawText('Scan to verify', { x: 445, y: 668, size: 8, font: fontReg, color: mutedText });

  const pdfBytes = Buffer.from(await pdfDoc.save());
  const objectKey = generatePrivateObjectKey('documents', 'pdf');
  await storePrivateObject(objectKey, pdfBytes, 'application/pdf');

  const doc = await prisma.document.create({
    data: {
      documentNumber,
      verificationToken,
      bookingId: booking.id,
      documentType: params.documentType,
      currentVersion: 1,
      issuedBy: params.actorId,
      versions: {
        create: {
          versionNumber: 1,
          storageObjectKey: objectKey,
          snapshotData: {
            documentNumber,
            bookingReference: booking.publicReference,
            totalPaise: booking.totalPaise.toString(),
            verifiedPaise: verifiedSum.toString(),
            outstandingPaise: outstanding.toString(),
          },
        },
      },
    },
    include: { versions: true },
  });

  return doc;
}

export async function verifyPublicDocumentToken(token: string) {
  const doc = await prisma.document.findUnique({
    where: { verificationToken: token },
    include: { booking: { select: { publicReference: true, bookingStatus: true } } },
  });
  if (!doc) {
    return null;
  }
  return {
    authentic: true,
    documentNumber: doc.documentNumber,
    documentType: doc.documentType,
    issuedAt: doc.issuedAt,
    version: doc.currentVersion,
    bookingReference: doc.booking?.publicReference ?? null,
    bookingStatus: doc.booking?.bookingStatus ?? null,
  };
}
