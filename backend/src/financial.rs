use crate::error::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PaymentStatus {
    Unpaid,
    AdvancePartiallyPaid,
    AdvancePaid,
    PartiallyPaid,
    FullyPaid,
    Overpaid,
}

impl PaymentStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Unpaid => "UNPAID",
            Self::AdvancePartiallyPaid => "ADVANCE_PARTIALLY_PAID",
            Self::AdvancePaid => "ADVANCE_PAID",
            Self::PartiallyPaid => "PARTIALLY_PAID",
            Self::FullyPaid => "FULLY_PAID",
            Self::Overpaid => "OVERPAID",
        }
    }
}

#[derive(Debug, Clone)]
pub struct BookingLineInput {
    pub quantity: i32,
    pub unit_price_paise: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FinancialTotals {
    pub subtotal_paise: i64,
    pub tax_paise: i64,
    pub additional_charges_paise: i64,
    pub adjustment_paise: i64,
    pub total_paise: i64,
    pub required_advance_paise: i64,
}

pub fn calculate_booking_totals(
    items: &[BookingLineInput],
    tax_paise: i64,
    additional_charges_paise: i64,
    adjustment_paise: i64,
) -> Result<FinancialTotals, AppError> {
    if items.is_empty() {
        return Err(AppError::bad_request("EMPTY_BOOKING", "Booking must contain at least one item."));
    }

    let mut subtotal_paise: i64 = 0;
    for item in items {
        if item.quantity <= 0 {
            return Err(AppError::bad_request("INVALID_QUANTITY", "Quantity must be positive."));
        }
        if item.unit_price_paise < 0 {
            return Err(AppError::bad_request("INVALID_PRICE", "Unit price cannot be negative."));
        }
        let line = item
            .unit_price_paise
            .checked_mul(i64::from(item.quantity))
            .ok_or_else(|| AppError::bad_request("AMOUNT_OVERFLOW", "Line total overflows integer bounds."))?;
        subtotal_paise = subtotal_paise
            .checked_add(line)
            .ok_or_else(|| AppError::bad_request("AMOUNT_OVERFLOW", "Subtotal overflows integer bounds."))?;
    }

    let total_paise = subtotal_paise
        .checked_add(tax_paise)
        .and_then(|v| v.checked_add(additional_charges_paise))
        .and_then(|v| v.checked_sub(adjustment_paise))
        .ok_or_else(|| AppError::bad_request("AMOUNT_OVERFLOW", "Total overflows integer bounds."))?
        .max(0);

    let required_advance_paise = calculate_required_advance_paise(total_paise)?;

    Ok(FinancialTotals {
        subtotal_paise,
        tax_paise,
        additional_charges_paise,
        adjustment_paise,
        total_paise,
        required_advance_paise,
    })
}

/// 10% of total_paise using checked integer ceiling division: (total * 10 + 99) / 100
pub fn calculate_required_advance_paise(total_paise: i64) -> Result<i64, AppError> {
    if total_paise <= 0 {
        return Ok(0);
    }
    total_paise
        .checked_mul(10)
        .and_then(|v| v.checked_add(99))
        .map(|v| v / 100)
        .ok_or_else(|| AppError::bad_request("AMOUNT_OVERFLOW", "Advance calculation overflow."))
}

pub fn calculate_net_verified_paise(
    verified_receipts_paise: i64,
    completed_refunds_paise: i64,
    payment_reversals_paise: i64,
) -> i64 {
    verified_receipts_paise
        .saturating_sub(completed_refunds_paise)
        .saturating_sub(payment_reversals_paise)
}

pub fn calculate_outstanding_paise(total_paise: i64, net_verified_paise: i64) -> i64 {
    total_paise.saturating_sub(net_verified_paise).max(0)
}

pub fn calculate_overpayment_paise(total_paise: i64, net_verified_paise: i64) -> i64 {
    net_verified_paise.saturating_sub(total_paise).max(0)
}

pub fn derive_payment_status(
    total_paise: i64,
    required_advance_paise: i64,
    net_verified_paise: i64,
) -> PaymentStatus {
    if net_verified_paise <= 0 {
        PaymentStatus::Unpaid
    } else if net_verified_paise > total_paise {
        PaymentStatus::Overpaid
    } else if net_verified_paise == total_paise {
        PaymentStatus::FullyPaid
    } else if net_verified_paise < required_advance_paise {
        PaymentStatus::AdvancePartiallyPaid
    } else if net_verified_paise == required_advance_paise {
        PaymentStatus::AdvancePaid
    } else {
        PaymentStatus::PartiallyPaid
    }
}

pub fn is_delivery_quote_pending(
    delivery_preference: &str,
    delivery_charge_status: &str,
    delivery_charge_paise: Option<i64>,
) -> bool {
    delivery_preference == "TRANSPORTER_DELIVERY"
        && (delivery_charge_status != "QUOTED" || delivery_charge_paise.is_none())
}

pub fn can_issue_permanent_invoice(
    total_paise: i64,
    net_verified_paise: i64,
    delivery_preference: &str,
    delivery_charge_status: &str,
    delivery_charge_paise: Option<i64>,
) -> bool {
    total_paise > 0
        && net_verified_paise >= total_paise
        && !is_delivery_quote_pending(delivery_preference, delivery_charge_status, delivery_charge_paise)
}

pub fn validate_verification_mismatch(
    claimed_paise: i64,
    verified_paise: i64,
    confirm_mismatch: bool,
    mismatch_reason: Option<&str>,
) -> Result<(), AppError> {
    if verified_paise == claimed_paise {
        return Ok(());
    }
    if !confirm_mismatch {
        return Err(AppError::bad_request(
            "MISMATCH_CONFIRMATION_REQUIRED",
            "Bank-confirmed amount differs from customer-claimed amount. Explicit mismatch confirmation is required.",
        ));
    }
    let trimmed = mismatch_reason.map(str::trim).unwrap_or("");
    if trimmed.len() < 5 {
        return Err(AppError::bad_request(
            "MISMATCH_REASON_REQUIRED",
            "A detailed reason (at least 5 characters) is required when bank-confirmed amount differs from claimed amount.",
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_mandatory_700_x_100_example() {
        let totals = calculate_booking_totals(
            &[BookingLineInput {
                quantity: 100,
                unit_price_paise: 70_000,
            }],
            0,
            0,
            0,
        )
        .unwrap();

        assert_eq!(totals.total_paise, 7_000_000); // ₹70,000
        assert_eq!(totals.required_advance_paise, 700_000); // ₹7,000
        assert_eq!(calculate_outstanding_paise(totals.total_paise, 700_000), 6_300_000); // ₹63,000
        assert_eq!(
            derive_payment_status(totals.total_paise, totals.required_advance_paise, 700_000),
            PaymentStatus::AdvancePaid
        );
        assert_eq!(
            derive_payment_status(totals.total_paise, totals.required_advance_paise, 7_000_000),
            PaymentStatus::FullyPaid
        );
    }

    #[test]
    fn test_overflow_rejected_safely() {
        let res = calculate_booking_totals(
            &[BookingLineInput {
                quantity: 10,
                unit_price_paise: i64::MAX,
            }],
            0,
            0,
            0,
        );
        assert!(res.is_err());
    }

    #[test]
    fn test_1400_claimed_vs_14000_mismatch_and_pending_delivery_quote() {
        let plant_subtotal = 1_400_000_i64; // ₹14,000
        let req_adv = calculate_required_advance_paise(plant_subtotal).unwrap();
        assert_eq!(req_adv, 140_000); // ₹1,400

        // 1. Mismatch guard: ₹14,000 entered against ₹1,400 claimed proof must fail without confirmation + reason
        assert!(validate_verification_mismatch(140_000, 1_400_000, false, None).is_err());
        assert!(validate_verification_mismatch(140_000, 1_400_000, true, Some("ok")).is_err());
        assert!(validate_verification_mismatch(140_000, 1_400_000, true, Some("Bank credited ₹14,000 in full")).is_ok());

        // 2. Exact ₹1,400 match passes without mismatch confirmation; ₹12,600 plant balance remains
        assert!(validate_verification_mismatch(140_000, 140_000, false, None).is_ok());
        let net_after_reversal_and_1400 = calculate_net_verified_paise(1_400_000 + 140_000, 0, 1_400_000);
        assert_eq!(net_after_reversal_and_1400, 140_000);
        assert_eq!(calculate_outstanding_paise(plant_subtotal, net_after_reversal_and_1400), 1_260_000); // ₹12,600

        // 3. Even if ₹14,000 is verified while delivery quote is pending, permanent invoice MUST NOT be issued
        assert!(!can_issue_permanent_invoice(
            plant_subtotal,
            1_400_000,
            "TRANSPORTER_DELIVERY",
            "PENDING_QUOTE",
            None
        ));

        // 4. After delivery quote of ₹800 (80,000 paise) is set, revised total is ₹14,800 and due is ₹13,400
        let revised_total = plant_subtotal + 80_000;
        assert_eq!(revised_total, 1_480_000);
        assert_eq!(calculate_outstanding_paise(revised_total, 140_000), 1_340_000); // ₹13,400 due
        // After verifying only ₹12,600 more (total ₹14,000), ₹800 remains due and no permanent invoice
        assert_eq!(calculate_outstanding_paise(revised_total, 1_400_000), 80_000);
        assert!(!can_issue_permanent_invoice(
            revised_total,
            1_400_000,
            "TRANSPORTER_DELIVERY",
            "QUOTED",
            Some(80_000)
        ));
        // Only after verifying that ₹800 (total ₹14,800) can the permanent invoice be issued
        assert!(can_issue_permanent_invoice(
            revised_total,
            1_480_000,
            "TRANSPORTER_DELIVERY",
            "QUOTED",
            Some(80_000)
        ));

        // 5. Self-pickup needs no quote; ₹0 delivery charge is valid
        assert!(can_issue_permanent_invoice(
            plant_subtotal,
            1_400_000,
            "SELF_PICKUP",
            "NOT_REQUIRED",
            Some(0)
        ));
    }
}
