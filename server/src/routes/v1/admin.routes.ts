import { Router } from 'express';
import { BookingSource, CustomerCategory, DeliveryPreference } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { AppError, serializeBigInt } from '../../lib/errors.js';
import { generatePublicRef } from '../../lib/crypto.js';
import { requirePermission } from '../../permissions/rbac.js';
import { createBooking, getBookingPaymentSummary } from '../../modules/bookings/booking.service.js';
import { rejectPayment, reverseVerifiedPayment, verifyPayment } from '../../modules/payments/payment.service.js';
import { adjustInventoryBalance } from '../../modules/inventory/inventory.service.js';
import {
  confirmDelivery,
  createOperationalDispatch,
  markBookingPlantsReady,
} from '../../modules/dispatch/dispatch.service.js';
import { completeManualRefund, decideCancellationAndRefund } from '../../modules/refunds/refund.service.js';
import {
  confirmHistoricalImportJob,
  exportRowsToSafeCsv,
  stageImportJob,
} from '../../modules/imports/import.service.js';
import { getAdminDashboardMetrics, getVarietyDemandAnalytics } from '../../modules/analytics/analytics.service.js';
import { generateBookingDocument } from '../../modules/documents/document.service.js';
import { recordAuditLog } from '../../modules/audit/audit.service.js';
import {
  createSeason,
  requestFinalPaymentForSeason,
  transitionSeasonBookingWindow,
  transitionSeasonDispatchStatus,
} from '../../modules/seasons/season.service.js';
import { DispatchOperationalStatus } from '@prisma/client';

export const adminRouter = Router();

// Dashboard
adminRouter.get('/dashboard', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'dashboard:view');
    const seasonId = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
    const data = await getAdminDashboardMetrics(seasonId);
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(data) });
  } catch (err) {
    next(err);
  }
});

// Bookings list & manual creation
adminRouter.get('/bookings', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'booking:view');
    const page = Math.max(1, Number(req.query.page ?? 1));
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize ?? 25)));
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const where = {
      isArchived: false,
      ...(status ? { bookingStatus: status as never } : {}),
      ...(q
        ? {
            OR: [
              { publicReference: { contains: q, mode: 'insensitive' as const } },
              { customer: { fullName: { contains: q, mode: 'insensitive' as const } } },
              { customer: { mobile: { contains: q } } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        include: {
          customer: { select: { id: true, publicReference: true, fullName: true, mobile: true } },
          season: { select: { id: true, name: true } },
          items: true,
        },
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.booking.count({ where }),
    ]);

    res.json({
      ok: true,
      requestId: req.requestId,
      data: serializeBigInt({ items, total, page, pageSize }),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/bookings', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'booking:create');
    const body = z
      .object({
        customerId: z.string().uuid(),
        seasonId: z.string().uuid(),
        bookingSource: z.nativeEnum(BookingSource),
        deliveryPreference: z.nativeEnum(DeliveryPreference),
        deliveryAddressSnapshot: z.object({
          fullName: z.string().min(2).max(120),
          mobile: z.string().min(8).max(20),
          state: z.string().min(2).max(80),
          district: z.string().min(2).max(80),
          tehsil: z.string().max(80).optional(),
          villageCity: z.string().max(80).optional(),
          pincode: z.string().max(12).optional(),
          addressLine: z.string().min(4).max(300),
        }),
        items: z.array(z.object({ plantVarietyId: z.string().uuid(), quantity: z.number().int().positive() })).min(1),
        remarks: z.string().optional(),
      })
      .parse(req.body);

    const booking = await createBooking({
      ...body,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
      ipAddress: req.ip,
      requestId: req.requestId,
    });

    res.status(201).json({ ok: true, requestId: req.requestId, data: serializeBigInt(booking) });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/bookings/:id', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'booking:view');
    const booking = await prisma.booking.findUnique({
      where: { id: req.params.id },
      include: {
        customer: true,
        season: true,
        items: { include: { allocations: true, reservations: true } },
        paymentAllocations: { include: { payment: { include: { proofs: true } } } },
        dispatches: { include: { deliveryConfirmation: true } },
        statusEvents: { orderBy: { createdAt: 'asc' } },
        documents: true,
      },
    });
    if (!booking) throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    const summary = await getBookingPaymentSummary(booking.id);
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt({ booking, summary }) });
  } catch (err) {
    next(err);
  }
});

