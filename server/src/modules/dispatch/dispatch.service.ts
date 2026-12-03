import {
  BookingStatus,
  DeliveryPreference,
  FulfilmentStatus,
} from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/errors.js';
import { generatePublicRef } from '../../lib/crypto.js';
import { calculateNetVerifiedPaise, calculateOutstandingPaise } from '../payments/financial-math.js';
import { assertTransition, FULFILMENT_TRANSITIONS } from '../bookings/state-machines.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { isSeasonDispatchEnabled } from '../seasons/season.service.js';

export interface CreateDispatchInput {
  bookingId: string;
  nurseryLocationId: string;
  deliveryMethod: DeliveryPreference;
  transporterId?: string;
  vehicleNumber?: string;
  driverContact?: string;
  trackingReference?: string;
  transportChargePaise?: bigint;
  expectedDeliveryAt?: Date;
  remarks?: string;
  items: Array<{ bookingItemId: string; quantity: number }>;
  actorId: string;
  actorRole: string;
  requestId?: string;
}

export async function markBookingPlantsReady(params: {
  bookingId: string;
  actorId: string;
  actorRole: string;
}) {
  return prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUnique({
      where: { id: params.bookingId },
      include: { items: { include: { allocations: true } } },
    });
    if (!booking) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }
    if (booking.bookingStatus !== BookingStatus.CONFIRMED) {
      throw new AppError(409, 'BOOKING_NOT_CONFIRMED', 'Only confirmed bookings can be prepared for dispatch.');
    }

    assertTransition('FULFILMENT', FULFILMENT_TRANSITIONS, booking.fulfilmentStatus, FulfilmentStatus.READY);

    for (const item of booking.items) {
      await tx.inventoryAllocation.updateMany({
        where: { bookingItemId: item.id },
        data: { isReady: true },
      });
    }

    const updated = await tx.booking.update({
      where: { id: booking.id },
      data: { fulfilmentStatus: FulfilmentStatus.READY },
    });

    await tx.bookingStatusEvent.create({
      data: {
        bookingId: booking.id,
        machine: 'FULFILMENT',
        previousStatus: booking.fulfilmentStatus,
        newStatus: FulfilmentStatus.READY,
        actorId: params.actorId,
        reason: 'Allocated plants passed quality check and are marked ready.',
      },
    });

    await recordAuditLog(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'PLANTS_MARKED_READY',
        entityType: 'Booking',
        entityId: booking.id,
      },
      tx
    );

    return updated;
  });
}

/**
 * STRICT INVARIANT:
 * Re-evaluates 100% payment, confirmation, readiness, physical stock, and holds
 * INSIDE the database transaction with row-level locking.
 * No role, endpoint, or bulk operation can bypass this.
 */
