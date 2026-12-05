import { Router } from 'express';
import { BookingSource, DeliveryPreference, PaymentMethod } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { AppError, serializeBigInt } from '../../lib/errors.js';
import { requireAuth } from '../../modules/auth/auth.middleware.js';
import { requireCustomerOwner } from '../../permissions/rbac.js';
import { createBooking, getBookingPaymentSummary } from '../../modules/bookings/booking.service.js';
import { submitPaymentClaim } from '../../modules/payments/payment.service.js';
import { submitCancellationRequest } from '../../modules/refunds/refund.service.js';
import { runWithIdempotency } from '../../lib/idempotency.js';
import {
  createSignedDownloadUrl,
  generatePrivateObjectKey,
  readPrivateObject,
  storePrivateObject,
  validateUploadFile,
  verifySignedDownloadParams,
} from '../../lib/storage.js';
import { generateBookingDocument } from '../../modules/documents/document.service.js';

export const bookingsRouter = Router();

const createBookingSchema = z.object({
  seasonId: z.string().uuid(),
  deliveryPreference: z.nativeEnum(DeliveryPreference),
  deliveryAddressSnapshot: z.object({
    fullName: z.string().min(2),
    mobile: z.string().min(8),
    whatsapp: z.string().optional(),
    country: z.string().default('India'),
    state: z.string().min(2),
    district: z.string().min(2),
    tehsil: z.string().min(1),
    villageCity: z.string().min(1),
    pincode: z.string().min(4),
    addressLine: z.string().min(4),
    orchardName: z.string().optional(),
  }),
  items: z
    .array(
      z.object({
        plantVarietyId: z.string().uuid(),
        quantity: z.number().int().positive(),
        nurseryLocationId: z.string().uuid().optional(),
      })
    )
    .min(1),
  remarks: z.string().max(500).optional(),
  acceptedPolicy: z.literal(true),
});

bookingsRouter.post('/bookings', requireAuth, async (req, res, next) => {
  try {
    if (!req.auth?.customerId) {
      throw new AppError(400, 'CUSTOMER_PROFILE_REQUIRED', 'Customer profile is required to book online.');
    }
    const input = createBookingSchema.parse(req.body);
    const idemKey = req.get('Idempotency-Key') ?? undefined;

    const result = await runWithIdempotency(idemKey, '/api/v1/bookings', input, async () => {
      const booking = await createBooking({
        customerId: req.auth!.customerId!,
        seasonId: input.seasonId,
        bookingSource: BookingSource.ONLINE_WEB,
        deliveryPreference: input.deliveryPreference,
        deliveryAddressSnapshot: input.deliveryAddressSnapshot,
        items: input.items,
        remarks: input.remarks,
        actorId: req.auth!.userId,
        actorRole: 'CUSTOMER',
        ipAddress: req.ip,
        requestId: req.requestId,
      });
      return { statusCode: 201, body: { ok: true, requestId: req.requestId, data: booking } };
    });

    res.status(result.statusCode).json(serializeBigInt(result.body));
  } catch (err) {
    next(err);
  }
});

bookingsRouter.get('/bookings', requireAuth, async (req, res, next) => {
  try {
    if (!req.auth?.customerId) {
      res.json({ ok: true, requestId: req.requestId, data: [] });
      return;
    }
    const bookings = await prisma.booking.findMany({
      where: { customerId: req.auth.customerId, isArchived: false },
      include: {
        season: { select: { name: true, nameHi: true } },
        items: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(bookings) });
  } catch (err) {
    next(err);
  }
});

bookingsRouter.get('/bookings/:id', requireAuth, async (req, res, next) => {
  try {
    const booking = await prisma.booking.findUnique({
      where: { id: req.params.id },
      include: {
        season: true,
        items: true,
        policyVersion: true,
        paymentAllocations: { include: { payment: { include: { proofs: true } } } },
        dispatches: { include: { deliveryConfirmation: true, transporter: true } },
        documents: true,
      },
    });
    if (!booking) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }
    requireCustomerOwner(req.auth, booking.customerId);
    const summary = await getBookingPaymentSummary(booking.id);
    res.json({
      ok: true,
      requestId: req.requestId,
      data: serializeBigInt({ booking, paymentSummary: summary }),
    });
  } catch (err) {
    next(err);
  }
});