// Payments queue & verification
adminRouter.get('/payments', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'payment:view');
    const status = typeof req.query.status === 'string' ? req.query.status : undefined;
    const payments = await prisma.payment.findMany({
      where: status ? { status: status as never } : undefined,
      include: {
        customer: { select: { id: true, publicReference: true, fullName: true, mobile: true } },
        proofs: true,
        allocations: { include: { booking: { select: { id: true, publicReference: true, totalPaise: true } } } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(payments) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/payments/:id/verify', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'payment:verify');
    const body = z
      .object({
        verifiedAmountPaise: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]),
        notes: z.string().max(500).optional(),
      })
      .parse(req.body);

    const result = await verifyPayment({
      paymentId: req.params.id,
      verifiedAmountPaise: BigInt(body.verifiedAmountPaise),
      notes: body.notes,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
      requestId: req.requestId,
    });

    // Issue receipt document for linked bookings when newly verified
    if (!result.idempotentReplay) {
      const allocs = await prisma.paymentAllocation.findMany({
        where: { paymentId: req.params.id },
        select: { bookingId: true },
      });
      for (const a of allocs) {
        const summary = await getBookingPaymentSummary(a.bookingId);
        await generateBookingDocument({
          bookingId: a.bookingId,
          documentType: summary.outstandingPaise === 0n ? 'FINAL_PAYMENT_RECEIPT' : 'ADVANCE_PAYMENT_RECEIPT',
          actorId: auth.userId,
        });
      }
    }

    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(result) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/payments/:id/reject', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'payment:verify');
    const { reason } = z.object({ reason: z.string().min(3).max(500) }).parse(req.body);
    const payment = await rejectPayment({
      paymentId: req.params.id,
      reason,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
      requestId: req.requestId,
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(payment) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/payments/:id/reverse', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'payment:reverse');
    const { reason } = z.object({ reason: z.string().min(5).max(500) }).parse(req.body);
    const payment = await reverseVerifiedPayment({
      paymentId: req.params.id,
      reason,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
      requestId: req.requestId,
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(payment) });
  } catch (err) {
    next(err);
  }
});

// Customers CRM
adminRouter.get('/customers', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'customer:view');
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const customers = await prisma.customer.findMany({
      where: {
        isArchived: false,
        ...(q
          ? {
              OR: [
                { fullName: { contains: q, mode: 'insensitive' } },
                { mobile: { contains: q } },
                { publicReference: { contains: q, mode: 'insensitive' } },
              ],
            }
          : {}),
      },
      include: {
        _count: { select: { bookings: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ ok: true, requestId: req.requestId, data: customers });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/customers', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'customer:create');
    const body = z
      .object({
        fullName: z.string().min(2).max(120),
        email: z.string().email().optional(),
        mobile: z.string().min(8).max(20),
        whatsapp: z.string().optional(),
        category: z.nativeEnum(CustomerCategory).default(CustomerCategory.INDIVIDUAL_FARMER),
      })
      .parse(req.body);

    const customer = await prisma.customer.create({
      data: {
        publicReference: generatePublicRef('KGN-CUST'),
        ...body,
        registrationSource: 'ADMIN_MANUAL',
      },
    });
    await recordAuditLog({
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
      action: 'CUSTOMER_CREATED',
      entityType: 'Customer',
      entityId: customer.id,
    });
    res.status(201).json({ ok: true, requestId: req.requestId, data: customer });
  } catch (err) {
    next(err);
  }
});

// Inventory
adminRouter.get('/inventory', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'inventory:view');
    const balances = await prisma.inventoryBalance.findMany({
      include: {
        nurseryLocation: true,
        season: true,
        plantVariety: true,
      },
      orderBy: { updatedAt: 'desc' },
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(balances) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/inventory/adjustments', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'inventory:manage');
    const body = z
      .object({
        inventoryBalanceId: z.string().uuid(),
        adjustmentType: z.enum(['ADD_PHYSICAL', 'MORTALITY', 'DAMAGE', 'QUALITY_REJECT', 'SAFETY_BUFFER']),
        quantity: z.number().int().positive(),
        reason: z.string().min(3).max(500),
      })
      .parse(req.body);

    const updated = await adjustInventoryBalance({
      ...body,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(updated) });
  } catch (err) {
    next(err);
  }
});

