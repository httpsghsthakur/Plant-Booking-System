import {
  BookingSource,
  BookingStatus,
  DeliveryPreference,
  PaymentStatus,
  Prisma,
  ReservationStatus,
  SeasonStatus,
} from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/errors.js';
import { generatePublicRef } from '../../lib/crypto.js';
import {
  calculateBookingTotals,
  calculateNetVerifiedPaise,
  calculateOutstandingPaise,
  calculateOverpaymentPaise,
} from '../payments/financial-math.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { isSeasonAcceptingBookings } from '../seasons/season.service.js';

export interface CreateBookingItemInput {
  plantVarietyId: string;
  quantity: number;
  nurseryLocationId?: string;
}

export interface CreateBookingInput {
  customerId: string;
  seasonId: string;
  bookingSource: BookingSource;
  deliveryPreference: DeliveryPreference;
  deliveryAddressSnapshot: Record<string, unknown>;
  items: CreateBookingItemInput[];
  remarks?: string;
  actorId: string;
  actorRole: string;
  ipAddress?: string;
  requestId?: string;
}

export async function createBooking(input: CreateBookingInput) {
  if (input.items.length === 0) {
    throw new AppError(400, 'EMPTY_BOOKING', 'At least one plant variety must be selected.');
  }

  return prisma.$transaction(async (tx) => {
    const season = await tx.season.findUnique({ where: { id: input.seasonId } });
    if (!season) {
      throw new AppError(404, 'SEASON_NOT_FOUND', 'Selected booking season was not found.');
    }
    const windowCheck = isSeasonAcceptingBookings(season);
    if (!windowCheck.allowed) {
      throw new AppError(400, 'SEASON_NOT_OPEN', windowCheck.reason ?? 'Selected booking season is not open.');
    }

    const policy = season.policyVersionId
      ? await tx.policyVersion.findUnique({ where: { id: season.policyVersionId } })
      : await tx.policyVersion.findFirst({
          where: { isCurrent: true },
          orderBy: { publishedAt: 'desc' },
        });
    if (!policy) {
      throw new AppError(500, 'POLICY_NOT_CONFIGURED', 'No active booking policy version configured.');
    }

    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer || customer.isArchived) {
      throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer record not found.');
    }

    const resolvedItems: Array<{
      plantVarietyId: string;
      seasonPriceId: string;
      varietyNameSnapshot: string;
      quantity: number;
      unitPricePaise: bigint;
      lineTotalPaise: bigint;
      inventoryBalanceId: string;
    }> = [];

    for (const item of input.items) {
      if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
        throw new AppError(400, 'INVALID_QUANTITY', 'Quantity must be a positive integer.');
      }

      const variety = await tx.plantVariety.findUnique({ where: { id: item.plantVarietyId } });
      if (!variety || !variety.isActive) {
        throw new AppError(404, 'VARIETY_NOT_FOUND', 'Plant variety is not available.');
      }
      if (item.quantity < variety.minBookingQty || item.quantity > variety.maxBookingQty) {
        throw new AppError(
          400,
          'QUANTITY_OUT_OF_RANGE',
          `Quantity for ${variety.name} must be between ${variety.minBookingQty} and ${variety.maxBookingQty}.`
        );
      }

      const seasonPrice = await tx.seasonPrice.findFirst({
        where: {
          seasonId: season.id,
          plantVarietyId: variety.id,
          isActive: true,
        },
      });
      if (!seasonPrice) {
        throw new AppError(400, 'PRICE_NOT_CONFIGURED', `Fixed price not configured for ${variety.name}.`);
      }

      // Lock inventory_balances row atomically to prevent overselling
      const lockedRows = await tx.$queryRaw<
        Array<{
          id: string;
          physical_qty: number;
          quality_approved_qty: number;
          damaged_qty: number;
          rejected_qty: number;
          mortality_qty: number;
          safety_buffer_qty: number;
          bookable_future_qty: number;
          reserved_qty: number;
          allocated_qty: number;
        }>
      >`
        SELECT id, physical_qty, quality_approved_qty, damaged_qty, rejected_qty,
               mortality_qty, safety_buffer_qty, bookable_future_qty, reserved_qty, allocated_qty
        FROM inventory_balances
        WHERE season_id = ${season.id}
          AND plant_variety_id = ${variety.id}
          ${item.nurseryLocationId ? Prisma.sql`AND nursery_location_id = ${item.nurseryLocationId}` : Prisma.empty}
        ORDER BY (quality_approved_qty + bookable_future_qty - reserved_qty - allocated_qty - safety_buffer_qty) DESC
        LIMIT 1
        FOR UPDATE
      `;

      const bal = lockedRows[0];
      if (!bal) {
        throw new AppError(409, 'INVENTORY_NOT_FOUND', `No inventory balance found for ${variety.name}.`);
      }

      const available =
        bal.quality_approved_qty +
        bal.bookable_future_qty -
        bal.safety_buffer_qty -
        bal.reserved_qty -
        bal.allocated_qty;

      if (available < item.quantity) {
        throw new AppError(
          409,
          'INSUFFICIENT_INVENTORY',
          `Insufficient available plants for ${variety.name}. Requested: ${item.quantity}, Available: ${Math.max(0, available)}.`
        );
      }

      await tx.inventoryBalance.update({
        where: { id: bal.id },
        data: {
          reservedQty: { increment: item.quantity },
          version: { increment: 1 },
        },
      });

      const lineTotalPaise = BigInt(item.quantity) * seasonPrice.unitPricePaise;
      resolvedItems.push({
        plantVarietyId: variety.id,
        seasonPriceId: seasonPrice.id,
        varietyNameSnapshot: variety.name,
        quantity: item.quantity,
        unitPricePaise: seasonPrice.unitPricePaise,
        lineTotalPaise,
        inventoryBalanceId: bal.id,
      });
    }

    const totals = calculateBookingTotals(
      resolvedItems.map((i) => ({ quantity: i.quantity, unitPricePaise: i.unitPricePaise }))
    );

    const reservationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const booking = await tx.booking.create({
      data: {
        publicReference: generatePublicRef('KGN-BK'),
        customerId: customer.id,
        seasonId: season.id,
        bookingSource: input.bookingSource,
        bookingStatus: BookingStatus.AWAITING_ADVANCE,
        paymentStatus: PaymentStatus.UNPAID,
        subtotalPaise: totals.subtotalPaise,
        taxPaise: totals.taxPaise,
        additionalChargesPaise: totals.additionalChargesPaise,
        adjustmentPaise: totals.adjustmentPaise,
        totalPaise: totals.totalPaise,
        requiredAdvancePaise: totals.requiredAdvancePaise,
        policyVersionId: policy.id,
        deliveryPreference: input.deliveryPreference,
        deliveryAddressSnapshot: input.deliveryAddressSnapshot as Prisma.InputJsonValue,
        remarks: input.remarks,
        reservationExpiresAt,
        createdBy: input.actorId,
      },
    });

    for (const item of resolvedItems) {
      const bookingItem = await tx.bookingItem.create({
        data: {
          bookingId: booking.id,
          plantVarietyId: item.plantVarietyId,
          seasonPriceId: item.seasonPriceId,
          varietyNameSnapshot: item.varietyNameSnapshot,
          quantity: item.quantity,
          unitPricePaise: item.unitPricePaise,
          lineTotalPaise: item.lineTotalPaise,
        },
      });

      await tx.inventoryReservation.create({
        data: {
          bookingItemId: bookingItem.id,
          inventoryBalanceId: item.inventoryBalanceId,
          quantity: item.quantity,
          status: ReservationStatus.ACTIVE,
          expiresAt: reservationExpiresAt,
        },
      });

      await tx.inventoryMovement.create({
        data: {
          inventoryBalanceId: item.inventoryBalanceId,
          movementType: 'RESERVATION_HOLD',
          quantityDelta: item.quantity,
          referenceType: 'Booking',
          referenceId: booking.id,
          reason: `24-hour reservation for ${booking.publicReference}`,
          recordedBy: input.actorId,
        },
      });
    }

    await tx.bookingPolicyAcceptance.create({
      data: {
        bookingId: booking.id,
        policyVersionId: policy.id,
        acceptedBy: input.actorId,
        ipAddress: input.ipAddress,
      },
    });

    await tx.bookingStatusEvent.create({
      data: {
        bookingId: booking.id,
        machine: 'BOOKING',
        previousStatus: 'NEW',
        newStatus: BookingStatus.AWAITING_ADVANCE,
        actorId: input.actorId,
        reason: 'Booking created with 24-hour temporary inventory reservation.',
      },
    });

    await recordAuditLog(
      {
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'BOOKING_CREATED',
        entityType: 'Booking',
        entityId: booking.id,
        newValues: {
          publicReference: booking.publicReference,
          totalPaise: booking.totalPaise.toString(),
          requiredAdvancePaise: booking.requiredAdvancePaise.toString(),
        },
        requestId: input.requestId,
      },
      tx
    );

    return booking;
  });
}

