import { BookingStatus, IndividualPaymentStatus, PaymentStatus, RefundStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';

export async function getAdminDashboardMetrics(seasonId?: string) {
  const bookingWhere = seasonId ? { seasonId, isArchived: false } : { isArchived: false };

  const [
    totalBookings,
    confirmedBookings,
    pendingBookings,
    fullyPaidBookings,
    totalCustomers,
    paymentsAwaitingVerification,
    pendingCancellations,
    duplicatePayments,
    bookingTotalsAgg,
    bookingItemsAgg,
    inventoryAgg,
    ledgerEntries,
    recentEvents,
  ] = await Promise.all([
    prisma.booking.count({ where: bookingWhere }),
    prisma.booking.count({ where: { ...bookingWhere, bookingStatus: BookingStatus.CONFIRMED } }),
    prisma.booking.count({
      where: {
        ...bookingWhere,
        bookingStatus: { in: [BookingStatus.AWAITING_ADVANCE, BookingStatus.ADVANCE_UNDER_REVIEW] },
      },
    }),
    prisma.booking.count({
      where: {
        ...bookingWhere,
        paymentStatus: { in: [PaymentStatus.FULLY_PAID, PaymentStatus.OVERPAID] },
      },
    }),
    prisma.customer.count({ where: { isArchived: false } }),
    prisma.payment.count({
      where: { status: { in: [IndividualPaymentStatus.SUBMITTED, IndividualPaymentStatus.UNDER_REVIEW] } },
    }),
    prisma.refundRequest.count({
      where: { status: { in: [RefundStatus.REQUESTED, RefundStatus.UNDER_REVIEW] } },
    }),
    prisma.payment.count({ where: { isDuplicateFlagged: true, status: { not: IndividualPaymentStatus.REJECTED } } }),
    prisma.booking.aggregate({
      where: { ...bookingWhere, bookingStatus: { notIn: [BookingStatus.CANCELLED, BookingStatus.EXPIRED] } },
      _sum: { totalPaise: true },
    }),
    prisma.bookingItem.aggregate({
      where: { booking: { ...bookingWhere, bookingStatus: { notIn: [BookingStatus.CANCELLED, BookingStatus.EXPIRED] } } },
      _sum: { quantity: true },
    }),
    prisma.inventoryBalance.aggregate({
      where: seasonId ? { seasonId } : undefined,
      _sum: {
        qualityApprovedQty: true,
        bookableFutureQty: true,
        safetyBufferQty: true,
        reservedQty: true,
        allocatedQty: true,
        dispatchedQty: true,
      },
    }),
    prisma.financialLedgerEntry.findMany({
      where: seasonId ? { booking: { seasonId } } : undefined,
      select: { entryType: true, amountPaise: true },
    }),
    prisma.bookingStatusEvent.findMany({
      take: 15,
      orderBy: { createdAt: 'desc' },
      include: { booking: { select: { publicReference: true } } },
    }),
  ]);

  let verifiedReceiptsPaise = 0n;
  let refundsCompletedPaise = 0n;
  let reversalsPaise = 0n;
  for (const e of ledgerEntries) {
    if (e.entryType === 'VERIFIED_RECEIPT') verifiedReceiptsPaise += e.amountPaise;
    if (e.entryType === 'REFUND_COMPLETED') refundsCompletedPaise += e.amountPaise;
    if (e.entryType === 'PAYMENT_REVERSAL') reversalsPaise += e.amountPaise;
  }

  const netVerifiedPaise = verifiedReceiptsPaise - refundsCompletedPaise - reversalsPaise;
  const totalBookingValuePaise = bookingTotalsAgg._sum.totalPaise ?? 0n;
  const outstandingBalancePaise =
    totalBookingValuePaise > netVerifiedPaise ? totalBookingValuePaise - netVerifiedPaise : 0n;

  const plantsAvailable = Math.max(
    0,
    (inventoryAgg._sum.qualityApprovedQty ?? 0) +
      (inventoryAgg._sum.bookableFutureQty ?? 0) -
      (inventoryAgg._sum.safetyBufferQty ?? 0) -
      (inventoryAgg._sum.reservedQty ?? 0) -
      (inventoryAgg._sum.allocatedQty ?? 0)
  );

  return {
    kpis: {
      totalBookings,
      confirmedBookings,
      pendingBookings,
      fullyPaidBookings,
      totalCustomers,
      plantsBooked: bookingItemsAgg._sum.quantity ?? 0,
      plantsAvailable,
      plantsDispatched: inventoryAgg._sum.dispatchedQty ?? 0,
      totalBookingValuePaise: totalBookingValuePaise.toString(),
      netVerifiedPaymentsPaise: netVerifiedPaise.toString(),
      outstandingBalancePaise: outstandingBalancePaise.toString(),
      refundsCompletedPaise: refundsCompletedPaise.toString(),
    },
    alerts: {
      paymentsAwaitingVerification,
      pendingCancellations,
      duplicateTransactionReferences: duplicatePayments,
    },
    recentActivity: recentEvents.map((ev) => ({
      id: ev.id,
      bookingReference: ev.booking.publicReference,
      machine: ev.machine,
      previousStatus: ev.previousStatus,
      newStatus: ev.newStatus,
      reason: ev.reason,
      createdAt: ev.createdAt,
    })),
  };
}

export async function getVarietyDemandAnalytics(seasonId?: string) {
  const items = await prisma.bookingItem.groupBy({
    by: ['varietyNameSnapshot'],
    where: {
      booking: {
        ...(seasonId ? { seasonId } : {}),
        bookingStatus: { notIn: [BookingStatus.CANCELLED, BookingStatus.EXPIRED] },
      },
    },
    _sum: { quantity: true, lineTotalPaise: true },
    _count: { id: true },
  });

  return items.map((row) => ({
    variety: row.varietyNameSnapshot,
    totalPlants: row._sum.quantity ?? 0,
    totalValuePaise: (row._sum.lineTotalPaise ?? 0n).toString(),
    lineCount: row._count.id,
  }));
}