export async function createOperationalDispatch(input: CreateDispatchInput) {
  if (input.items.length === 0) {
    throw new AppError(400, 'EMPTY_DISPATCH', 'At least one item quantity is required for dispatch.');
  }

  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<Array<{ id: string }>>`
      SELECT id FROM bookings WHERE id = ${input.bookingId} FOR UPDATE
    `;
    if (!locked[0]) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }

    const booking = await tx.booking.findUniqueOrThrow({
      where: { id: input.bookingId },
      include: {
        season: true,
        items: { include: { allocations: true } },
        ledgerEntries: true,
      },
    });

    const seasonDispatchCheck = isSeasonDispatchEnabled(booking.season);
    if (!seasonDispatchCheck.allowed) {
      throw new AppError(
        409,
        'SEASON_DISPATCH_DISABLED',
        seasonDispatchCheck.reason ?? 'Dispatch operations are not enabled for this season.'
      );
    }

    if (booking.isHistorical) {
      throw new AppError(
        409,
        'HISTORICAL_BOOKING_DISPATCH_FORBIDDEN',
        'Historical imported records cannot be used to authorize a new operational dispatch.'
      );
    }
    if (booking.bookingStatus !== BookingStatus.CONFIRMED) {
      throw new AppError(
        409,
        'DISPATCH_BOOKING_NOT_CONFIRMED',
        `Booking must be CONFIRMED before dispatch (current: ${booking.bookingStatus}).`
      );
    }
    if (booking.operationalHoldReason) {
      throw new AppError(
        409,
        'DISPATCH_BLOCKED_BY_HOLD',
        `Booking has an active operational hold: ${booking.operationalHoldReason}`
      );
    }

    // Recompute net verified payment from append-only ledger
    let receipts = 0n;
    let refunds = 0n;
    let reversals = 0n;
    for (const entry of booking.ledgerEntries) {
      if (entry.entryType === 'VERIFIED_RECEIPT') receipts += entry.amountPaise;
      if (entry.entryType === 'REFUND_COMPLETED') refunds += entry.amountPaise;
      if (entry.entryType === 'PAYMENT_REVERSAL') reversals += entry.amountPaise;
    }
    const netVerified = calculateNetVerifiedPaise(receipts, refunds, reversals);
    const outstanding = calculateOutstandingPaise(booking.totalPaise, netVerified);

    if (outstanding > 0n) {
      throw new AppError(
        409,
        'DISPATCH_PAYMENT_INCOMPLETE',
        `Full payment (100%) is required before dispatch or self-pickup. Outstanding balance: ${outstanding.toString()} paise.`
      );
    }

    if (
      booking.fulfilmentStatus !== FulfilmentStatus.READY &&
      booking.fulfilmentStatus !== FulfilmentStatus.PARTIALLY_DISPATCHED
    ) {
      throw new AppError(
        409,
        'DISPATCH_PLANTS_NOT_READY',
        `Allocated plants must be marked READY before dispatch (current: ${booking.fulfilmentStatus}).`
      );
    }

    // Validate each item's allocation, readiness, and physical stock
    for (const reqItem of input.items) {
      if (!Number.isInteger(reqItem.quantity) || reqItem.quantity <= 0) {
        throw new AppError(400, 'INVALID_QUANTITY', 'Dispatch quantity must be a positive integer.');
      }
      const bItem = booking.items.find((i) => i.id === reqItem.bookingItemId);
      if (!bItem) {
        throw new AppError(404, 'BOOKING_ITEM_NOT_FOUND', 'Booking item not found.');
      }
      const alloc = bItem.allocations[0];
      if (!alloc || !alloc.isReady) {
        throw new AppError(409, 'ALLOCATION_NOT_READY', `Plants for ${bItem.varietyNameSnapshot} are not ready.`);
      }
      const remainingToDispatch = alloc.quantity - alloc.dispatchedQty;
      if (reqItem.quantity > remainingToDispatch) {
        throw new AppError(
          409,
          'DISPATCH_EXCEEDS_ALLOCATION',
          `Cannot dispatch ${reqItem.quantity} for ${bItem.varietyNameSnapshot}; remaining: ${remainingToDispatch}.`
        );
      }

      const bal = await tx.inventoryBalance.findUniqueOrThrow({
        where: { id: alloc.inventoryBalanceId },
      });
      if (bal.physicalQty - bal.dispatchedQty < reqItem.quantity) {
        throw new AppError(
          409,
          'INSUFFICIENT_PHYSICAL_STOCK',
          `Insufficient physical stock for ${bItem.varietyNameSnapshot}.`
        );
      }

      await tx.inventoryAllocation.update({
        where: { id: alloc.id },
        data: { dispatchedQty: { increment: reqItem.quantity } },
      });

      await tx.inventoryBalance.update({
        where: { id: bal.id },
        data: {
          allocatedQty: { decrement: reqItem.quantity },
          dispatchedQty: { increment: reqItem.quantity },
          physicalQty: { decrement: reqItem.quantity },
          qualityApprovedQty: { decrement: Math.min(bal.qualityApprovedQty, reqItem.quantity) },
          version: { increment: 1 },
        },
      });

      await tx.inventoryMovement.create({
        data: {
          inventoryBalanceId: bal.id,
          movementType: 'DISPATCH_DEDUCTION',
          quantityDelta: -reqItem.quantity,
          referenceType: 'Booking',
          referenceId: booking.id,
          reason: `Dispatched for ${booking.publicReference}`,
          recordedBy: input.actorId,
        },
      });
    }

    const dispatch = await tx.dispatch.create({
      data: {
        publicReference: generatePublicRef('KGN-DSP'),
        bookingId: booking.id,
        nurseryLocationId: input.nurseryLocationId,
        deliveryMethod: input.deliveryMethod,
        transporterId: input.transporterId,
        vehicleNumber: input.vehicleNumber,
        driverContact: input.driverContact,
        trackingReference: input.trackingReference,
        transportChargePaise: input.transportChargePaise ?? 0n,
        expectedDeliveryAt: input.expectedDeliveryAt,
        remarks: input.remarks,
        dispatchedBy: input.actorId,
      },
    });

    for (const reqItem of input.items) {
      await tx.dispatchItem.create({
        data: {
          dispatchId: dispatch.id,
          bookingItemId: reqItem.bookingItemId,
          quantity: reqItem.quantity,
        },
      });
    }

    // Check if all allocations are now fully dispatched
    const updatedAllocs = await tx.inventoryAllocation.findMany({
      where: { bookingItemId: { in: booking.items.map((i) => i.id) } },
    });
    const allDispatched = updatedAllocs.every((a) => a.dispatchedQty >= a.quantity);
    const nextFulfilment = allDispatched
      ? input.deliveryMethod === DeliveryPreference.SELF_PICKUP
        ? FulfilmentStatus.COLLECTED
        : FulfilmentStatus.DISPATCHED
      : FulfilmentStatus.PARTIALLY_DISPATCHED;

    await tx.booking.update({
      where: { id: booking.id },
      data: { fulfilmentStatus: nextFulfilment },
    });

    await tx.bookingStatusEvent.create({
      data: {
        bookingId: booking.id,
        machine: 'FULFILMENT',
        previousStatus: booking.fulfilmentStatus,
        newStatus: nextFulfilment,
        actorId: input.actorId,
        reason: `Dispatch created (${dispatch.publicReference}).`,
        relatedEntityId: dispatch.id,
      },
    });

    await recordAuditLog(
      {
        actorId: input.actorId,
        actorRole: input.actorRole,
        action: 'DISPATCH_CREATED',
        entityType: 'Dispatch',
        entityId: dispatch.id,
        newValues: {
          publicReference: dispatch.publicReference,
          bookingId: booking.id,
          deliveryMethod: input.deliveryMethod,
        },
        requestId: input.requestId,
      },
      tx
    );

    return dispatch;
  });
}

export async function confirmDelivery(params: {
  dispatchId: string;
  receivedBy?: string;
  remarks?: string;
  actorId: string;
  actorRole: string;
}) {
  return prisma.$transaction(async (tx) => {
    const dispatch = await tx.dispatch.findUnique({
      where: { id: params.dispatchId },
      include: { booking: true },
    });
    if (!dispatch) {
      throw new AppError(404, 'DISPATCH_NOT_FOUND', 'Dispatch record not found.');
    }

    const confirmation = await tx.deliveryConfirmation.create({
      data: {
        dispatchId: dispatch.id,
        receivedBy: params.receivedBy,
        remarks: params.remarks,
        recordedBy: params.actorId,
      },
    });

    await tx.booking.update({
      where: { id: dispatch.bookingId },
      data: {
        fulfilmentStatus: FulfilmentStatus.COMPLETED,
        bookingStatus: BookingStatus.COMPLETED,
        completedAt: new Date(),
      },
    });

    await recordAuditLog(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'DELIVERY_CONFIRMED',
        entityType: 'Dispatch',
        entityId: dispatch.id,
      },
      tx
    );

    return confirmation;
  });
}
