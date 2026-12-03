import {
  BookingStatus,
  IndividualPaymentStatus,
  LedgerEntryType,
  PaymentMethod,
  ReservationStatus,
} from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/errors.js';
import { generatePublicRef, normalizeTransactionReference } from '../../lib/crypto.js';
import {
  calculateNetVerifiedPaise,
  derivePaymentStatus,
} from './financial-math.js';
import {
  assertTransition,
  BOOKING_TRANSITIONS,
  INDIVIDUAL_PAYMENT_TRANSITIONS,
  RESERVATION_TRANSITIONS,
} from '../bookings/state-machines.js';
import { recordAuditLog } from '../audit/audit.service.js';

export interface SubmitPaymentInput {
  bookingId: string;
  customerId: string;
  paymentMethod: PaymentMethod;
  claimedAmountPaise: bigint;
  transactionReference: string;
  paymentDate: Date;
  submittedBy: string;
}

export async function submitPaymentClaim(input: SubmitPaymentInput) {
  if (input.claimedAmountPaise <= 0n) {
    throw new AppError(400, 'INVALID_AMOUNT', 'Payment amount must be positive.');
  }

  const normalizedRef = normalizeTransactionReference(input.transactionReference);
  if (normalizedRef.length < 4) {
    throw new AppError(400, 'INVALID_REFERENCE', 'Valid transaction reference (UTR/RRN) is required.');
  }

  return prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUnique({
      where: { id: input.bookingId },
      include: { items: { include: { reservations: true } } },
    });

    if (!booking) {
      throw new AppError(404, 'BOOKING_NOT_FOUND', 'Booking not found.');
    }
    if (booking.customerId !== input.customerId) {
      throw new AppError(403, 'FORBIDDEN', 'You cannot submit payment for another customer booking.');
    }
    if (booking.bookingStatus === BookingStatus.CANCELLED || booking.bookingStatus === BookingStatus.EXPIRED) {
      throw new AppError(
        409,
        'BOOKING_INACTIVE',
        `Cannot submit payment for a ${booking.bookingStatus.toLowerCase()} booking.`
      );
    }

    const existingDuplicate = await tx.payment.findFirst({
      where: {
        normalizedTransactionReference: normalizedRef,
        status: { in: ['SUBMITTED', 'UNDER_REVIEW', 'VERIFIED'] },
      },
    });

    const payment = await tx.payment.create({
      data: {
        publicReference: generatePublicRef('KGN-PAY'),
        customerId: input.customerId,
        paymentMethod: input.paymentMethod,
        claimedAmountPaise: input.claimedAmountPaise,
        transactionReference: input.transactionReference.trim(),
        normalizedTransactionReference: normalizedRef,
        paymentDate: input.paymentDate,
        status: IndividualPaymentStatus.SUBMITTED,
        submittedBy: input.submittedBy,
        isDuplicateFlagged: Boolean(existingDuplicate),
      },
    });

    await tx.paymentAllocation.create({
      data: {
        paymentId: payment.id,
        bookingId: booking.id,
        allocatedPaise: input.claimedAmountPaise,
      },
    });

    // Move reservation to UNDER_REVIEW so 24h expiry does not prematurely release it
    // while admin verification is pending (unless already allocated)
    const reviewDeadline = new Date(Date.now() + 72 * 60 * 60 * 1000);
    for (const item of booking.items) {
      for (const res of item.reservations) {
        if (res.status === ReservationStatus.ACTIVE) {
          assertTransition('RESERVATION', RESERVATION_TRANSITIONS, res.status, ReservationStatus.UNDER_REVIEW);
          await tx.inventoryReservation.update({
            where: { id: res.id },
            data: {
              status: ReservationStatus.UNDER_REVIEW,
              reviewDeadline,
            },
          });
        }
      }
    }

    if (booking.bookingStatus === BookingStatus.AWAITING_ADVANCE) {
      assertTransition('BOOKING', BOOKING_TRANSITIONS, booking.bookingStatus, BookingStatus.ADVANCE_UNDER_REVIEW);
      await tx.booking.update({
        where: { id: booking.id },
        data: { bookingStatus: BookingStatus.ADVANCE_UNDER_REVIEW },
      });
      await tx.bookingStatusEvent.create({
        data: {
          bookingId: booking.id,
          machine: 'BOOKING',
          previousStatus: BookingStatus.AWAITING_ADVANCE,
          newStatus: BookingStatus.ADVANCE_UNDER_REVIEW,
          actorId: input.submittedBy,
          reason: `Payment proof submitted (${payment.publicReference}). Awaiting admin verification.`,
          relatedEntityId: payment.id,
        },
      });
    }

    return payment;
  });
}