bookingsRouter.get('/bookings/:id/timeline', requireAuth, async (req, res, next) => {
  try {
    const booking = await prisma.booking.findUnique({
      where: { id: req.params.id },
      select: { customerId: true },
    });
    if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    requireCustomerOwner(req.auth, booking.customerId);

    const events = await prisma.bookingStatusEvent.findMany({
      where: { bookingId: req.params.id },
      orderBy: { createdAt: 'asc' },
    });
    res.json({ ok: true, requestId: req.requestId, data: events });
  } catch (err) {
    next(err);
  }
});

bookingsRouter.get('/bookings/:id/payment-summary', requireAuth, async (req, res, next) => {
  try {
    const bookingId = req.params.id;
    if (!bookingId) throw new AppError(400, 'INVALID_BOOKING_ID', 'Booking ID is required.');

    const booking = await prisma.booking.findUnique({
      where: { id: bookingId },
      select: { customerId: true },
    });
    if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    requireCustomerOwner(req.auth, booking.customerId);

    const summary = await getBookingPaymentSummary(bookingId);
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(summary) });
  } catch (err) {
    next(err);
  }
});

bookingsRouter.post('/bookings/:id/cancellation-request', requireAuth, async (req, res, next) => {
  try {
    const bookingId = req.params.id;
    if (!bookingId) throw new AppError(400, 'INVALID_BOOKING_ID', 'Booking ID is required.');

    if (!req.auth?.customerId) {
      throw new AppError(403, 'FORBIDDEN', 'Customer account required.');
    }
    const { reason } = z.object({ reason: z.string().min(5).max(500) }).parse(req.body);
    const refundReq = await submitCancellationRequest({
      bookingId,
      customerId: req.auth.customerId,
      reason,
      actorId: req.auth.userId,
    });
    res.status(201).json({ ok: true, requestId: req.requestId, data: serializeBigInt(refundReq) });
  } catch (err) {
    next(err);
  }
});

bookingsRouter.post('/bookings/:id/payments', requireAuth, async (req, res, next) => {
  try {
    const bookingId = req.params.id;
    if (!bookingId) throw new AppError(400, 'INVALID_BOOKING_ID', 'Booking ID is required.');

    if (!req.auth?.customerId) {
      throw new AppError(403, 'FORBIDDEN', 'Customer account required.');
    }
    const body = z
      .object({
        paymentMethod: z.nativeEnum(PaymentMethod),
        claimedAmountPaise: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]),
        transactionReference: z.string().min(4).max(100),
        paymentDate: z.string().datetime().or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
      })
      .parse(req.body);

    const payment = await submitPaymentClaim({
      bookingId,
      customerId: req.auth.customerId,
      paymentMethod: body.paymentMethod,
      claimedAmountPaise: BigInt(body.claimedAmountPaise),
      transactionReference: body.transactionReference,
      paymentDate: new Date(body.paymentDate),
      submittedBy: req.auth.userId,
    });

    res.status(201).json({ ok: true, requestId: req.requestId, data: serializeBigInt(payment) });
  } catch (err) {
    next(err);
  }
});

