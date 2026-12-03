import {
  BookingStatus,
  LedgerEntryType,
  RefundStatus,
  ReservationStatus,
} from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/errors.js';
import { generatePublicRef } from '../../lib/crypto.js';
import {
  calculateNetVerifiedPaise,
  derivePaymentStatus,
} from '../payments/financial-math.js';
import {
  assertTransition,
  BOOKING_TRANSITIONS,
  REFUND_TRANSITIONS,
  RESERVATION_TRANSITIONS,
} from '../bookings/state-machines.js';
import { recordAuditLog } from '../audit/audit.service.js';

export async function submitCancellationRequest(params: {
  bookingId: string;
  customerId: string;
  reason: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUnique({
      where: { id: params.bookingId },
      include: { ledgerEntries: true },
    });
    if (!booking) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }
    if (booking.customerId !== params.customerId) {
      throw new AppError(403, 'FORBIDDEN', 'You can only request cancellation for your own booking.');
    }

    assertTransition(
      'BOOKING',
      BOOKING_TRANSITIONS,
      booking.bookingStatus,
      BookingStatus.CANCELLATION_REQUESTED
    );

    let receipts = 0n;
    let refunds = 0n;
    let reversals = 0n;
    for (const e of booking.ledgerEntries) {
      if (e.entryType === 'VERIFIED_RECEIPT') receipts += e.amountPaise;
      if (e.entryType === 'REFUND_COMPLETED') refunds += e.amountPaise;
      if (e.entryType === 'PAYMENT_REVERSAL') reversals += e.amountPaise;
    }
    const refundableBalance = calculateNetVerifiedPaise(receipts, refunds, reversals);

    await tx.booking.update({
      where: { id: booking.id },
      data: { bookingStatus: BookingStatus.CANCELLATION_REQUESTED },
    });

    await tx.bookingStatusEvent.create({
      data: {
        bookingId: booking.id,
        machine: 'BOOKING',
        previousStatus: booking.bookingStatus,
        newStatus: BookingStatus.CANCELLATION_REQUESTED,
        actorId: params.actorId,
        reason: params.reason,
      },
    });

    const refundReq = await tx.refundRequest.create({
      data: {
        publicReference: generatePublicRef('KGN-REF'),
        bookingId: booking.id,
        requestedBy: params.actorId,
        reason: params.reason,
        status: RefundStatus.REQUESTED,
        requestedAmountPaise: refundableBalance > 0n ? refundableBalance : 0n,
      },
    });

    return refundReq;
  });
}

export async function decideCancellationAndRefund(params: {
  refundRequestId: string;
  decision: 'APPROVE' | 'REJECT';
  approvedAmountPaise?: bigint;
  decisionReason: string;
  actorId: string;
  actorRole: string;
}) {
  return prisma.$transaction(async (tx) => {
    const req = await tx.refundRequest.findUnique({
      where: { id: params.refundRequestId },
      include: {
        booking: {
          include: {
            items: { include: { reservations: true, allocations: true } },
            ledgerEntries: true,
          },
        },
      },
    });
    if (!req) {
      throw new AppError(404, 'REFUND_REQUEST_NOT_FOUND', 'Refund request not found.');
    }

    if (params.decision === 'REJECT') {
      assertTransition('REFUND', REFUND_TRANSITIONS, req.status, RefundStatus.REJECTED);
      const updated = await tx.refundRequest.update({
        where: { id: req.id },
        data: {
          status: RefundStatus.REJECTED,
          decisionReason: params.decisionReason,
          decidedBy: params.actorId,
          decidedAt: new Date(),
        },
      });
      await tx.booking.update({
        where: { id: req.bookingId },
        data: { bookingStatus: BookingStatus.CONFIRMED },
      });
      return updated;
    }

    // APPROVE
    assertTransition('REFUND', REFUND_TRANSITIONS, req.status, RefundStatus.APPROVED);

    let receipts = 0n;
    let refunds = 0n;
    let reversals = 0n;
    for (const e of req.booking.ledgerEntries) {
      if (e.entryType === 'VERIFIED_RECEIPT') receipts += e.amountPaise;
      if (e.entryType === 'REFUND_COMPLETED') refunds += e.amountPaise;
      if (e.entryType === 'PAYMENT_REVERSAL') reversals += e.amountPaise;
    }
    const maxRefundable = calculateNetVerifiedPaise(receipts, refunds, reversals);
    const approvedAmount = params.approvedAmountPaise ?? maxRefundable;

    if (approvedAmount < 0n || approvedAmount > maxRefundable) {
      throw new AppError(
        400,
        'REFUND_EXCEEDS_VERIFIED_BALANCE',
        `Approved refund (${approvedAmount}) cannot exceed refundable verified balance (${maxRefundable}).`
      );
    }

    // Release inventory reservations and allocations
    for (const item of req.booking.items) {
      for (const res of item.reservations) {
        if (res.status === ReservationStatus.ACTIVE || res.status === ReservationStatus.UNDER_REVIEW) {
          assertTransition('RESERVATION', RESERVATION_TRANSITIONS, res.status, ReservationStatus.RELEASED);
          await tx.inventoryReservation.update({
            where: { id: res.id },
            data: { status: ReservationStatus.RELEASED, releasedAt: new Date() },
          });
          await tx.inventoryBalance.update({
            where: { id: res.inventoryBalanceId },
            data: { reservedQty: { decrement: res.quantity } },
          });
        }
      }
      for (const alloc of item.allocations) {
        const unreleased = alloc.quantity - alloc.dispatchedQty;
        if (unreleased > 0) {
          await tx.inventoryBalance.update({
            where: { id: alloc.inventoryBalanceId },
            data: { allocatedQty: { decrement: unreleased } },
          });
        }
      }
    }

    await tx.booking.update({
      where: { id: req.bookingId },
      data: {
        bookingStatus: BookingStatus.CANCELLED,
        cancelledAt: new Date(),
      },
    });

    const updated = await tx.refundRequest.update({
      where: { id: req.id },
      data: {
        status: RefundStatus.APPROVED,
        approvedAmountPaise: approvedAmount,
        decisionReason: params.decisionReason,
        decidedBy: params.actorId,
        decidedAt: new Date(),
      },
    });

    await recordAuditLog(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'CANCELLATION_APPROVED',
        entityType: 'RefundRequest',
        entityId: req.id,
        newValues: { approvedAmountPaise: approvedAmount.toString() },
        reason: params.decisionReason,
      },
      tx
    );

    return updated;
  });
}

