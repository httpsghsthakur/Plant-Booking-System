import {
  BookingStatus,
  DispatchOperationalStatus,
  PaymentStatus,
  SeasonStatus,
} from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError } from '../../lib/errors.js';
import { recordAuditLog } from '../audit/audit.service.js';
import { dispatchNotification } from '../notifications/notification.service.js';

export function isSeasonAcceptingBookings(
  season: { status: SeasonStatus; bookingOpensAt: Date; bookingClosesAt: Date; isArchived?: boolean },
  now = new Date()
): { allowed: boolean; reason?: string } {
  if (season.isArchived) {
    return { allowed: false, reason: 'Season is archived.' };
  }
  if (season.status !== SeasonStatus.OPEN) {
    return { allowed: false, reason: `Pre-booking is currently ${season.status.toLowerCase()} for this season.` };
  }
  if (now < season.bookingOpensAt) {
    return { allowed: false, reason: 'Pre-booking window has not opened yet.' };
  }
  if (now > season.bookingClosesAt) {
    return { allowed: false, reason: 'Pre-booking window has closed.' };
  }
  return { allowed: true };
}

export function isSeasonDispatchEnabled(season: {
  dispatchStatus: DispatchOperationalStatus;
  isArchived?: boolean;
}): { allowed: boolean; reason?: string } {
  if (season.isArchived) {
    return { allowed: false, reason: 'Season is archived.' };
  }
  if (season.dispatchStatus !== DispatchOperationalStatus.OPEN) {
    return {
      allowed: false,
      reason: `Dispatch operations are not open for this season (current: ${season.dispatchStatus}).`,
    };
  }
  return { allowed: true };
}

export async function createSeason(params: {
  code: string;
  name: string;
  nameHi: string;
  financialYear: string;
  bookingOpensAt: Date;
  bookingClosesAt: Date;
  finalPaymentOpensAt?: Date;
  finalPaymentDeadline?: Date;
  expectedDispatchStart: Date;
  expectedDispatchEnd: Date;
  autoOpenBooking?: boolean;
  autoCloseBooking?: boolean;
  publicAnnouncementEn?: string;
  publicAnnouncementHi?: string;
  policyVersionId?: string;
  actorId: string;
  actorRole: string;
}) {
  if (params.bookingClosesAt <= params.bookingOpensAt) {
    throw new AppError(400, 'INVALID_SEASON_DATES', 'Pre-booking closing date must be after opening date.');
  }
  if (params.expectedDispatchEnd < params.expectedDispatchStart) {
    throw new AppError(400, 'INVALID_DISPATCH_DATES', 'Dispatch end date must be on or after start date.');
  }

  const season = await prisma.season.create({
    data: {
      code: params.code.trim().toUpperCase(),
      name: params.name.trim(),
      nameHi: params.nameHi.trim(),
      financialYear: params.financialYear.trim(),
      status: SeasonStatus.DRAFT,
      dispatchStatus: DispatchOperationalStatus.NOT_STARTED,
      bookingOpensAt: params.bookingOpensAt,
      bookingClosesAt: params.bookingClosesAt,
      finalPaymentOpensAt: params.finalPaymentOpensAt,
      finalPaymentDeadline: params.finalPaymentDeadline,
      expectedDispatchStart: params.expectedDispatchStart,
      expectedDispatchEnd: params.expectedDispatchEnd,
      autoOpenBooking: params.autoOpenBooking ?? false,
      autoCloseBooking: params.autoCloseBooking ?? false,
      publicAnnouncementEn: params.publicAnnouncementEn,
      publicAnnouncementHi: params.publicAnnouncementHi,
      policyVersionId: params.policyVersionId,
    },
  });

  await recordAuditLog({
    actorId: params.actorId,
    actorRole: params.actorRole,
    action: 'SEASON_CREATED',
    entityType: 'Season',
    entityId: season.id,
    newValues: { code: season.code, financialYear: season.financialYear },
  });

  return season;
}

export async function transitionSeasonBookingWindow(params: {
  seasonId: string;
  action: 'OPEN' | 'PAUSE' | 'CLOSE' | 'REOPEN' | 'EXTEND' | 'ARCHIVE';
  newBookingClosesAt?: Date;
  reason?: string;
  actorId: string;
  actorRole: string;
}) {
  const season = await prisma.season.findUnique({ where: { id: params.seasonId } });
  if (!season) throw new AppError(404, 'SEASON_NOT_FOUND', 'Season not found.');

  let nextStatus = season.status;
  let nextClosesAt = season.bookingClosesAt;
  let isArchived = season.isArchived;

  if (params.action === 'OPEN' || params.action === 'REOPEN') {
    nextStatus = SeasonStatus.OPEN;
    if (params.newBookingClosesAt) nextClosesAt = params.newBookingClosesAt;
  } else if (params.action === 'PAUSE') {
    nextStatus = SeasonStatus.PAUSED;
  } else if (params.action === 'CLOSE') {
    nextStatus = SeasonStatus.CLOSED;
  } else if (params.action === 'EXTEND') {
    if (!params.newBookingClosesAt || params.newBookingClosesAt <= season.bookingClosesAt) {
      throw new AppError(400, 'INVALID_EXTENSION_DATE', 'Extended closing date must be after current closing date.');
    }
    nextClosesAt = params.newBookingClosesAt;
    if (season.status === SeasonStatus.CLOSED) {
      nextStatus = SeasonStatus.OPEN;
    }
  } else if (params.action === 'ARCHIVE') {
    nextStatus = SeasonStatus.ARCHIVED;
    isArchived = true;
  }

  const updated = await prisma.season.update({
    where: { id: season.id },
    data: { status: nextStatus, bookingClosesAt: nextClosesAt, isArchived },
  });

  await recordAuditLog({
    actorId: params.actorId,
    actorRole: params.actorRole,
    action: `SEASON_BOOKING_${params.action}`,
    entityType: 'Season',
    entityId: season.id,
    previousValues: { status: season.status, bookingClosesAt: season.bookingClosesAt },
    newValues: { status: updated.status, bookingClosesAt: updated.bookingClosesAt },
    reason: params.reason,
  });

  return updated;
}

