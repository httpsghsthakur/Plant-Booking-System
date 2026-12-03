import { BookingStatus, ReservationStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/errors.js';
import {
  assertTransition,
  BOOKING_TRANSITIONS,
  RESERVATION_TRANSITIONS,
} from '../bookings/state-machines.js';
import { recordAuditLog } from '../audit/audit.service.js';

/**
 * Idempotent 24-hour reservation expiration sweep.
 * Only expires ACTIVE reservations past expiresAt that have no pending/verified payment.
 */
export async function expireOverdueReservations(actorId = 'SYSTEM_WORKER'): Promise<{ expiredCount: number }> {
  const now = new Date();
  const candidates = await prisma.inventoryReservation.findMany({
    where: {
      status: ReservationStatus.ACTIVE,
      expiresAt: { lt: now },
    },
    select: { id: true },
    take: 200,
  });

  let expiredCount = 0;

  for (const cand of candidates) {
    const didExpire = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
        SELECT id, status FROM inventory_reservations WHERE id = ${cand.id} FOR UPDATE
      `;
      if (!locked[0] || locked[0].status !== ReservationStatus.ACTIVE) {
        return false;
      }

      const res = await tx.inventoryReservation.findUniqueOrThrow({
        where: { id: cand.id },
        include: {
          bookingItem: {
            include: {
              booking: {
                include: {
                  paymentAllocations: { include: { payment: true } },
                },
              },
            },
          },
        },
      });

      // Never expire if a payment is submitted, under review, or verified
      const hasActivePayment = res.bookingItem.booking.paymentAllocations.some((pa) =>
        ['SUBMITTED', 'UNDER_REVIEW', 'VERIFIED'].includes(pa.payment.status)
      );
      if (hasActivePayment) {
        return false;
      }

      assertTransition('RESERVATION', RESERVATION_TRANSITIONS, res.status, ReservationStatus.EXPIRED);

      await tx.inventoryReservation.update({
        where: { id: res.id },
        data: { status: ReservationStatus.EXPIRED, releasedAt: now },
      });

      await tx.inventoryBalance.update({
        where: { id: res.inventoryBalanceId },
        data: {
          reservedQty: { decrement: res.quantity },
          version: { increment: 1 },
        },
      });

      await tx.inventoryMovement.create({
        data: {
          inventoryBalanceId: res.inventoryBalanceId,
          movementType: 'RESERVATION_EXPIRED_RELEASE',
          quantityDelta: -res.quantity,
          referenceType: 'Booking',
          referenceId: res.bookingItem.booking.id,
          reason: `24-hour reservation expired for ${res.bookingItem.booking.publicReference}`,
          recordedBy: actorId,
        },
      });

      const booking = res.bookingItem.booking;
      if (booking.bookingStatus === BookingStatus.AWAITING_ADVANCE) {
        assertTransition('BOOKING', BOOKING_TRANSITIONS, booking.bookingStatus, BookingStatus.EXPIRED);
        await tx.booking.update({
          where: { id: booking.id },
          data: { bookingStatus: BookingStatus.EXPIRED },
        });
        await tx.bookingStatusEvent.create({
          data: {
            bookingId: booking.id,
            machine: 'BOOKING',
            previousStatus: booking.bookingStatus,
            newStatus: BookingStatus.EXPIRED,
            actorId,
            reason: 'Unpaid 24-hour reservation expired.',
          },
        });
      }

      return true;
    });

    if (didExpire) expiredCount += 1;
  }

  return { expiredCount };
}

export async function adjustInventoryBalance(params: {
  inventoryBalanceId: string;
  adjustmentType: 'ADD_PHYSICAL' | 'MORTALITY' | 'DAMAGE' | 'QUALITY_REJECT' | 'SAFETY_BUFFER';
  quantity: number;
  reason: string;
  actorId: string;
  actorRole: string;
}) {
  if (!Number.isInteger(params.quantity) || params.quantity <= 0) {
    throw new AppError(400, 'INVALID_QUANTITY', 'Adjustment quantity must be positive.');
  }

  return prisma.$transaction(async (tx) => {
    const bal = await tx.inventoryBalance.findUnique({ where: { id: params.inventoryBalanceId } });
    if (!bal) {
      throw new AppError(404, 'INVENTORY_NOT_FOUND', 'Inventory balance not found.');
    }

    const data: Record<string, unknown> = { version: { increment: 1 } };
    if (params.adjustmentType === 'ADD_PHYSICAL') {
      data.physicalQty = { increment: params.quantity };
      data.qualityApprovedQty = { increment: params.quantity };
    } else if (params.adjustmentType === 'MORTALITY') {
      data.mortalityQty = { increment: params.quantity };
      data.qualityApprovedQty = { decrement: Math.min(bal.qualityApprovedQty, params.quantity) };
    } else if (params.adjustmentType === 'DAMAGE') {
      data.damagedQty = { increment: params.quantity };
      data.qualityApprovedQty = { decrement: Math.min(bal.qualityApprovedQty, params.quantity) };
    } else if (params.adjustmentType === 'QUALITY_REJECT') {
      data.rejectedQty = { increment: params.quantity };
      data.qualityApprovedQty = { decrement: Math.min(bal.qualityApprovedQty, params.quantity) };
    } else if (params.adjustmentType === 'SAFETY_BUFFER') {
      data.safetyBufferQty = params.quantity;
    }

    const updated = await tx.inventoryBalance.update({
      where: { id: bal.id },
      data,
    });

    await tx.inventoryAdjustment.create({
      data: {
        inventoryBalanceId: bal.id,
        adjustmentType: params.adjustmentType,
        quantity: params.quantity,
        reason: params.reason,
        approvedBy: params.actorId,
      },
    });

    await tx.inventoryMovement.create({
      data: {
        inventoryBalanceId: bal.id,
        movementType: params.adjustmentType,
        quantityDelta: params.adjustmentType === 'ADD_PHYSICAL' ? params.quantity : -params.quantity,
        reason: params.reason,
        recordedBy: params.actorId,
      },
    });

    await recordAuditLog(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'INVENTORY_ADJUSTED',
        entityType: 'InventoryBalance',
        entityId: bal.id,
        newValues: { adjustmentType: params.adjustmentType, quantity: params.quantity },
        reason: params.reason,
      },
      tx
    );

    return updated;
  });
}
