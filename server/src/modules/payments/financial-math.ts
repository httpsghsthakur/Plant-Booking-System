import { PaymentStatus } from '@prisma/client';

export interface BookingLineInput {
  quantity: number;
  unitPricePaise: bigint;
}

export interface FinancialTotals {
  subtotalPaise: bigint;
  taxPaise: bigint;
  additionalChargesPaise: bigint;
  adjustmentPaise: bigint;
  totalPaise: bigint;
  requiredAdvancePaise: bigint;
}

export function calculateBookingTotals(
  items: BookingLineInput[],
  taxPaise = 0n,
  additionalChargesPaise = 0n,
  adjustmentPaise = 0n
): FinancialTotals {
  if (items.length === 0) {
    throw new Error('Booking must contain at least one item.');
  }

  let subtotalPaise = 0n;
  for (const item of items) {
    if (!Number.isInteger(item.quantity) || item.quantity <= 0) {
      throw new Error('Quantity must be a positive integer.');
    }
    if (item.unitPricePaise < 0n) {
      throw new Error('Unit price cannot be negative.');
    }
    subtotalPaise += BigInt(item.quantity) * item.unitPricePaise;
  }

  const rawTotal = subtotalPaise + taxPaise + additionalChargesPaise - adjustmentPaise;
  const totalPaise = rawTotal > 0n ? rawTotal : 0n;
  const requiredAdvancePaise = calculateRequiredAdvancePaise(totalPaise);

  return {
    subtotalPaise,
    taxPaise,
    additionalChargesPaise,
    adjustmentPaise,
    totalPaise,
    requiredAdvancePaise,
  };
}

/**
 * Required advance is 10% of booking total at confirmation.
 * Uses integer ceiling division: (totalPaise * 10n + 99n) / 100n
 */
export function calculateRequiredAdvancePaise(totalPaise: bigint): bigint {
  if (totalPaise <= 0n) return 0n;
  return (totalPaise * 10n + 99n) / 100n;
}

export function calculateNetVerifiedPaise(
  verifiedReceiptsPaise: bigint,
  completedRefundsPaise: bigint,
  paymentReversalsPaise: bigint
): bigint {
  return verifiedReceiptsPaise - completedRefundsPaise - paymentReversalsPaise;
}

export function calculateOutstandingPaise(totalPaise: bigint, netVerifiedPaise: bigint): bigint {
  const diff = totalPaise - netVerifiedPaise;
  return diff > 0n ? diff : 0n;
}

export function calculateOverpaymentPaise(totalPaise: bigint, netVerifiedPaise: bigint): bigint {
  const diff = netVerifiedPaise - totalPaise;
  return diff > 0n ? diff : 0n;
}

export function derivePaymentStatus(
  totalPaise: bigint,
  requiredAdvancePaise: bigint,
  netVerifiedPaise: bigint
): PaymentStatus {
  if (netVerifiedPaise <= 0n) {
    return PaymentStatus.UNPAID;
  }
  if (netVerifiedPaise > totalPaise) {
    return PaymentStatus.OVERPAID;
  }
  if (netVerifiedPaise === totalPaise) {
    return PaymentStatus.FULLY_PAID;
  }
  if (netVerifiedPaise < requiredAdvancePaise) {
    return PaymentStatus.ADVANCE_PARTIALLY_PAID;
  }
  if (netVerifiedPaise === requiredAdvancePaise) {
    return PaymentStatus.ADVANCE_PAID;
  }
  return PaymentStatus.PARTIALLY_PAID;
}

export function formatInrFromPaise(paise: bigint): string {
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const rupees = abs / 100n;
  const remPaise = abs % 100n;
  const rupeesFormatted = rupees.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const suffix = remPaise === 0n ? '' : `.${remPaise.toString().padStart(2, '0')}`;
  return `${negative ? '-' : ''}₹${rupeesFormatted}${suffix}`;
}