// Dispatch & Fulfilment
adminRouter.post('/dispatch/:bookingId/ready', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'dispatch:create');
    const updated = await markBookingPlantsReady({
      bookingId: req.params.bookingId,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(updated) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/dispatch', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'dispatch:create');
    const body = z
      .object({
        bookingId: z.string().uuid(),
        nurseryLocationId: z.string().uuid(),
        deliveryMethod: z.nativeEnum(DeliveryPreference),
        vehicleNumber: z.string().optional(),
        driverContact: z.string().optional(),
        trackingReference: z.string().optional(),
        remarks: z.string().optional(),
        items: z.array(z.object({ bookingItemId: z.string().uuid(), quantity: z.number().int().positive() })).min(1),
      })
      .parse(req.body);

    const dispatch = await createOperationalDispatch({
      ...body,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
      requestId: req.requestId,
    });
    res.status(201).json({ ok: true, requestId: req.requestId, data: serializeBigInt(dispatch) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/dispatch/:id/deliver', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'dispatch:deliver');
    const body = z
      .object({
        receivedBy: z.string().optional(),
        remarks: z.string().optional(),
      })
      .parse(req.body);

    const confirmation = await confirmDelivery({
      dispatchId: req.params.id,
      ...body,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
    });
    res.json({ ok: true, requestId: req.requestId, data: confirmation });
  } catch (err) {
    next(err);
  }
});

// Refunds & Cancellations
adminRouter.get('/refunds', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'refund:view');
    const refunds = await prisma.refundRequest.findMany({
      include: {
        booking: { select: { publicReference: true, totalPaise: true, customer: { select: { fullName: true } } } },
        transactions: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(refunds) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/refunds/:id/decide', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'refund:approve');
    const body = z
      .object({
        decision: z.enum(['APPROVE', 'REJECT']),
        approvedAmountPaise: z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).optional(),
        decisionReason: z.string().min(3).max(500),
      })
      .parse(req.body);

    const updated = await decideCancellationAndRefund({
      refundRequestId: req.params.id,
      decision: body.decision,
      approvedAmountPaise: body.approvedAmountPaise !== undefined ? BigInt(body.approvedAmountPaise) : undefined,
      decisionReason: body.decisionReason,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(updated) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/refunds/:id/complete', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'refund:verify');
    const body = z
      .object({
        amountPaise: z.union([z.number().int().positive(), z.string().regex(/^\d+$/)]),
        transactionReference: z.string().min(4),
        paidAt: z.string(),
      })
      .parse(req.body);

    const txRecord = await completeManualRefund({
      refundRequestId: req.params.id,
      amountPaise: BigInt(body.amountPaise),
      transactionReference: body.transactionReference,
      paidAt: new Date(body.paidAt),
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(txRecord) });
  } catch (err) {
    next(err);
  }
});

// Bulk Imports & Safe CSV Export
adminRouter.post('/imports/stage', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'import:manage');
    const body = z
      .object({
        importType: z.enum(['HISTORICAL_BOOKINGS', 'CURRENT_BOOKINGS', 'CUSTOMERS']),
        filename: z.string().min(1),
        base64Data: z.string().min(1),
      })
      .parse(req.body);

    const job = await stageImportJob({
      importType: body.importType,
      filename: body.filename,
      buffer: Buffer.from(body.base64Data, 'base64'),
      actorId: auth.userId,
    });
    res.status(201).json({ ok: true, requestId: req.requestId, data: job });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/imports/:id/confirm', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'import:manage');
    const result = await confirmHistoricalImportJob({
      importJobId: req.params.id,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
    });
    res.json({ ok: true, requestId: req.requestId, data: result });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/analytics/varieties', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'analytics:view');
    const seasonId = typeof req.query.seasonId === 'string' ? req.query.seasonId : undefined;
    const data = await getVarietyDemandAnalytics(seasonId);
    res.json({ ok: true, requestId: req.requestId, data });
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/reports/export', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'reports:export');
    const bookings = await prisma.booking.findMany({
      include: { customer: true, season: true },
      orderBy: { createdAt: 'desc' },
      take: 5000,
    });
    const csv = exportRowsToSafeCsv(
      ['Booking Ref', 'Customer', 'Mobile', 'Season', 'Status', 'Payment Status', 'Fulfilment', 'Total Paise'],
      bookings.map((b) => [
        b.publicReference,
        b.customer.fullName,
        b.customer.mobile,
        b.season.name,
        b.bookingStatus,
        b.paymentStatus,
        b.fulfilmentStatus,
        b.totalPaise.toString(),
      ])
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="kgnuts-bookings-export.csv"');
    res.send(csv);
  } catch (err) {
    next(err);
  }
});

adminRouter.get('/audit-logs', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'audit:view');
    const logs = await prisma.auditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    res.json({ ok: true, requestId: req.requestId, data: logs });
  } catch (err) {
    next(err);
  }
});