export async function completeManualRefund(params: {
  refundRequestId: string;
  amountPaise: bigint;
  transactionReference: string;
  paidAt: Date;
  actorId: string;
  actorRole: string;
}) {
  return prisma.$transaction(async (tx) => {
    const req = await tx.refundRequest.findUnique({
      where: { id: params.refundRequestId },
      include: { booking: { include: { ledgerEntries: true } } },
    });
    if (!req) {
      throw new AppError(404, 'REFUND_REQUEST_NOT_FOUND', 'Refund request not found.');
    }
    if (req.status !== RefundStatus.APPROVED && req.status !== RefundStatus.PROCESSING) {
      throw new AppError(409, 'REFUND_NOT_APPROVED', 'Refund must be approved before recording completion.');
    }

    const txRecord = await tx.refundTransaction.create({
      data: {
        refundRequestId: req.id,
        amountPaise: params.amountPaise,
        transactionReference: params.transactionReference,
        paidAt: params.paidAt,
        verifiedBy: params.actorId,
        verifiedAt: new Date(),
      },
    });

    await tx.financialLedgerEntry.create({
      data: {
        bookingId: req.bookingId,
        refundId: req.id,
        entryType: LedgerEntryType.REFUND_COMPLETED,
        amountPaise: params.amountPaise,
        sourceReference: params.transactionReference,
        recordedBy: params.actorId,
      },
    });

    await tx.refundRequest.update({
      where: { id: req.id },
      data: { status: RefundStatus.COMPLETED },
    });

    let receipts = 0n;
    let refunds = params.amountPaise;
    let reversals = 0n;
    for (const e of req.booking.ledgerEntries) {
      if (e.entryType === 'VERIFIED_RECEIPT') receipts += e.amountPaise;
      if (e.entryType === 'REFUND_COMPLETED') refunds += e.amountPaise;
      if (e.entryType === 'PAYMENT_REVERSAL') reversals += e.amountPaise;
    }
    const netVerified = calculateNetVerifiedPaise(receipts, refunds, reversals);
    const newPayStatus = derivePaymentStatus(
      req.booking.totalPaise,
      req.booking.requiredAdvancePaise,
      netVerified
    );

    await tx.booking.update({
      where: { id: req.bookingId },
      data: { paymentStatus: newPayStatus },
    });

    await recordAuditLog(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'REFUND_COMPLETED',
        entityType: 'RefundRequest',
        entityId: req.id,
        newValues: {
          amountPaise: params.amountPaise.toString(),
          transactionReference: params.transactionReference,
        },
      },
      tx
    );

    return txRecord;
  });
}