bookingsRouter.post('/payments/:id/proofs/upload', requireAuth, async (req, res, next) => {
  try {
    const payment = await prisma.payment.findUnique({ where: { id: req.params.id } });
    if (!payment) throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.');
    requireCustomerOwner(req.auth, payment.customerId);

    const body = z
      .object({
        filename: z.string().min(1).max(200),
        contentType: z.string(),
        base64Data: z.string().min(1).max(15_000_000),
      })
      .parse(req.body);

    const safeFilename = body.filename.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120);
    const buffer = Buffer.from(body.base64Data, 'base64');
    validateUploadFile(body.contentType, buffer.byteLength, buffer);

    const ext = safeFilename.split('.').pop() ?? 'bin';
    const objectKey = generatePrivateObjectKey('proofs', ext);
    const { sha256 } = await storePrivateObject(objectKey, buffer, body.contentType);

    const duplicateHash = await prisma.paymentProof.findFirst({
      where: { sha256Hash: sha256, paymentId: { not: payment.id } },
    });

    const proof = await prisma.paymentProof.create({
      data: {
        paymentId: payment.id,
        storageObjectKey: objectKey,
        originalFilename: safeFilename,
        contentType: body.contentType,
        fileSize: buffer.byteLength,
        sha256Hash: sha256,
        uploadStatus: 'UPLOADED',
        scanStatus: duplicateHash ? 'DUPLICATE_IMAGE_FLAGGED' : 'VALIDATED',
        uploadedBy: req.auth!.userId,
      },
    });

    if (duplicateHash) {
      await prisma.payment.update({
        where: { id: payment.id },
        data: { isDuplicateFlagged: true },
      });
    }

    res.status(201).json({ ok: true, requestId: req.requestId, data: proof });
  } catch (err) {
    next(err);
  }
});

bookingsRouter.get('/payments/:id/proofs/:proofId/url', requireAuth, async (req, res, next) => {
  try {
    const proof = await prisma.paymentProof.findUnique({
      where: { id: req.params.proofId },
      include: { payment: true },
    });
    if (!proof || proof.paymentId !== req.params.id) {
      throw new AppError(404, 'PROOF_NOT_FOUND', 'Payment proof not found.');
    }
    requireCustomerOwner(req.auth, proof.payment.customerId);
    const url = await createSignedDownloadUrl(proof.storageObjectKey, 300);
    res.json({ ok: true, requestId: req.requestId, data: { url } });
  } catch (err) {
    next(err);
  }
});

bookingsRouter.get('/bookings/:id/documents/:docId/url', requireAuth, async (req, res, next) => {
  try {
    const doc = await prisma.document.findUnique({
      where: { id: req.params.docId },
      include: { booking: true, versions: { orderBy: { versionNumber: 'desc' }, take: 1 } },
    });
    if (!doc || doc.bookingId !== req.params.id || !doc.booking) {
      throw new AppError(404, 'DOCUMENT_NOT_FOUND', 'Document not found.');
    }
    requireCustomerOwner(req.auth, doc.booking.customerId);
    const latest = doc.versions[0];
    if (!latest) throw new AppError(404, 'DOCUMENT_VERSION_NOT_FOUND', 'Document file missing.');
    const url = await createSignedDownloadUrl(latest.storageObjectKey, 300);
    res.json({ ok: true, requestId: req.requestId, data: { url } });
  } catch (err) {
    next(err);
  }
});

bookingsRouter.post('/bookings/:id/documents/confirmation', requireAuth, async (req, res, next) => {
  try {
    const booking = await prisma.booking.findUnique({ where: { id: req.params.id } });
    if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    requireCustomerOwner(req.auth, booking.customerId);
    const doc = await generateBookingDocument({
      bookingId: booking.id,
      documentType: 'BOOKING_CONFIRMATION',
      actorId: req.auth!.userId,
    });
    res.status(201).json({ ok: true, requestId: req.requestId, data: doc });
  } catch (err) {
    next(err);
  }
});

bookingsRouter.get('/files/download', async (req, res, next) => {
  try {
    const key = String(req.query.key ?? '');
    const exp = String(req.query.exp ?? '');
    const sig = String(req.query.sig ?? '');
    verifySignedDownloadParams(key, exp, sig);
    const buf = await readPrivateObject(key);
    res.setHeader('Content-Disposition', 'inline');
    res.send(buf);
  } catch (err) {
    next(err);
  }
});
