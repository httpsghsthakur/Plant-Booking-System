use crate::error::AppError;

pub fn assert_booking_transition(from: &str, to: &str) -> Result<(), AppError> {
    if from == to {
        return Ok(());
    }
    let allowed = match from {
        "DRAFT" => matches!(to, "AWAITING_ADVANCE" | "WAITLISTED" | "CANCELLED"),
        "AWAITING_ADVANCE" => matches!(
            to,
            "ADVANCE_UNDER_REVIEW" | "CONFIRMED" | "EXPIRED" | "CANCELLATION_REQUESTED" | "CANCELLED"
        ),
        "ADVANCE_UNDER_REVIEW" => matches!(
            to,
            "AWAITING_ADVANCE" | "CONFIRMED" | "EXPIRED" | "CANCELLATION_REQUESTED" | "CANCELLED"
        ),
        "CONFIRMED" => matches!(to, "CANCELLATION_REQUESTED" | "CANCELLED" | "COMPLETED"),
        "EXPIRED" => matches!(to, "AWAITING_ADVANCE"),
        "WAITLISTED" => matches!(to, "AWAITING_ADVANCE" | "CANCELLED"),
        "CANCELLATION_REQUESTED" => matches!(to, "CONFIRMED" | "AWAITING_ADVANCE" | "CANCELLED"),
        _ => false,
    };
    if !allowed {
        return Err(AppError::conflict(
            "INVALID_STATE_TRANSITION",
            format!("Invalid BOOKING transition from {from} to {to}."),
        ));
    }
    Ok(())
}

pub fn assert_individual_payment_transition(from: &str, to: &str) -> Result<(), AppError> {
    if from == to {
        return Ok(());
    }
    let allowed = match from {
        "SUBMITTED" => matches!(to, "UNDER_REVIEW" | "NEEDS_CLARIFICATION" | "VERIFIED" | "REJECTED"),
        "UNDER_REVIEW" => matches!(to, "NEEDS_CLARIFICATION" | "VERIFIED" | "REJECTED"),
        "NEEDS_CLARIFICATION" => matches!(to, "SUBMITTED" | "UNDER_REVIEW" | "VERIFIED" | "REJECTED"),
        "VERIFIED" => matches!(to, "REVERSED"),
        _ => false,
    };
    if !allowed {
        return Err(AppError::conflict(
            "INVALID_STATE_TRANSITION",
            format!("Invalid INDIVIDUAL_PAYMENT transition from {from} to {to}."),
        ));
    }
    Ok(())
}

pub fn assert_fulfilment_transition(from: &str, to: &str) -> Result<(), AppError> {
    if from == to {
        return Ok(());
    }
    let allowed = match from {
        "NOT_STARTED" => matches!(to, "PREPARING" | "READY"),
        "PREPARING" => matches!(to, "READY"),
        "READY" => matches!(to, "PARTIALLY_DISPATCHED" | "DISPATCHED" | "COLLECTED"),
        "PARTIALLY_DISPATCHED" => matches!(to, "DISPATCHED" | "DELIVERED"),
        "DISPATCHED" => matches!(to, "DELIVERED" | "COMPLETED"),
        "DELIVERED" | "COLLECTED" => matches!(to, "COMPLETED"),
        _ => false,
    };
    if !allowed {
        return Err(AppError::conflict(
            "INVALID_STATE_TRANSITION",
            format!("Invalid FULFILMENT transition from {from} to {to}."),
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_state_machines_block_invalid_transitions() {
        assert!(assert_booking_transition("EXPIRED", "CONFIRMED").is_err());
        assert!(assert_booking_transition("AWAITING_ADVANCE", "CONFIRMED").is_ok());
        assert!(assert_individual_payment_transition("SUBMITTED", "REVERSED").is_err());
        assert!(assert_fulfilment_transition("NOT_STARTED", "DISPATCHED").is_err());
        assert!(assert_fulfilment_transition("READY", "DISPATCHED").is_ok());
    }
}
