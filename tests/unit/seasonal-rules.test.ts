import { describe, expect, it } from 'vitest';
import { DispatchOperationalStatus, SeasonStatus } from '@prisma/client';
import {
  isSeasonAcceptingBookings,
  isSeasonDispatchEnabled,
} from '../../server/src/modules/seasons/season.service.js';

describe('Seasonal Pre-Booking & Dispatch Rules', () => {
  const opens = new Date('2026-09-15T00:00:00Z');
  const closes = new Date('2026-11-30T23:59:59Z');

  it('allows public pre-booking only when season is OPEN and within configured dates', () => {
    expect(
      isSeasonAcceptingBookings(
        { status: SeasonStatus.OPEN, bookingOpensAt: opens, bookingClosesAt: closes },
        new Date('2026-10-10T12:00:00Z')
      ).allowed
    ).toBe(true);

    expect(
      isSeasonAcceptingBookings(
        { status: SeasonStatus.PAUSED, bookingOpensAt: opens, bookingClosesAt: closes },
        new Date('2026-10-10T12:00:00Z')
      ).allowed
    ).toBe(false);

    expect(
      isSeasonAcceptingBookings(
        { status: SeasonStatus.CLOSED, bookingOpensAt: opens, bookingClosesAt: closes },
        new Date('2026-10-10T12:00:00Z')
      ).allowed
    ).toBe(false);

    expect(
      isSeasonAcceptingBookings(
        { status: SeasonStatus.OPEN, bookingOpensAt: opens, bookingClosesAt: closes },
        new Date('2026-12-05T00:00:00Z')
      ).allowed
    ).toBe(false);
  });

  it('blocks dispatch whenever seasonal dispatch operations are not OPEN', () => {
    expect(isSeasonDispatchEnabled({ dispatchStatus: DispatchOperationalStatus.NOT_STARTED }).allowed).toBe(false);
    expect(isSeasonDispatchEnabled({ dispatchStatus: DispatchOperationalStatus.PREPARATION }).allowed).toBe(false);
    expect(isSeasonDispatchEnabled({ dispatchStatus: DispatchOperationalStatus.PAUSED }).allowed).toBe(false);
    expect(isSeasonDispatchEnabled({ dispatchStatus: DispatchOperationalStatus.OPEN }).allowed).toBe(true);
  });
});