export async function verifyPayment(params: {
  paymentId: string;
  verifiedAmountPaise: bigint;
  notes?: string;
  actorId: string;
  actorRole: string;
  requestId?: string;
}) {
  if (params.verifiedAmountPaise <= 0n) {
    throw new AppError(400, 'INVALID_AMOUNT', 'Verified amount must be positive.');
  }

  return prisma.$transaction(async (tx) => {
    // Lock payment row
    const locked = await tx.$queryRaw<Array<{ id: string; status: string }>>`
      SELECT id, status FROM payments WHERE id = ${params.paymentId} FOR UPDATE
    `;
    if (!locked[0]) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment record not found.');
    }

    const payment = await tx.payment.findUniqueOrThrow({
      where: { id: params.paymentId },
      include: {
        allocations: {
          include: {
            booking: {
              include: {
                items: { include: { reservations: true } },
                ledgerEntries: true,
              },
            },
          },
        },
      },
    });

    // Idempotent check
    if (payment.status === IndividualPaymentStatus.VERIFIED) {
      return { payment, idempotentReplay: true };
    }

    assertTransition(
      'INDIVIDUAL_PAYMENT',
      INDIVIDUAL_PAYMENT_TRANSITIONS,
      payment.status,
      IndividualPaymentStatus.VERIFIED
    );

    // Prevent duplicate verified UTR
    const duplicateVerified = await tx.payment.findFirst({
      where: {
        id: { not: payment.id },
        normalizedTransactionReference: payment.normalizedTransactionReference,
        status: IndividualPaymentStatus.VERIFIED,
      },
    });
    if (duplicateVerified) {
      throw new AppError(
        409,
        'DUPLICATE_VERIFIED_UTR',
        `Transaction reference ${payment.transactionReference} has already been verified on payment ${duplicateVerified.publicReference}.`
      );
    }

    const updatedPayment = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: IndividualPaymentStatus.VERIFIED,
        verifiedAmountPaise: params.verifiedAmountPaise,
        verifiedBy: params.actorId,
        verifiedAt: new Date(),
        verificationNotes: params.notes,
      },
    });

    await tx.paymentVerification.create({
      data: {
        paymentId: payment.id,
        decision: 'APPROVED',
        verifiedAmountPaise: params.verifiedAmountPaise,
        notes: params.notes,
        decidedBy: params.actorId,
      },
    });

    for (const alloc of payment.allocations) {
      const booking = alloc.booking;
      if (booking.bookingStatus === BookingStatus.EXPIRED || booking.bookingStatus === BookingStatus.CANCELLED) {
        throw new AppError(
          409,
          'BOOKING_EXPIRED_OR_CANCELLED',
          `Cannot verify payment for ${booking.bookingStatus} booking ${booking.publicReference}.`
        );
      }

      const amountForBooking =
        payment.allocations.length === 1 ? params.verifiedAmountPaise : alloc.allocatedPaise;

      await tx.paymentAllocation.update({
        where: { id: alloc.id },
        data: { allocatedPaise: amountForBooking },
      });

      await tx.financialLedgerEntry.create({
        data: {
          bookingId: booking.id,
          paymentId: payment.id,
          entryType: LedgerEntryType.VERIFIED_RECEIPT,
          amountPaise: amountForBooking,
          sourceReference: payment.transactionReference,
          recordedBy: params.actorId,
        },
      });

      // Recompute net verified payment for booking
      let receipts = amountForBooking;
      let refunds = 0n;
      let reversals = 0n;
      for (const entry of booking.ledgerEntries) {
        if (entry.entryType === 'VERIFIED_RECEIPT') receipts += entry.amountPaise;
        if (entry.entryType === 'REFUND_COMPLETED') refunds += entry.amountPaise;
        if (entry.entryType === 'PAYMENT_REVERSAL') reversals += entry.amountPaise;
      }

      const netVerified = calculateNetVerifiedPaise(receipts, refunds, reversals);
      const newPaymentStatus = derivePaymentStatus(
        booking.totalPaise,
        booking.requiredAdvancePaise,
        netVerified
      );

      let newBookingStatus = booking.bookingStatus;
      let confirmedAt = booking.confirmedAt;

      // 10% verified advance confirms the booking and converts reservation -> allocation
      if (
        netVerified >= booking.requiredAdvancePaise &&
        (booking.bookingStatus === BookingStatus.AWAITING_ADVANCE ||
          booking.bookingStatus === BookingStatus.ADVANCE_UNDER_REVIEW)
      ) {
        assertTransition('BOOKING', BOOKING_TRANSITIONS, booking.bookingStatus, BookingStatus.CONFIRMED);
        newBookingStatus = BookingStatus.CONFIRMED;
        confirmedAt = new Date();

        for (const item of booking.items) {
          for (const res of item.reservations) {
            if (res.status === ReservationStatus.ACTIVE || res.status === ReservationStatus.UNDER_REVIEW) {
              assertTransition('RESERVATION', RESERVATION_TRANSITIONS, res.status, ReservationStatus.ALLOCATED);
              await tx.inventoryReservation.update({
                where: { id: res.id },
                data: { status: ReservationStatus.ALLOCATED, allocatedAt: new Date() },
              });
              await tx.inventoryBalance.update({
                where: { id: res.inventoryBalanceId },
                data: {
                  reservedQty: { decrement: res.quantity },
                  allocatedQty: { increment: res.quantity },
                  version: { increment: 1 },
                },
              });
              await tx.inventoryAllocation.create({
                data: {
                  bookingItemId: item.id,
                  inventoryBalanceId: res.inventoryBalanceId,
                  quantity: res.quantity,
                },
              });
            }
          }
        }

        await tx.bookingStatusEvent.create({
          data: {
            bookingId: booking.id,
            machine: 'BOOKING',
            previousStatus: booking.bookingStatus,
            newStatus: BookingStatus.CONFIRMED,
            actorId: params.actorId,
            reason: `Advance verified (${payment.publicReference}). Booking confirmed; dispatch remains locked until 100% paid.`,
            relatedEntityId: payment.id,
          },
        });
      }

      await tx.booking.update({
        where: { id: booking.id },
        data: {
          bookingStatus: newBookingStatus,
          paymentStatus: newPaymentStatus,
          confirmedAt,
          version: { increment: 1 },
        },
      });
    }

    await recordAuditLog(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'PAYMENT_VERIFIED',
        entityType: 'Payment',
        entityId: payment.id,
        newValues: {
          verifiedAmountPaise: params.verifiedAmountPaise.toString(),
          transactionReference: payment.transactionReference,
        },
        reason: params.notes,
        requestId: params.requestId,
      },
      tx
    );

    return { payment: updatedPayment, idempotentReplay: false };
  });
}

