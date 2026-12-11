use serde::Serialize;

use crate::financial::{calculate_outstanding_paise, is_delivery_quote_pending};

#[derive(Debug, Clone, Copy)]
pub struct DispatchPermissions {
    pub can_verify_payment: bool,
    pub can_manage_inventory: bool,
    pub can_dispatch: bool,
    pub can_manage_settings: bool,
    pub can_view_bookings: bool,
}

#[derive(Debug, Clone)]
pub struct DispatchEligibilityInput<'a> {
    pub booking_id: &'a str,
    pub public_reference: &'a str,
    pub booking_status: &'a str,
    pub fulfilment_status: &'a str,
    pub is_historical: bool,
    pub operational_hold_reason: Option<&'a str>,
    pub delivery_preference: &'a str,
    pub delivery_charge_status: &'a str,
    pub delivery_charge_paise: Option<i64>,
    pub total_paise: i64,
    pub required_advance_paise: i64,
    pub net_verified_paise: i64,
    pub has_pending_proof: bool,
    pub total_plant_qty: i64,
    pub assigned_qc_lot_qty: i64,
    pub season_dispatch_status: &'a str,
    pub schedule_blocker_en: Option<&'a str>,
    pub schedule_blocker_hi: Option<&'a str>,
}

/// Evaluate whether current IST date falls within `[max(season_start, order_scheduled), season_end]`.
/// Returns `Some((blocker_en, blocker_hi))` if today (IST) is before the scheduled date or after the window end.
pub fn check_dispatch_schedule_ist(
    season_start: chrono::DateTime<chrono::Utc>,
    season_end: chrono::DateTime<chrono::Utc>,
    order_scheduled: Option<chrono::DateTime<chrono::Utc>>,
) -> Option<(String, String)> {
    let ist_offset = chrono::Duration::minutes(330);
    let today_ist = (chrono::Utc::now() + ist_offset).date_naive();
    let effective_start = match order_scheduled {
        Some(ord) if ord > season_start => ord,
        _ => season_start,
    };
    let start_ist = (effective_start + ist_offset).date_naive();
    let end_ist = (season_end + ist_offset).date_naive();

    if today_ist < start_ist {
        let fmt = start_ist.format("%d %b %Y").to_string();
        return Some((
            format!("Scheduled for {fmt} IST — cannot release early"),
            format!("निर्धारित तिथि {fmt} IST से पहले डिस्पैच नहीं किया जा सकता"),
        ));
    }
    if today_ist > end_ist {
        let fmt = end_ist.format("%d %b %Y").to_string();
        return Some((
            format!("Season dispatch window ended on {fmt} IST"),
            format!("सीज़न डिस्पैच विंडो {fmt} IST को समाप्त हो गई"),
        ));
    }
    None
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DispatchNextAction {
    pub code: String,
    pub label_en: String,
    pub label_hi: String,
    pub route: String,
    pub permitted: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DispatchChecklist {
    pub payment_verified: bool,
    pub delivery_quote_pending: bool,
    pub delivery_quote_included: bool,
    pub lots_assigned: bool,
    pub plants_prepared: bool,
    pub dispatch_open: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DispatchEligibility {
    pub bucket: String, // NEEDS_ACTION | READY_FOR_HANDOVER | DONE | INACTIVE
    pub eligible: bool,
    pub is_done: bool,
    pub outstanding_paise: Option<i64>, // None when delivery quote is still pending
    pub checklist: DispatchChecklist,
    pub primary_blocker_en: Option<String>,
    pub primary_blocker_hi: Option<String>,
    pub other_blockers_en: Vec<String>,
    pub other_blockers_hi: Vec<String>,
    pub next_action: DispatchNextAction,
}

fn format_inr_whole_or_dec(paise: i64) -> String {
    let rupees = paise / 100;
    let rem = (paise % 100).abs();
    if rem == 0 {
        format!("₹{rupees}")
    } else {
        format!("₹{rupees}.{rem:02}")
    }
}

pub fn evaluate_dispatch_eligibility(
    input: &DispatchEligibilityInput<'_>,
    perms: &DispatchPermissions,
) -> DispatchEligibility {
    let is_pickup = input.delivery_preference == "SELF_PICKUP";
    let is_done = matches!(
        input.fulfilment_status,
        "DISPATCHED" | "COLLECTED" | "DELIVERED" | "COMPLETED"
    );

    let delivery_quote_pending = is_delivery_quote_pending(
        input.delivery_preference,
        input.delivery_charge_status,
        input.delivery_charge_paise,
    );
    let delivery_quote_included =
        !is_pickup && !delivery_quote_pending && input.delivery_charge_paise.is_some();

    let raw_outstanding = calculate_outstanding_paise(input.total_paise, input.net_verified_paise);
    let payment_verified = !delivery_quote_pending
        && raw_outstanding == 0
        && input.total_paise > 0
        && input.net_verified_paise >= input.total_paise;
    let lots_assigned =
        input.total_plant_qty > 0 && input.assigned_qc_lot_qty >= input.total_plant_qty;
    let plants_prepared =
        matches!(input.fulfilment_status, "READY" | "PARTIALLY_DISPATCHED") && lots_assigned;
    let dispatch_open = input.season_dispatch_status == "OPEN" && input.schedule_blocker_en.is_none();

    let checklist = DispatchChecklist {
        payment_verified,
        delivery_quote_pending,
        delivery_quote_included,
        lots_assigned,
        plants_prepared,
        dispatch_open,
    };

    if matches!(input.booking_status, "CANCELLED" | "EXPIRED") {
        return DispatchEligibility {
            bucket: "INACTIVE".to_string(),
            eligible: false,
            is_done: false,
            outstanding_paise: None,
            checklist,
            primary_blocker_en: Some("Order cancelled or expired".to_string()),
            primary_blocker_hi: Some("ऑर्डर रद्द या समाप्त हो गया है".to_string()),
            other_blockers_en: vec![],
            other_blockers_hi: vec![],
            next_action: DispatchNextAction {
                code: "NONE".to_string(),
                label_en: "Closed".to_string(),
                label_hi: "बंद".to_string(),
                route: format!("/admin/dispatch/{}", input.booking_id),
                permitted: false,
            },
        };
    }

    if is_done {
        let (lbl_en, lbl_hi) = if is_pickup || input.fulfilment_status == "COLLECTED" {
            ("Picked up", "पिकअप हो गया")
        } else {
            ("Dispatched", "डिस्पैच हो गया")
        };
        return DispatchEligibility {
            bucket: "DONE".to_string(),
            eligible: false,
            is_done: true,
            outstanding_paise: Some(0),
            checklist,
            primary_blocker_en: None,
            primary_blocker_hi: None,
            other_blockers_en: vec![],
            other_blockers_hi: vec![],
            next_action: DispatchNextAction {
                code: "DONE".to_string(),
                label_en: lbl_en.to_string(),
                label_hi: lbl_hi.to_string(),
                route: format!("/admin/dispatch/{}", input.booking_id),
                permitted: true,
            },
        };
    }

    let mut blockers_en: Vec<String> = Vec::new();
    let mut blockers_hi: Vec<String> = Vec::new();
    let mut actions: Vec<DispatchNextAction> = Vec::new();

    if input.is_historical {
        blockers_en.push("Historical record cannot be dispatched".to_string());
        blockers_hi.push("पुराने रिकॉर्ड को डिस्पैच नहीं किया जा सकता".to_string());
        actions.push(DispatchNextAction {
            code: "HISTORICAL".to_string(),
            label_en: "View details".to_string(),
            label_hi: "विवरण देखें".to_string(),
            route: format!("/admin/dispatch/{}", input.booking_id),
            permitted: perms.can_view_bookings,
        });
    }

    if input.operational_hold_reason.is_some() {
        blockers_en.push("Order is on hold — review before release".to_string());
        blockers_hi.push("ऑर्डर होल्ड पर है — रिलीज़ से पहले समीक्षा करें".to_string());
        actions.push(DispatchNextAction {
            code: "RESOLVE_HOLD".to_string(),
            label_en: "Review hold".to_string(),
            label_hi: "होल्ड देखें".to_string(),
            route: format!("/admin/dispatch/{}", input.booking_id),
            permitted: perms.can_view_bookings,
        });
    }

    if input.has_pending_proof {
        blockers_en.push("Review submitted payment proof".to_string());
        blockers_hi.push("जमा किए गए भुगतान प्रमाण की जांच करें".to_string());
        actions.push(DispatchNextAction {
            code: "REVIEW_PROOF".to_string(),
            label_en: "Review payment proof".to_string(),
            label_hi: "भुगतान प्रमाण जांचें".to_string(),
            route: "/admin/payments/verification".to_string(),
            permitted: perms.can_verify_payment,
        });
    } else if input.booking_status != "CONFIRMED"
        || (input.required_advance_paise > 0 && input.net_verified_paise < input.required_advance_paise)
    {
        blockers_en.push("Waiting for 10% advance payment".to_string());
        blockers_hi.push("10% अग्रिम भुगतान की प्रतीक्षा है".to_string());
        actions.push(DispatchNextAction {
            code: "COLLECT_ADVANCE".to_string(),
            label_en: "Record advance payment".to_string(),
            label_hi: "अग्रिम भुगतान दर्ज करें".to_string(),
            route: format!("/admin/bookings?q={}", input.public_reference),
            permitted: perms.can_verify_payment,
        });
    } else if delivery_quote_pending {
        blockers_en.push("Set delivery charge".to_string());
        blockers_hi.push("डिलीवरी शुल्क सेट करें".to_string());
        actions.push(DispatchNextAction {
            code: "SET_DELIVERY_CHARGE".to_string(),
            label_en: "Set delivery charge".to_string(),
            label_hi: "डिलीवरी शुल्क सेट करें".to_string(),
            route: format!("/admin/bookings?q={}", input.public_reference),
            permitted: perms.can_dispatch || perms.can_verify_payment || perms.can_manage_settings,
        });
    } else if raw_outstanding > 0 {
        let amt = format_inr_whole_or_dec(raw_outstanding);
        blockers_en.push(format!("{amt} still due"));
        blockers_hi.push(format!("{amt} शेष बाकी है"));
        actions.push(DispatchNextAction {
            code: "COLLECT_BALANCE".to_string(),
            label_en: format!("Collect {amt}"),
            label_hi: format!("{amt} जमा करें"),
            route: format!("/admin/bookings?q={}", input.public_reference),
            permitted: perms.can_verify_payment,
        });
    }

    if input.booking_status == "CONFIRMED" && !lots_assigned {
        blockers_en.push("Choose the plants to send".to_string());
        blockers_hi.push("भेजने के लिए पौधों का बैच चुनें".to_string());
        actions.push(DispatchNextAction {
            code: "ASSIGN_LOT".to_string(),
            label_en: "Choose plants".to_string(),
            label_hi: "पौधे चुनें".to_string(),
            route: format!("/admin/dispatch/{}", input.booking_id),
            permitted: perms.can_dispatch || perms.can_manage_inventory,
        });
    } else if !plants_prepared {
        let qty = input.total_plant_qty;
        blockers_en.push(format!("Prepare {qty} plants"));
        blockers_hi.push(format!("{qty} पौधे तैयार करें"));
        actions.push(DispatchNextAction {
            code: "PREPARE_PLANTS".to_string(),
            label_en: format!("Prepare {qty} plants"),
            label_hi: format!("{qty} पौधे तैयार करें"),
            route: format!("/admin/dispatch/{}", input.booking_id),
            permitted: perms.can_dispatch || perms.can_manage_inventory,
        });
    }

    if input.season_dispatch_status != "OPEN" {
        blockers_en.push("Waiting for a manager to open dispatch".to_string());
        blockers_hi.push("मैनेजर द्वारा डिस्पैच खोलने की प्रतीक्षा है".to_string());
        actions.push(DispatchNextAction {
            code: "OPEN_SEASON_DISPATCH".to_string(),
            label_en: "Open season dispatch".to_string(),
            label_hi: "सीज़न डिस्पैच खोलें".to_string(),
            route: "/admin/seasons".to_string(),
            permitted: perms.can_manage_settings,
        });
    } else if let Some(sched_en) = input.schedule_blocker_en {
        blockers_en.push(sched_en.to_string());
        blockers_hi.push(
            input
                .schedule_blocker_hi
                .unwrap_or("निर्धारित तिथि से पहले डिस्पैच नहीं किया जा सकता")
                .to_string(),
        );
        actions.push(DispatchNextAction {
            code: "SCHEDULED_FOR_LATER".to_string(),
            label_en: "Scheduled for later".to_string(),
            label_hi: "बाद की तिथि निर्धारित".to_string(),
            route: format!("/admin/dispatch/{}", input.booking_id),
            permitted: perms.can_view_bookings,
        });
    }

    if blockers_en.is_empty() {
        let (lbl_en, lbl_hi) = if is_pickup {
            ("Record pickup", "पिकअप दर्ज करें")
        } else {
            ("Record dispatch", "डिस्पैच दर्ज करें")
        };
        return DispatchEligibility {
            bucket: "READY_FOR_HANDOVER".to_string(),
            eligible: true,
            is_done: false,
            outstanding_paise: Some(0),
            checklist,
            primary_blocker_en: None,
            primary_blocker_hi: None,
            other_blockers_en: vec![],
            other_blockers_hi: vec![],
            next_action: DispatchNextAction {
                code: "RECORD_HANDOVER".to_string(),
                label_en: lbl_en.to_string(),
                label_hi: lbl_hi.to_string(),
                route: format!("/admin/dispatch/{}", input.booking_id),
                permitted: perms.can_dispatch,
            },
        };
    }

    let primary_blocker_en = Some(blockers_en.remove(0));
    let primary_blocker_hi = Some(blockers_hi.remove(0));
    let next_action = actions.into_iter().next().unwrap_or(DispatchNextAction {
        code: "VIEW_DETAILS".to_string(),
        label_en: "View details".to_string(),
        label_hi: "विवरण देखें".to_string(),
        route: format!("/admin/dispatch/{}", input.booking_id),
        permitted: perms.can_view_bookings,
    });

    DispatchEligibility {
        bucket: "NEEDS_ACTION".to_string(),
        eligible: false,
        is_done: false,
        outstanding_paise: if delivery_quote_pending {
            None
        } else {
            Some(raw_outstanding)
        },
        checklist,
        primary_blocker_en,
        primary_blocker_hi,
        other_blockers_en: blockers_en,
        other_blockers_hi: blockers_hi,
        next_action,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full_perms() -> DispatchPermissions {
        DispatchPermissions {
            can_verify_payment: true,
            can_manage_inventory: true,
            can_dispatch: true,
            can_manage_settings: true,
            can_view_bookings: true,
        }
    }

    fn base_input() -> DispatchEligibilityInput<'static> {
        DispatchEligibilityInput {
            booking_id: "00000000-0000-0000-0000-000000000001",
            public_reference: "KGN-BK-2026-1001",
            booking_status: "CONFIRMED",
            fulfilment_status: "READY",
            is_historical: false,
            operational_hold_reason: None,
            delivery_preference: "TRANSPORTER_DELIVERY",
            delivery_charge_status: "QUOTED",
            delivery_charge_paise: Some(80_000),
            total_paise: 1_480_000,
            required_advance_paise: 140_000,
            net_verified_paise: 1_480_000,
            has_pending_proof: false,
            total_plant_qty: 20,
            assigned_qc_lot_qty: 20,
            season_dispatch_status: "OPEN",
            schedule_blocker_en: None,
            schedule_blocker_hi: None,
        }
    }

    #[test]
    fn test_all_six_staging_scenarios_and_permissions() {
        let perms = full_perms();

        // 1. Order waiting for delivery quote
        let mut s1 = base_input();
        s1.delivery_charge_status = "PENDING_QUOTE";
        s1.delivery_charge_paise = None;
        s1.total_paise = 1_400_000;
        s1.net_verified_paise = 1_400_000;
        let r1 = evaluate_dispatch_eligibility(&s1, &perms);
        assert_eq!(r1.bucket, "NEEDS_ACTION");
        assert!(!r1.eligible);
        assert_eq!(r1.outstanding_paise, None);
        assert_eq!(r1.primary_blocker_en.as_deref(), Some("Set delivery charge"));
        assert_eq!(r1.next_action.code, "SET_DELIVERY_CHARGE");

        // 2. Order with ₹800 outstanding
        let mut s2 = base_input();
        s2.net_verified_paise = 1_400_000;
        let r2 = evaluate_dispatch_eligibility(&s2, &perms);
        assert_eq!(r2.bucket, "NEEDS_ACTION");
        assert!(!r2.eligible);
        assert_eq!(r2.outstanding_paise, Some(80_000));
        assert_eq!(r2.primary_blocker_en.as_deref(), Some("₹800 still due"));
        assert_eq!(r2.next_action.code, "COLLECT_BALANCE");

        // 3. Fully paid order whose plants aren't ready
        let mut s3 = base_input();
        s3.fulfilment_status = "NOT_STARTED";
        let r3 = evaluate_dispatch_eligibility(&s3, &perms);
        assert_eq!(r3.bucket, "NEEDS_ACTION");
        assert!(!r3.eligible);
        assert_eq!(r3.primary_blocker_en.as_deref(), Some("Prepare 20 plants"));
        assert_eq!(r3.next_action.code, "PREPARE_PLANTS");

        // 4. Ready pickup (needs no quote)
        let mut s4 = base_input();
        s4.delivery_preference = "SELF_PICKUP";
        s4.delivery_charge_status = "NOT_REQUIRED";
        s4.delivery_charge_paise = None;
        let r4 = evaluate_dispatch_eligibility(&s4, &perms);
        assert_eq!(r4.bucket, "READY_FOR_HANDOVER");
        assert!(r4.eligible);
        assert_eq!(r4.next_action.label_en, "Record pickup");

        // 5. Ready delivery (including ₹0 explicitly saved quote)
        let mut s5 = base_input();
        s5.delivery_charge_paise = Some(0);
        let r5 = evaluate_dispatch_eligibility(&s5, &perms);
        assert_eq!(r5.bucket, "READY_FOR_HANDOVER");
        assert!(r5.eligible);
        assert_eq!(r5.next_action.label_en, "Record dispatch");

        // 6. Completed order
        let mut s6 = base_input();
        s6.fulfilment_status = "DISPATCHED";
        let r6 = evaluate_dispatch_eligibility(&s6, &perms);
        assert_eq!(r6.bucket, "DONE");
        assert!(!r6.eligible);
        assert!(r6.is_done);
        assert_eq!(r6.next_action.label_en, "Dispatched");

        // 7. Staff without dispatch:create permission cannot trigger RECORD_HANDOVER
        let mut limited = perms;
        limited.can_dispatch = false;
        let r7 = evaluate_dispatch_eligibility(&s4, &limited);
        assert!(r7.eligible);
        assert!(!r7.next_action.permitted);
    }
}
