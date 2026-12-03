import { describe, expect, it } from 'vitest';
import {
  BookingStatus,
  FulfilmentStatus,
  IndividualPaymentStatus,
  RefundStatus,
  ReservationStatus,
} from '@prisma/client';
import {
  assertTransition,
  BOOKING_TRANSITIONS,
  FULFILMENT_TRANSITIONS,
  INDIVIDUAL_PAYMENT_TRANSITIONS,
  REFUND_TRANSITIONS,
  RESERVATION_TRANSITIONS,
} from '../../server/src/modules/bookings/state-machines.js';

describe('Domain State Machines', () => {
  it('allows valid booking transitions and blocks invalid ones', () => {
    expect(() =>
      assertTransition('BOOKING', BOOKING_TRANSITIONS, BookingStatus.AWAITING_ADVANCE, BookingStatus.CONFIRMED)
    ).not.toThrow();

    expect(() =>
      assertTransition('BOOKING', BOOKING_TRANSITIONS, BookingStatus.EXPIRED, BookingStatus.CONFIRMED)
    ).toThrow(/Invalid BOOKING transition/);
  });

  it('prevents un-verified or rejected payments from being reversed', () => {
    expect(() =>
      assertTransition(
        'INDIVIDUAL_PAYMENT',
        INDIVIDUAL_PAYMENT_TRANSITIONS,
        IndividualPaymentStatus.SUBMITTED,
        IndividualPaymentStatus.REVERSED
      )
    ).toThrow();
  });

  it('requires plants to be READY before DISPATCHED', () => {
    expect(() =>
      assertTransition('FULFILMENT', FULFILMENT_TRANSITIONS, FulfilmentStatus.NOT_STARTED, FulfilmentStatus.DISPATCHED)
    ).toThrow();

    expect(() =>
      assertTransition('FULFILMENT', FULFILMENT_TRANSITIONS, FulfilmentStatus.READY, FulfilmentStatus.DISPATCHED)
    ).not.toThrow();
  });

  it('prevents expired reservations from converting to allocated', () => {
    expect(() =>
      assertTransition('RESERVATION', RESERVATION_TRANSITIONS, ReservationStatus.EXPIRED, ReservationStatus.ALLOCATED)
    ).toThrow();
  });

  it('enforces refund approval before completion', () => {
    expect(() =>
      assertTransition('REFUND', REFUND_TRANSITIONS, RefundStatus.REQUESTED, RefundStatus.COMPLETED)
    ).toThrow();
  });
});