export async function rejectPayment(params: {
  paymentId: string;
  reason: string;
  actorId: string;
  actorRole: string;
  requestId?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: params.paymentId },
      include: { allocations: { include: { booking: true } } },
    });
    if (!payment) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.');
    }

    assertTransition(
      'INDIVIDUAL_PAYMENT',
      INDIVIDUAL_PAYMENT_TRANSITIONS,
      payment.status,
      IndividualPaymentStatus.REJECTED
    );

    const updated = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: IndividualPaymentStatus.REJECTED,
        verifiedBy: params.actorId,
        verifiedAt: new Date(),
        verificationNotes: params.reason,
      },
    });

    await tx.paymentVerification.create({
      data: {
        paymentId: payment.id,
        decision: 'REJECTED',
        notes: params.reason,
        decidedBy: params.actorId,
      },
    });

    for (const alloc of payment.allocations) {
      if (alloc.booking.bookingStatus === BookingStatus.ADVANCE_UNDER_REVIEW) {
        await tx.booking.update({
          where: { id: alloc.booking.id },
          data: { bookingStatus: BookingStatus.AWAITING_ADVANCE },
        });
        await tx.bookingStatusEvent.create({
          data: {
            bookingId: alloc.booking.id,
            machine: 'BOOKING',
            previousStatus: BookingStatus.ADVANCE_UNDER_REVIEW,
            newStatus: BookingStatus.AWAITING_ADVANCE,
            actorId: params.actorId,
            reason: `Payment ${payment.publicReference} rejected: ${params.reason}`,
            relatedEntityId: payment.id,
          },
        });
      }
    }

    await recordAuditLog(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'PAYMENT_REJECTED',
        entityType: 'Payment',
        entityId: payment.id,
        reason: params.reason,
        requestId: params.requestId,
      },
      tx
    );

    return updated;
  });
}

