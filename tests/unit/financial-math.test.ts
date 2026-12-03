import { describe, expect, it } from 'vitest';
import { PaymentStatus } from '@prisma/client';
import {
  calculateBookingTotals,
  calculateNetVerifiedPaise,
  calculateOutstandingPaise,
  calculateOverpaymentPaise,
  calculateRequiredAdvancePaise,
  derivePaymentStatus,
  formatInrFromPaise,
} from '../../server/src/modules/payments/financial-math.js';

describe('Financial Math (Integer Paise)', () => {
  it('computes the mandatory 100 plants @ ₹700 example accurately', () => {
    const totals = calculateBookingTotals([{ quantity: 100, unitPricePaise: 70000n }]);
    expect(totals.subtotalPaise).toBe(7000000n); // ₹70,000
    expect(totals.totalPaise).toBe(7000000n);
    expect(totals.requiredAdvancePaise).toBe(700000n); // ₹7,000
    expect(calculateOutstandingPaise(totals.totalPaise, totals.requiredAdvancePaise)).toBe(6300000n); // ₹63,000
  });

  it('rounds required advance up to the nearest paisa without floating point', () => {
    expect(calculateRequiredAdvancePaise(105n)).toBe(11n);
    expect(calculateRequiredAdvancePaise(1000n)).toBe(100n);
    expect(calculateRequiredAdvancePaise(0n)).toBe(0n);
  });

  it('derives payment statuses across advance, partial, full, and overpaid', () => {
    const total = 7000000n;
    const adv = 700000n;

    expect(derivePaymentStatus(total, adv, 0n)).toBe(PaymentStatus.UNPAID);
    expect(derivePaymentStatus(total, adv, 500000n)).toBe(PaymentStatus.ADVANCE_PARTIALLY_PAID);
    expect(derivePaymentStatus(total, adv, 700000n)).toBe(PaymentStatus.ADVANCE_PAID);
    expect(derivePaymentStatus(total, adv, 3000000n)).toBe(PaymentStatus.PARTIALLY_PAID);
    expect(derivePaymentStatus(total, adv, 7000000n)).toBe(PaymentStatus.FULLY_PAID);
    expect(derivePaymentStatus(total, adv, 7500000n)).toBe(PaymentStatus.OVERPAID);
  });

  it('recalculates net verified and outstanding after reversals and refunds', () => {
    const total = 7000000n;
    const net = calculateNetVerifiedPaise(7000000n, 0n, 1000000n);
    expect(net).toBe(6000000n);
    expect(calculateOutstandingPaise(total, net)).toBe(1000000n);
    expect(calculateOverpaymentPaise(total, net)).toBe(0n);
  });

  it('formats integer paise to INR cleanly', () => {
    expect(formatInrFromPaise(7000000n)).toBe('₹70,000');
    expect(formatInrFromPaise(700050n)).toBe('₹7,000.50');
  });
});