adminRouter.put('/settings/company', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'settings:manage');
    const body = z
      .object({
        legalName: z.string().min(2),
        brandName: z.string().min(2),
        email: z.string().email(),
        phone: z.string().min(6),
        address: z.string().min(5),
        gstin: z.string().optional(),
        llpin: z.string().optional(),
      })
      .parse(req.body);

    const existing = await prisma.companyProfile.findFirst();
    const updated = existing
      ? await prisma.companyProfile.update({
          where: { id: existing.id },
          data: { ...body, isConfigured: true },
        })
      : await prisma.companyProfile.create({ data: { ...body, isConfigured: true } });

    await recordAuditLog({
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
      action: 'COMPANY_SETTINGS_UPDATED',
      entityType: 'CompanyProfile',
      entityId: updated.id,
    });

    res.json({ ok: true, requestId: req.requestId, data: updated });
  } catch (err) {
    next(err);
  }
});

// Season Control Centre
adminRouter.get('/seasons', async (req, res, next) => {
  try {
    requirePermission(req.auth, 'settings:manage');
    const seasons = await prisma.season.findMany({
      orderBy: { bookingOpensAt: 'desc' },
      include: { _count: { select: { bookings: true } } },
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(seasons) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/seasons', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'settings:manage');
    const body = z
      .object({
        code: z.string().min(3).max(40),
        name: z.string().min(3).max(120),
        nameHi: z.string().min(3).max(120),
        financialYear: z.string().min(4).max(20),
        bookingOpensAt: z.string().datetime(),
        bookingClosesAt: z.string().datetime(),
        finalPaymentOpensAt: z.string().datetime().optional(),
        finalPaymentDeadline: z.string().datetime().optional(),
        expectedDispatchStart: z.string().datetime(),
        expectedDispatchEnd: z.string().datetime(),
        autoOpenBooking: z.boolean().optional(),
        autoCloseBooking: z.boolean().optional(),
        publicAnnouncementEn: z.string().max(1000).optional(),
        publicAnnouncementHi: z.string().max(1000).optional(),
      })
      .parse(req.body);

    const season = await createSeason({
      ...body,
      bookingOpensAt: new Date(body.bookingOpensAt),
      bookingClosesAt: new Date(body.bookingClosesAt),
      finalPaymentOpensAt: body.finalPaymentOpensAt ? new Date(body.finalPaymentOpensAt) : undefined,
      finalPaymentDeadline: body.finalPaymentDeadline ? new Date(body.finalPaymentDeadline) : undefined,
      expectedDispatchStart: new Date(body.expectedDispatchStart),
      expectedDispatchEnd: new Date(body.expectedDispatchEnd),
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
    });
    res.status(201).json({ ok: true, requestId: req.requestId, data: serializeBigInt(season) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/seasons/:id/booking-window', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'settings:manage');
    const body = z
      .object({
        action: z.enum(['OPEN', 'PAUSE', 'CLOSE', 'REOPEN', 'EXTEND', 'ARCHIVE']),
        newBookingClosesAt: z.string().datetime().optional(),
        reason: z.string().max(500).optional(),
      })
      .parse(req.body);

    const updated = await transitionSeasonBookingWindow({
      seasonId: req.params.id,
      action: body.action,
      newBookingClosesAt: body.newBookingClosesAt ? new Date(body.newBookingClosesAt) : undefined,
      reason: body.reason,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(updated) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/seasons/:id/dispatch-status', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'settings:manage');
    const body = z
      .object({
        dispatchStatus: z.nativeEnum(DispatchOperationalStatus),
        reason: z.string().max(500).optional(),
      })
      .parse(req.body);

    const updated = await transitionSeasonDispatchStatus({
      seasonId: req.params.id,
      dispatchStatus: body.dispatchStatus,
      reason: body.reason,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
    });
    res.json({ ok: true, requestId: req.requestId, data: serializeBigInt(updated) });
  } catch (err) {
    next(err);
  }
});

adminRouter.post('/seasons/:id/request-final-payment', async (req, res, next) => {
  try {
    const auth = requirePermission(req.auth, 'payment:view');
    const body = z
      .object({
        bookingId: z.string().uuid().optional(),
        channels: z.array(z.enum(['IN_APP', 'EMAIL', 'WHATSAPP', 'SMS'])).min(1),
      })
      .parse(req.body);

    const result = await requestFinalPaymentForSeason({
      seasonId: req.params.id,
      bookingId: body.bookingId,
      channels: body.channels,
      actorId: auth.userId,
      actorRole: auth.roles.join(','),
    });
    res.json({ ok: true, requestId: req.requestId, data: result });
  } catch (err) {
    next(err);
  }
});