export async function reverseVerifiedPayment(params: {
  paymentId: string;
  reason: string;
  actorId: string;
  actorRole: string;
  requestId?: string;
}) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: params.paymentId },
      include: {
        allocations: {
          include: {
            booking: { include: { ledgerEntries: true } },
          },
        },
      },
    });
    if (!payment) {
      throw new AppError(404, 'PAYMENT_NOT_FOUND', 'Payment not found.');
    }

    assertTransition(
      'INDIVIDUAL_PAYMENT',
      INDIVIDUAL_PAYMENT_TRANSITIONS,
      payment.status,
      IndividualPaymentStatus.REVERSED
    );

    const updated = await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: IndividualPaymentStatus.REVERSED,
        verificationNotes: params.reason,
      },
    });

    for (const alloc of payment.allocations) {
      const booking = alloc.booking;
      const receiptEntry = booking.ledgerEntries.find(
        (e) => e.paymentId === payment.id && e.entryType === LedgerEntryType.VERIFIED_RECEIPT
      );
      const reversalAmount = receiptEntry?.amountPaise ?? alloc.allocatedPaise;

      await tx.financialLedgerEntry.create({
        data: {
          bookingId: booking.id,
          paymentId: payment.id,
          entryType: LedgerEntryType.PAYMENT_REVERSAL,
          amountPaise: reversalAmount,
          sourceReference: payment.transactionReference,
          reversalOfEntryId: receiptEntry?.id,
          recordedBy: params.actorId,
        },
      });

      let receipts = 0n;
      let refunds = 0n;
      let reversals = reversalAmount;
      for (const entry of booking.ledgerEntries) {
        if (entry.entryType === 'VERIFIED_RECEIPT') receipts += entry.amountPaise;
        if (entry.entryType === 'REFUND_COMPLETED') refunds += entry.amountPaise;
        if (entry.entryType === 'PAYMENT_REVERSAL') reversals += entry.amountPaise;
      }

      const netVerified = calculateNetVerifiedPaise(receipts, refunds, reversals);
      const newPaymentStatus = derivePaymentStatus(
        booking.totalPaise,
        booking.requiredAdvancePaise,
        netVerified
      );

      await tx.booking.update({
        where: { id: booking.id },
        data: {
          paymentStatus: newPaymentStatus,
          version: { increment: 1 },
        },
      });
    }

    await recordAuditLog(
      {
        actorId: params.actorId,
        actorRole: params.actorRole,
        action: 'PAYMENT_REVERSED',
        entityType: 'Payment',
        entityId: payment.id,
        reason: params.reason,
        requestId: params.requestId,
      },
      tx
    );

    return updated;
  });
}
