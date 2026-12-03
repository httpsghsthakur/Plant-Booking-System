import {
  BookingStatus,
  FulfilmentStatus,
  IndividualPaymentStatus,
  PaymentStatus,
  RefundStatus,
  ReservationStatus,
} from '@prisma/client';
import { AppError } from '../../lib/errors.js';

export const BOOKING_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  DRAFT: [BookingStatus.AWAITING_ADVANCE, BookingStatus.WAITLISTED, BookingStatus.CANCELLED],
  AWAITING_ADVANCE: [
    BookingStatus.ADVANCE_UNDER_REVIEW,
    BookingStatus.CONFIRMED,
    BookingStatus.EXPIRED,
    BookingStatus.CANCELLATION_REQUESTED,
    BookingStatus.CANCELLED,
  ],
  ADVANCE_UNDER_REVIEW: [
    BookingStatus.AWAITING_ADVANCE,
    BookingStatus.CONFIRMED,
    BookingStatus.EXPIRED,
    BookingStatus.CANCELLATION_REQUESTED,
    BookingStatus.CANCELLED,
  ],
  CONFIRMED: [
    BookingStatus.CANCELLATION_REQUESTED,
    BookingStatus.CANCELLED,
    BookingStatus.COMPLETED,
  ],
  EXPIRED: [BookingStatus.AWAITING_ADVANCE],
  WAITLISTED: [BookingStatus.AWAITING_ADVANCE, BookingStatus.CANCELLED],
  CANCELLATION_REQUESTED: [BookingStatus.CONFIRMED, BookingStatus.AWAITING_ADVANCE, BookingStatus.CANCELLED],
  CANCELLED: [],
  COMPLETED: [],
};

export const INDIVIDUAL_PAYMENT_TRANSITIONS: Record<IndividualPaymentStatus, IndividualPaymentStatus[]> = {
  SUBMITTED: [IndividualPaymentStatus.UNDER_REVIEW, IndividualPaymentStatus.VERIFIED, IndividualPaymentStatus.REJECTED],
  UNDER_REVIEW: [IndividualPaymentStatus.VERIFIED, IndividualPaymentStatus.REJECTED],
  VERIFIED: [IndividualPaymentStatus.REVERSED],
  REJECTED: [],
  REVERSED: [],
};

export const FULFILMENT_TRANSITIONS: Record<FulfilmentStatus, FulfilmentStatus[]> = {
  NOT_STARTED: [FulfilmentStatus.PREPARING, FulfilmentStatus.READY],
  PREPARING: [FulfilmentStatus.READY],
  READY: [FulfilmentStatus.PARTIALLY_DISPATCHED, FulfilmentStatus.DISPATCHED, FulfilmentStatus.COLLECTED],
  PARTIALLY_DISPATCHED: [FulfilmentStatus.DISPATCHED, FulfilmentStatus.DELIVERED],
  DISPATCHED: [FulfilmentStatus.DELIVERED, FulfilmentStatus.COMPLETED],
  DELIVERED: [FulfilmentStatus.COMPLETED],
  COLLECTED: [FulfilmentStatus.COMPLETED],
  COMPLETED: [],
};

export const RESERVATION_TRANSITIONS: Record<ReservationStatus, ReservationStatus[]> = {
  ACTIVE: [ReservationStatus.UNDER_REVIEW, ReservationStatus.ALLOCATED, ReservationStatus.EXPIRED, ReservationStatus.RELEASED],
  UNDER_REVIEW: [ReservationStatus.ACTIVE, ReservationStatus.ALLOCATED, ReservationStatus.EXPIRED, ReservationStatus.RELEASED],
  ALLOCATED: [ReservationStatus.RELEASED],
  EXPIRED: [],
  RELEASED: [],
};

export const REFUND_TRANSITIONS: Record<RefundStatus, RefundStatus[]> = {
  REQUESTED: [RefundStatus.UNDER_REVIEW, RefundStatus.APPROVED, RefundStatus.REJECTED],
  UNDER_REVIEW: [RefundStatus.APPROVED, RefundStatus.REJECTED],
  APPROVED: [RefundStatus.PROCESSING, RefundStatus.COMPLETED, RefundStatus.FAILED],
  REJECTED: [],
  PROCESSING: [RefundStatus.COMPLETED, RefundStatus.FAILED],
  COMPLETED: [],
  FAILED: [RefundStatus.PROCESSING, RefundStatus.COMPLETED],
};

export const PAYMENT_STATUS_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  UNPAID: [
    PaymentStatus.ADVANCE_PARTIALLY_PAID,
    PaymentStatus.ADVANCE_PAID,
    PaymentStatus.PARTIALLY_PAID,
    PaymentStatus.FULLY_PAID,
    PaymentStatus.OVERPAID,
  ],
  ADVANCE_PARTIALLY_PAID: [
    PaymentStatus.UNPAID,
    PaymentStatus.ADVANCE_PAID,
    PaymentStatus.PARTIALLY_PAID,
    PaymentStatus.FULLY_PAID,
    PaymentStatus.OVERPAID,
  ],
  ADVANCE_PAID: [
    PaymentStatus.UNPAID,
    PaymentStatus.ADVANCE_PARTIALLY_PAID,
    PaymentStatus.PARTIALLY_PAID,
    PaymentStatus.FULLY_PAID,
    PaymentStatus.OVERPAID,
  ],
  PARTIALLY_PAID: [
    PaymentStatus.UNPAID,
    PaymentStatus.ADVANCE_PARTIALLY_PAID,
    PaymentStatus.ADVANCE_PAID,
    PaymentStatus.FULLY_PAID,
    PaymentStatus.OVERPAID,
  ],
  FULLY_PAID: [
    PaymentStatus.UNPAID,
    PaymentStatus.ADVANCE_PARTIALLY_PAID,
    PaymentStatus.ADVANCE_PAID,
    PaymentStatus.PARTIALLY_PAID,
    PaymentStatus.OVERPAID,
  ],
  OVERPAID: [
    PaymentStatus.UNPAID,
    PaymentStatus.ADVANCE_PARTIALLY_PAID,
    PaymentStatus.ADVANCE_PAID,
    PaymentStatus.PARTIALLY_PAID,
    PaymentStatus.FULLY_PAID,
  ],
};

export function assertTransition<T extends string>(
  machine: string,
  transitions: Record<T, T[]>,
  from: T,
  to: T
): void {
  if (from === to) return;
  const allowed = transitions[from] ?? [];
  if (!allowed.includes(to)) {
    throw new AppError(
      409,
      'INVALID_STATE_TRANSITION',
      `Invalid ${machine} transition from ${from} to ${to}.`
    );
  }
}