export async function getBookingPaymentSummary(bookingId: string) {
  const booking = await prisma.booking.findUnique({
    where: { id: bookingId },
    include: {
      ledgerEntries: true,
      paymentAllocations: {
        include: { payment: true },
      },
    },
  });

  if (!booking) {
    throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
  }

  let verifiedReceiptsPaise = 0n;
  let completedRefundsPaise = 0n;
  let paymentReversalsPaise = 0n;

  for (const entry of booking.ledgerEntries) {
    if (entry.entryType === 'VERIFIED_RECEIPT') {
      verifiedReceiptsPaise += entry.amountPaise;
    } else if (entry.entryType === 'REFUND_COMPLETED') {
      completedRefundsPaise += entry.amountPaise;
    } else if (entry.entryType === 'PAYMENT_REVERSAL') {
      paymentReversalsPaise += entry.amountPaise;
    }
  }

  const netVerifiedPaise = calculateNetVerifiedPaise(
    verifiedReceiptsPaise,
    completedRefundsPaise,
    paymentReversalsPaise
  );
  const outstandingPaise = calculateOutstandingPaise(booking.totalPaise, netVerifiedPaise);
  const overpaymentPaise = calculateOverpaymentPaise(booking.totalPaise, netVerifiedPaise);

  let pendingVerificationPaise = 0n;
  for (const alloc of booking.paymentAllocations) {
    if (alloc.payment.status === 'SUBMITTED' || alloc.payment.status === 'UNDER_REVIEW') {
      pendingVerificationPaise += alloc.allocatedPaise;
    }
  }

  const paidPercent =
    booking.totalPaise > 0n
      ? Number((netVerifiedPaise * 100n) / booking.totalPaise)
      : 0;

  return {
    bookingId: booking.id,
    publicReference: booking.publicReference,
    bookingStatus: booking.bookingStatus,
    paymentStatus: booking.paymentStatus,
    fulfilmentStatus: booking.fulfilmentStatus,
    totalPaise: booking.totalPaise,
    requiredAdvancePaise: booking.requiredAdvancePaise,
    netVerifiedPaise,
    pendingVerificationPaise,
    outstandingPaise,
    overpaymentPaise,
    paidPercent: Math.min(100, Math.max(0, paidPercent)),
    dispatchFinanciallyEligible:
      booking.bookingStatus === BookingStatus.CONFIRMED &&
      outstandingPaise === 0n &&
      netVerifiedPaise >= booking.totalPaise,
  };
}
