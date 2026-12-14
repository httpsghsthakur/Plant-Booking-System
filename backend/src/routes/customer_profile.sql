-- Only explicitly linked records. Use allowlists so new sensitive columns stay private.
WITH orders AS MATERIALIZED (SELECT * FROM bookings WHERE customer_id=$1 AND $2 AND ($9::int IS NULL OR season_id IN (SELECT id FROM seasons WHERE substring(financial_year from '[0-9]{4}')::int=$9))),
events AS (
 SELECT 'Order' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT b.created_at,b.id,b.public_reference,b.external_reference,s.name season,b.booking_source,b.booking_status,b.payment_status,b.fulfilment_status,b.delivery_preference,b.delivery_address_snapshot,b.delivery_charge_status,b.delivery_quote_notes,b.scheduled_handover_date,b.remarks,b.operational_hold_reason,b.is_historical,b.is_archived,b.reservation_expires_at,b.confirmed_at,b.completed_at,b.cancelled_at,b.assigned_staff_id,b.created_by,b.updated_at,
 CASE WHEN $3 THEN b.total_paise::text END total_paise,
 CASE WHEN $3 THEN b.required_advance_paise::text END advance_paise,
 CASE WHEN $3 THEN b.subtotal_paise::text END subtotal_paise,
 CASE WHEN $3 THEN b.tax_paise::text END tax_paise,
 CASE WHEN $3 THEN b.additional_charges_paise::text END additional_charges_paise,
 CASE WHEN $3 THEN b.adjustment_paise::text END adjustment_paise,
 CASE WHEN $3 THEN b.delivery_charge_paise::text END delivery_charge_paise,
 CASE WHEN $3 THEN coalesce((SELECT sum(CASE WHEN entry_type='VERIFIED_RECEIPT' THEN amount_paise WHEN entry_type IN ('PAYMENT_REVERSAL','REFUND_COMPLETED') THEN -amount_paise ELSE 0 END) FROM financial_ledger_entries WHERE booking_id=b.id),0)::text END net_paise FROM orders b JOIN seasons s ON s.id=b.season_id
 ) t WHERE $2
 UNION ALL
 SELECT 'Plant' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT i.created_at,b.public_reference,i.variety_name_snapshot,i.quantity,CASE WHEN $3 THEN i.unit_price_paise::text END unit_price_paise,CASE WHEN $3 THEN i.line_total_paise::text END line_total_paise FROM booking_items i JOIN orders b ON i.booking_id=b.id
 ) t WHERE $2
 UNION ALL
 SELECT 'Transition' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT e.created_at,b.public_reference,e.machine,e.previous_status,e.new_status,e.reason,e.actor_id FROM booking_status_events e JOIN orders b ON b.id=e.booking_id
 ) t WHERE $2
 UNION ALL
 SELECT 'Reservation' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT r.created_at,b.public_reference,i.variety_name_snapshot,n.name nursery,r.status,r.quantity,r.expires_at,r.review_deadline,r.allocated_at,r.released_at FROM inventory_reservations r JOIN booking_items i ON r.booking_item_id=i.id JOIN orders b ON b.id=i.booking_id JOIN inventory_balances ib ON ib.id=r.inventory_balance_id JOIN nursery_locations n ON n.id=ib.nursery_location_id
 ) t WHERE $2 AND $6
 UNION ALL
 SELECT 'Payment' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT p.created_at,p.public_reference,p.status,p.payment_method,p.receiving_account_label,p.claimed_amount_paise::text,p.verified_amount_paise::text,p.payment_date,p.transaction_reference,p.is_duplicate_flagged,p.clarification_reason,p.submitted_by,p.verified_by,p.verified_at,p.verification_notes FROM payments p WHERE p.customer_id=$1 AND ($9 IS NULL OR EXISTS (SELECT 1 FROM payment_allocations pa JOIN orders bo ON bo.id=pa.booking_id WHERE pa.payment_id=p.id))
 ) t WHERE $3
 UNION ALL
 SELECT 'Proof' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT f.created_at,p.public_reference,f.original_filename,f.content_type,f.file_size,f.upload_status,f.scan_status FROM payment_proofs f JOIN payments p ON p.id=f.payment_id WHERE p.customer_id=$1 AND ($9 IS NULL OR EXISTS (SELECT 1 FROM payment_allocations pa JOIN orders bo ON bo.id=pa.booking_id WHERE pa.payment_id=p.id))
 ) t WHERE $3
 UNION ALL
 SELECT 'Allocation' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT a.created_at,b.public_reference,p.public_reference payment,a.allocated_paise::text FROM payment_allocations a JOIN payments p ON p.id=a.payment_id JOIN orders b ON b.id=a.booking_id WHERE p.customer_id=$1 AND ($9 IS NULL OR EXISTS (SELECT 1 FROM payment_allocations pa JOIN orders bo ON bo.id=pa.booking_id WHERE pa.payment_id=p.id))
 ) t WHERE $2 AND $3
 UNION ALL
 SELECT 'Ledger' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT l.recorded_at created_at,b.public_reference,l.entry_type,l.amount_paise::text,l.source_reference,l.recorded_by,l.reversal_of_entry_id FROM financial_ledger_entries l JOIN orders b ON l.booking_id=b.id
 ) t WHERE $2 AND $3
 UNION ALL
 SELECT 'Refund' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT r.created_at,b.public_reference,r.public_reference refund,r.status,r.requested_amount_paise::text,r.reason,r.requested_by,r.approved_amount_paise::text,r.decision_reason,r.decided_by,r.decided_at,r.payout_reference,r.payout_reason,r.paid_out_by,r.paid_out_at FROM refund_requests r JOIN orders b ON r.booking_id=b.id
 ) t WHERE $2 AND $4
 UNION ALL
 SELECT 'Dispatch' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT d.dispatch_date created_at,b.public_reference,d.public_reference dispatch,n.name nursery,d.delivery_method,d.transporter_id,d.carrier_name,d.vehicle_number,d.driver_contact,d.tracking_reference,d.transport_charge_paise::text,d.expected_delivery_at,d.remarks,d.dispatched_by FROM dispatches d JOIN orders b ON b.id=d.booking_id JOIN nursery_locations n ON n.id=d.nursery_location_id
 ) t WHERE $2 AND $8
 UNION ALL
 SELECT 'Document' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT d.issued_at created_at,b.public_reference,d.document_type,d.document_number,d.status,d.amount_paise::text,d.total_booking_paise::text,d.issued_by,d.voided_at FROM booking_documents d JOIN orders b ON b.id=d.booking_id
 ) t WHERE $2 AND $3
 UNION ALL
 SELECT 'Inquiry' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT i.created_at,i.public_reference,b.public_reference booking,i.inquiry_category,i.subject,i.message,i.status,i.admin_reply,i.replied_by,i.replied_at,i.delivery_status,i.assigned_to_name,i.internal_notes FROM contact_inquiries i LEFT JOIN orders b ON b.id=i.linked_booking_id AND $2 WHERE ($9 IS NULL AND i.linked_customer_id=$1 AND i.linked_booking_id IS NULL) OR (b.id IS NOT NULL AND (i.linked_customer_id IS NULL OR i.linked_customer_id=$1))
 ) t WHERE $5
 UNION ALL
 SELECT 'Notification' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT n.created_at,n.event_key,n.title,n.channel,n.language,n.status,n.is_read FROM notifications n WHERE $9 IS NULL AND n.recipient_id=$1::uuid::text
 ) t WHERE $5
 UNION ALL
 SELECT 'Email' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT e.created_at,b.public_reference,p.public_reference payment,e.email_kind,e.subject,e.status,e.attempts,e.sent_at FROM payment_verification_emails e JOIN payments p ON p.id=e.payment_id JOIN orders b ON b.id=e.booking_id WHERE p.customer_id=$1 AND ($9 IS NULL OR EXISTS (SELECT 1 FROM payment_allocations pa JOIN orders bo ON bo.id=pa.booking_id WHERE pa.payment_id=p.id))
 ) t WHERE $2 AND $3
 UNION ALL
 SELECT 'Account' kind,t.created_at,to_jsonb(t) details FROM (
   SELECT l.verified_at created_at,u.preferred_lang,u.email_verified_at,u.is_active FROM customer_account_links l JOIN users u ON u.id=l.user_id WHERE l.customer_id=$1 AND NOT u.is_staff
 ) t WHERE true
)
SELECT jsonb_build_object('customer',to_jsonb(c),'canCreate',$7::boolean,
 'sections',array_remove(ARRAY[CASE WHEN $2 THEN 'Order' END,
 CASE WHEN $2 THEN 'Plant' END,
 CASE WHEN $2 THEN 'Transition' END,
 CASE WHEN $2 AND $6 THEN 'Reservation' END,
 CASE WHEN $3 THEN 'Payment' END,
 CASE WHEN $3 THEN 'Proof' END,
 CASE WHEN $2 AND $3 THEN 'Allocation' END,
 CASE WHEN $2 AND $3 THEN 'Ledger' END,
 CASE WHEN $2 AND $4 THEN 'Refund' END,
 CASE WHEN $2 AND $8 THEN 'Dispatch' END,
 CASE WHEN $2 AND $3 THEN 'Document' END,
 CASE WHEN $5 THEN 'Inquiry' END,
 CASE WHEN $5 THEN 'Notification' END,
 CASE WHEN $2 AND $3 THEN 'Email' END,
 CASE WHEN true THEN 'Account' END],NULL),
 'events',coalesce((SELECT jsonb_agg(details || jsonb_build_object('kind',kind) ORDER BY created_at DESC,kind) FROM events),'[]'))
FROM (SELECT public_reference,full_name,email,mobile,whatsapp,category,registration_source,
 referral_source,address_line,village,tehsil,district,state,pincode,account_claim_status,
 identity_conflict_reason,created_at,updated_at,is_archived,merged_into_id FROM customers WHERE id=$1) c