export async function transitionSeasonDispatchStatus(params: {
  seasonId: string;
  dispatchStatus: DispatchOperationalStatus;
  reason?: string;
  actorId: string;
  actorRole: string;
}) {
  const season = await prisma.season.findUnique({ where: { id: params.seasonId } });
  if (!season) throw new AppError(404, 'SEASON_NOT_FOUND', 'Season not found.');

  const updated = await prisma.season.update({
    where: { id: season.id },
    data: { dispatchStatus: params.dispatchStatus },
  });

  await recordAuditLog({
    actorId: params.actorId,
    actorRole: params.actorRole,
    action: 'SEASON_DISPATCH_STATUS_CHANGED',
    entityType: 'Season',
    entityId: season.id,
    previousValues: { dispatchStatus: season.dispatchStatus },
    newValues: { dispatchStatus: updated.dispatchStatus },
    reason: params.reason,
  });

  return updated;
}

/**
 * Initiates final payment collection reminders individually or in bulk
 * for confirmed bookings in a season that still have an outstanding balance.
 */
export async function requestFinalPaymentForSeason(params: {
  seasonId: string;
  bookingId?: string;
  channels: Array<'IN_APP' | 'EMAIL' | 'WHATSAPP' | 'SMS'>;
  actorId: string;
  actorRole: string;
}) {
  const season = await prisma.season.findUnique({ where: { id: params.seasonId } });
  if (!season) throw new AppError(404, 'SEASON_NOT_FOUND', 'Season not found.');

  const bookings = await prisma.booking.findMany({
    where: {
      seasonId: season.id,
      ...(params.bookingId ? { id: params.bookingId } : {}),
      bookingStatus: BookingStatus.CONFIRMED,
      paymentStatus: { in: [PaymentStatus.ADVANCE_PAID, PaymentStatus.PARTIALLY_PAID, PaymentStatus.ADVANCE_PARTIALLY_PAID] },
      isArchived: false,
    },
    include: {
      customer: {
        include: {
          accountLinks: { include: { user: { select: { id: true, email: true, preferredLang: true } } } },
        },
      },
    },
  });

  let sentCount = 0;
  for (const b of bookings) {
    const linkedUser = b.customer.accountLinks[0]?.user;
    const recipientId = linkedUser?.id ?? b.customerId;
    const lang = linkedUser?.preferredLang === 'hi' ? 'hi' : 'en';

    for (const channel of params.channels) {
      await dispatchNotification({
        recipientId,
        recipientEmail: linkedUser?.email ?? b.customer.email ?? undefined,
        eventKey: 'FINAL_PAYMENT_VERIFIED', // Uses reminder dispatch workflow
        language: lang,
        channel,
        dedupeKey: `final-pay-req:${b.id}:${channel}:${new Date().toISOString().slice(0, 10)}`,
      });
    }
    sentCount += 1;
  }

  await recordAuditLog({
    actorId: params.actorId,
    actorRole: params.actorRole,
    action: 'FINAL_PAYMENT_REQUESTED',
    entityType: 'Season',
    entityId: season.id,
    newValues: { bookingsNotified: sentCount, channels: params.channels, singleBookingId: params.bookingId },
  });

  return { bookingsNotified: sentCount };
}

/**
 * Scheduled job: auto-opens UPCOMING seasons and auto-closes OPEN seasons
 * according to administrator-configured dates.
 */
export async function processScheduledSeasonTransitions(actorId = 'SYSTEM_SEASON_SCHEDULER') {
  const now = new Date();
  let openedCount = 0;
  let closedCount = 0;

  const toOpen = await prisma.season.findMany({
    where: {
      status: SeasonStatus.UPCOMING,
      autoOpenBooking: true,
      bookingOpensAt: { lte: now },
      bookingClosesAt: { gt: now },
      isArchived: false,
    },
  });

  for (const s of toOpen) {
    await prisma.season.update({
      where: { id: s.id },
      data: { status: SeasonStatus.OPEN },
    });
    await recordAuditLog({
      actorId,
      actorRole: 'SYSTEM',
      action: 'SEASON_AUTO_OPENED',
      entityType: 'Season',
      entityId: s.id,
    });
    openedCount += 1;
  }

  const toClose = await prisma.season.findMany({
    where: {
      status: SeasonStatus.OPEN,
      autoCloseBooking: true,
      bookingClosesAt: { lte: now },
      isArchived: false,
    },
  });

  for (const s of toClose) {
    await prisma.season.update({
      where: { id: s.id },
      data: { status: SeasonStatus.CLOSED },
    });
    await recordAuditLog({
      actorId,
      actorRole: 'SYSTEM',
      action: 'SEASON_AUTO_CLOSED',
      entityType: 'Season',
      entityId: s.id,
    });
    closedCount += 1;
  }

  return { openedCount, closedCount };
}
