-- A single PostgreSQL snapshot. Dates select booking creation in India.
-- The variety filter selects whole orders. Only variety rows count individual lines.
WITH cohort AS MATERIALIZED (
 SELECT b.*, s.final_payment_deadline,
   (greatest(b.scheduled_handover_date,s.expected_dispatch_start) AT TIME ZONE 'Asia/Kolkata')::date AS scheduled,
   (now() AT TIME ZONE 'Asia/Kolkata')::date AS today,
   (b.created_at AT TIME ZONE 'Asia/Kolkata')::date AS day,
   coalesce(nullif(trim(c.district),''),'Unspecified') AS district,
   c.category::text AS segment,
   b.booking_status NOT IN ('CANCELLED','EXPIRED') AS valid,
   b.fulfilment_status IN ('DISPATCHED','DELIVERED','COLLECTED','COMPLETED') AS handed
 FROM bookings b JOIN seasons s ON s.id=b.season_id JOIN customers c ON c.id=b.customer_id
 WHERE ($11::int IS NULL OR substring(s.financial_year from '[0-9]{4}')::int=$11) AND NOT b.is_archived AND ($1::uuid IS NULL OR b.season_id=$1)
 AND ($2::uuid IS NULL OR EXISTS (SELECT 1 FROM booking_items i WHERE i.booking_id=b.id AND i.plant_variety_id=$2))
 AND ($3::text IS NULL OR b.booking_source::text=$3)
 AND ($4::date IS NULL OR b.created_at >= ($4::date::timestamp AT TIME ZONE 'Asia/Kolkata'))
 AND ($5::date IS NULL OR b.created_at < (($5::date+1)::timestamp AT TIME ZONE 'Asia/Kolkata'))
), ledger AS MATERIALIZED (
 SELECT l.* FROM financial_ledger_entries l JOIN cohort c ON c.id=l.booking_id
), credits AS (
 SELECT booking_id, sum(CASE WHEN entry_type='VERIFIED_RECEIPT' THEN amount_paise
 WHEN entry_type IN ('PAYMENT_REVERSAL','REFUND_COMPLETED') THEN -amount_paise ELSE 0 END) AS net
 FROM ledger GROUP BY 1
), orders AS MATERIALIZED (
 SELECT c.*,coalesce(i.units,0) AS units, greatest(0,cr.net) AS credited,
   greatest(0,c.total_paise-greatest(0,cr.net)) AS due,
   c.booking_status IN ('CONFIRMED','COMPLETED') AND greatest(0,cr.net)>=c.required_advance_paise AS confirmed,
   today-(final_payment_deadline AT TIME ZONE 'Asia/Kolkata')::date AS late
 FROM cohort c LEFT JOIN credits cr ON c.id=cr.booking_id
 LEFT JOIN (SELECT booking_id,sum(quantity) units FROM booking_items JOIN cohort ON cohort.id=booking_id GROUP BY 1) i ON i.booking_id=c.id
), buyers AS (
 SELECT customer_id,count(*) orders,sum(units) units FROM orders WHERE valid GROUP BY 1
), summary AS (
 SELECT count(*) total,count(*) FILTER(WHERE valid) valid,count(*) FILTER(WHERE confirmed) confirmed,
 count(*) FILTER(WHERE confirmed AND due=0) paid,count(*) FILTER(WHERE confirmed AND handed) handed,
 count(*) FILTER(WHERE booking_status='CANCELLED') cancelled,count(*) FILTER(WHERE booking_status='EXPIRED') expired,
 count(*) FILTER(WHERE is_historical) historical, count(*) FILTER(WHERE valid AND credited>0 AND credited<required_advance_paise) short_advance,
 coalesce(sum(units) FILTER(WHERE confirmed),0) plants,
 (SELECT count(*) FROM buyers) customers,(SELECT count(*) FROM buyers WHERE orders>1) repeat,
 coalesce(sum(units) FILTER(WHERE valid),0) requested,
 count(*) FILTER(WHERE confirmed AND NOT handed AND booking_status='CONFIRMED' AND scheduled BETWEEN today AND today+6) due_week,
 count(*) FILTER(WHERE confirmed AND NOT handed AND booking_status='CONFIRMED' AND scheduled<today) past_start
 FROM orders
), finance AS (
 SELECT coalesce(sum(total_paise) FILTER(WHERE confirmed),0)::text value,
 coalesce(sum(total_paise) FILTER(WHERE booking_status='CANCELLED'),0)::text cancelled,
 coalesce(sum(due) FILTER(WHERE confirmed AND booking_status='CONFIRMED'),0)::text due,
 coalesce(sum(due) FILTER(WHERE confirmed AND booking_status='CONFIRMED' AND late>0),0)::text overdue,
 coalesce(sum(least(credited,total_paise)) FILTER(WHERE confirmed),0)::text covered,
 coalesce(sum(greatest(0,credited-total_paise)) FILTER(WHERE valid),0)::text excess
 FROM orders
), series AS (
 SELECT to_char(day,'YYYY-MM') label,count(*) orders,count(*) FILTER(WHERE confirmed) confirmed,
 coalesce(sum(units) FILTER(WHERE confirmed),0) plants,
 CASE WHEN $7 THEN coalesce(sum(total_paise) FILTER(WHERE confirmed),0)::text END value
 FROM orders GROUP BY 1
), groups AS (
 SELECT g.kind,g.label,count(*) orders,count(*) FILTER(WHERE valid) valid,count(*) FILTER(WHERE confirmed) confirmed,
 coalesce(sum(units) FILTER(WHERE valid),0) plants,coalesce(sum(units) FILTER(WHERE handed AND valid),0) fulfilled,
 count(DISTINCT customer_id) FILTER(WHERE valid) customers,
 CASE WHEN $7 THEN coalesce(sum(total_paise) FILTER(WHERE confirmed),0)::text END value
 FROM orders CROSS JOIN LATERAL (VALUES ('Source',booking_source::text),('District',district),
 ('Customer type',segment),('Booking',booking_status::text),('Payment',payment_status::text),
 ('Fulfilment',fulfilment_status::text),('Delivery',delivery_preference::text)) g(kind,label)
 GROUP BY 1,2
), varieties AS (
 SELECT v.id,v.name label,v.variety_code code, v.is_active active,
 sum(i.quantity) requested, coalesce(sum(i.quantity) FILTER(WHERE confirmed),0) confirmed,
 coalesce(sum(i.quantity) FILTER(WHERE booking_status='CANCELLED'),0) cancelled,
 coalesce(sum(i.quantity) FILTER(WHERE booking_status='EXPIRED'),0) expired,
 coalesce(sum(i.quantity) FILTER(WHERE valid AND handed),0) handed,
 CASE WHEN $7 THEN coalesce(sum(i.line_total_paise) FILTER(WHERE confirmed),0)::text END value,
 CASE WHEN $7 THEN round(sum(i.line_total_paise) FILTER(WHERE valid)::numeric/nullif(sum(i.quantity) FILTER(WHERE valid),0))::text END price,
 array_agg(DISTINCT i.variety_name_snapshot) names
 FROM orders o JOIN booking_items i ON i.booking_id=o.id JOIN plant_varieties v ON v.id=i.plant_variety_id
 WHERE ($2 IS NULL OR v.id=$2) GROUP BY v.id
), cash AS (
 SELECT date_trunc('week',recorded_at AT TIME ZONE 'Asia/Kolkata')::date label,
 coalesce(sum(amount_paise) FILTER(WHERE entry_type='VERIFIED_RECEIPT'),0)::text receipts,
 coalesce(sum(amount_paise) FILTER(WHERE entry_type='REFUND_COMPLETED'),0)::text refunds,
 coalesce(sum(amount_paise) FILTER(WHERE entry_type='PAYMENT_REVERSAL'),0)::text reversals
 FROM ledger WHERE $7 AND entry_type <> 'AUTHORIZED_ADJUSTMENT' GROUP BY 1
), methods AS (
 SELECT coalesce(p.payment_method::text,'Unlinked') label,coalesce(p.receiving_account_label,'Unspecified') account,
 count(DISTINCT l.payment_id) payments,sum(l.amount_paise)::text value
 FROM ledger l LEFT JOIN payments p ON p.id=l.payment_id WHERE $7 AND l.entry_type='VERIFIED_RECEIPT' GROUP BY 1,2
), exceptions AS (
 SELECT count(DISTINCT p.id) FILTER(WHERE p.is_duplicate_flagged AND p.status <> 'REJECTED') duplicates,
 count(DISTINCT p.id) FILTER(WHERE p.status='REVERSED') reversed,
 count(DISTINCT p.id) FILTER(WHERE p.status IN ('SUBMITTED','UNDER_REVIEW','NEEDS_CLARIFICATION')) pending,
 coalesce(sum(a.allocated_paise) FILTER(WHERE p.status IN ('SUBMITTED','UNDER_REVIEW','NEEDS_CLARIFICATION')),0)::text claimed,
 (SELECT count(*) FROM refund_requests r JOIN cohort b ON b.id=r.booking_id WHERE r.status='APPROVED') awaiting_refunds
 FROM payment_allocations a JOIN cohort c ON c.id=a.booking_id JOIN payments p ON p.id=a.payment_id WHERE $7
), aging AS (
 SELECT CASE WHEN late IS NULL THEN 'No deadline' WHEN late<0 THEN 'Not due' WHEN late=0 THEN 'Due today'
 WHEN late<=7 THEN '1–7 days' WHEN late<=30 THEN '8–30 days' ELSE '31+ days' END label,
 count(*) orders,sum(due)::text value FROM orders WHERE $7 AND confirmed AND booking_status='CONFIRMED' AND due>0 GROUP BY 1
), overdue AS (
 SELECT id,public_reference label,late,due::text value FROM orders WHERE $7 AND $8 AND confirmed
 AND booking_status='CONFIRMED' AND due>0 AND late>0
), queue AS (
 SELECT id,public_reference label,scheduled,delivery_preference method,fulfilment_status stage,
 CASE WHEN $7 THEN due::text END due,
 array_remove(ARRAY[
 CASE WHEN is_historical THEN 'Historical order' END,
 CASE WHEN operational_hold_reason IS NOT NULL THEN 'Operational hold' END,
 CASE WHEN delivery_preference='TRANSPORTER_DELIVERY' AND (delivery_charge_status IS DISTINCT FROM 'QUOTED' OR delivery_charge_paise IS NULL) THEN 'Delivery quote' END,
 CASE WHEN due>0 THEN 'Payment outstanding' END,
 CASE WHEN fulfilment_status<>'READY' THEN 'Plants not ready' END,
 CASE WHEN scheduled>today THEN 'Future start' END,
 CASE WHEN scheduled_handover_date IS NULL THEN 'No individual date' END
 ],NULL) flags FROM orders WHERE confirmed AND booking_status='CONFIRMED' AND NOT handed
), stock AS (
 SELECT ib.id,ib.plant_variety_id variety,v.name label,n.name location,s.name season,v.is_active active,
 ib.physical_qty physical,ib.reserved_qty holds,ib.allocated_qty allocated,ib.safety_buffer_qty buffer,
 ib.bookable_future_qty future,ib.damaged_qty damaged,ib.rejected_qty rejected,ib.mortality_qty mortality,
 ({pending}) pending, ({qc})::bigint+({assigned}) passed,
 ({qc})::bigint-ib.safety_buffer_qty-ib.reserved_qty-greatest(0,ib.allocated_qty-({assigned})) available
 FROM inventory_balances ib JOIN plant_varieties v ON v.id=ib.plant_variety_id
 JOIN nursery_locations n ON n.id=ib.nursery_location_id JOIN seasons s ON s.id=ib.season_id
 WHERE $9 AND ($11::int IS NULL OR substring(s.financial_year from '[0-9]{4}')::int=$11) AND ($1 IS NULL OR ib.season_id=$1) AND ($2 IS NULL OR v.id=$2) AND ($6::uuid IS NULL OR n.id=$6)
), lots AS (
 SELECT l.lot_code code,v.name label,n.name location,s.name season,l.qc_status qc,l.readiness_type readiness,
 l.initial_qty initial,l.available_qty remaining,l.expected_ready_date expected
 FROM inventory_lots l JOIN plant_varieties v ON v.id=l.plant_variety_id JOIN nursery_locations n ON n.id=l.nursery_location_id
 JOIN seasons s ON s.id=l.season_id WHERE $9 AND ($11::int IS NULL OR substring(s.financial_year from '[0-9]{4}')::int=$11) AND ($1 IS NULL OR l.season_id=$1) AND ($2 IS NULL OR v.id=$2) AND ($6 IS NULL OR n.id=$6)
)
SELECT jsonb_build_object(
 'asOf',now(),'canExport',$10::boolean,'canDrill',$8::boolean,'canStock',$9::boolean,
 'seasons',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY booking_opens_at DESC) FROM seasons WHERE ($11::int IS NULL OR substring(financial_year from '[0-9]{4}')::int=$11)),'[]'),
 'plants',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name) FROM plant_varieties),'[]'),
 'locations',coalesce((SELECT jsonb_agg(jsonb_build_object('id',id,'name',name) ORDER BY name) FROM nursery_locations),'[]'),
 'summary',(SELECT to_jsonb(t) FROM summary t),
 'finance',CASE WHEN $7 THEN (SELECT to_jsonb(t) FROM finance t) END,
 'exceptions',CASE WHEN $7 THEN (SELECT to_jsonb(t) FROM exceptions t) END,
 'series',coalesce((SELECT jsonb_agg(t ORDER BY label) FROM series t),'[]'),
 'groups',coalesce((SELECT jsonb_agg(t ORDER BY orders DESC,label) FROM groups t),'[]'),
 'varieties',coalesce((SELECT jsonb_agg(t ORDER BY requested DESC,label) FROM varieties t),'[]'),
 'cash',coalesce((SELECT jsonb_agg(t ORDER BY label) FROM cash t),'[]'),
 'methods',coalesce((SELECT jsonb_agg(t ORDER BY value::numeric DESC) FROM methods t),'[]'),
 'aging',coalesce((SELECT jsonb_agg(t ORDER BY value::numeric DESC) FROM aging t),'[]'),
 'overdue',coalesce((SELECT jsonb_agg(t ORDER BY value::numeric DESC) FROM overdue t),'[]'),
 'queue',coalesce((SELECT jsonb_agg(t ORDER BY scheduled,label) FROM queue t WHERE $8),'[]'),
 'operations',coalesce((SELECT jsonb_agg(t) FROM (SELECT stage,method,count(*) orders,CASE WHEN $7 THEN count(*) FILTER(WHERE due IS NOT NULL AND due::numeric>0) END unpaid FROM queue GROUP BY 1,2)t),'[]'),
 'stock',coalesce((SELECT jsonb_agg(t ORDER BY label,location) FROM stock t),'[]'),
 'lots',coalesce((SELECT jsonb_agg(t ORDER BY label,code) FROM lots t),'[]')
)