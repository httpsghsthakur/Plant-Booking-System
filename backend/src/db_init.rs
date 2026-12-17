use sqlx::{Executor, PgPool};

/// Idempotent schema bootstrap for fresh PostgreSQL / Supabase databases.
/// Uses `CREATE TYPE ... EXCEPTION WHEN duplicate_object` and `CREATE TABLE IF NOT EXISTS`
/// so it is safe to run on every server startup.
pub async fn ensure_schema(pool: &PgPool) -> Result<(), sqlx::Error> {
    let statements = [
        r#"DO $$ BEGIN CREATE TYPE "BookingStatus" AS ENUM ('DRAFT','AWAITING_ADVANCE','ADVANCE_UNDER_REVIEW','CONFIRMED','EXPIRED','WAITLISTED','CANCELLATION_REQUESTED','CANCELLED','COMPLETED'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "PaymentStatus" AS ENUM ('UNPAID','ADVANCE_PARTIALLY_PAID','ADVANCE_PAID','PARTIALLY_PAID','FULLY_PAID','OVERPAID'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "IndividualPaymentStatus" AS ENUM ('SUBMITTED','UNDER_REVIEW','VERIFIED','REJECTED','REVERSED'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "FulfilmentStatus" AS ENUM ('NOT_STARTED','PREPARING','READY','PARTIALLY_DISPATCHED','DISPATCHED','DELIVERED','COLLECTED','COMPLETED'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "RefundStatus" AS ENUM ('REQUESTED','UNDER_REVIEW','APPROVED','REJECTED','PROCESSING','COMPLETED','FAILED'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE','UNDER_REVIEW','ALLOCATED','EXPIRED','RELEASED'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "SeasonStatus" AS ENUM ('DRAFT','UPCOMING','OPEN','PAUSED','CLOSED','ARCHIVED'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "DispatchOperationalStatus" AS ENUM ('NOT_STARTED','PREPARATION','OPEN','PAUSED','COMPLETED'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "CustomerCategory" AS ENUM ('INDIVIDUAL_FARMER','COMMERCIAL_ORCHARD','NURSERY','DEALER','INSTITUTION','GOVERNMENT','INTERNATIONAL_ENQUIRY','OTHER'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "BookingSource" AS ENUM ('ONLINE_WEB','ADMIN_MANUAL','TELEPHONE','WHATSAPP','FARM_VISIT','OFFLINE','HISTORICAL_IMPORT'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "LedgerEntryType" AS ENUM ('VERIFIED_RECEIPT','REFUND_COMPLETED','PAYMENT_REVERSAL','AUTHORIZED_ADJUSTMENT'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "PaymentMethod" AS ENUM ('UPI','BANK_TRANSFER','NEFT_RTGS_IMPS','CASH_AT_NURSERY','HISTORICAL_RECORD'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"DO $$ BEGIN CREATE TYPE "DeliveryPreference" AS ENUM ('TRANSPORTER_DELIVERY','SELF_PICKUP'); EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"CREATE TABLE IF NOT EXISTS users (
            id UUID PRIMARY KEY,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            full_name TEXT NOT NULL,
            mobile TEXT,
            email_verified_at TIMESTAMPTZ,
            is_staff BOOLEAN NOT NULL DEFAULT false,
            is_active BOOLEAN NOT NULL DEFAULT true,
            preferred_lang TEXT NOT NULL DEFAULT 'en',
            last_login_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS roles (
            id UUID PRIMARY KEY,
            code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            description TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS permissions (
            id UUID PRIMARY KEY,
            code TEXT UNIQUE NOT NULL,
            description TEXT
        );"#,
        r#"CREATE TABLE IF NOT EXISTS user_roles (
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
            assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            assigned_by TEXT,
            PRIMARY KEY (user_id, role_id)
        );"#,
        r#"CREATE TABLE IF NOT EXISTS role_permissions (
            role_id UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
            permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
            PRIMARY KEY (role_id, permission_id)
        );"#,
        r#"CREATE TABLE IF NOT EXISTS sessions (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_hash TEXT UNIQUE NOT NULL,
            mfa_verified BOOLEAN NOT NULL DEFAULT false,
            ip_address TEXT,
            user_agent TEXT,
            expires_at TIMESTAMPTZ NOT NULL,
            revoked_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS email_verification_tokens (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            token_hash TEXT UNIQUE NOT NULL,
            expires_at TIMESTAMPTZ NOT NULL,
            used_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS customers (
            id UUID PRIMARY KEY,
            public_reference TEXT UNIQUE NOT NULL,
            full_name TEXT NOT NULL,
            email TEXT,
            mobile TEXT NOT NULL,
            whatsapp TEXT,
            category "CustomerCategory" NOT NULL DEFAULT 'INDIVIDUAL_FARMER',
            registration_source TEXT NOT NULL DEFAULT 'ONLINE',
            referral_source TEXT,
            is_archived BOOLEAN NOT NULL DEFAULT false,
            merged_into_id UUID,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS customer_account_links (
            id UUID PRIMARY KEY,
            customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
            user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
            verified_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            linked_by TEXT,
            UNIQUE (customer_id, user_id)
        );"#,
        r#"CREATE TABLE IF NOT EXISTS nursery_locations (
            id UUID PRIMARY KEY,
            code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            name_hi TEXT,
            state TEXT NOT NULL,
            district TEXT NOT NULL,
            address TEXT NOT NULL,
            is_active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS plant_varieties (
            id UUID PRIMARY KEY,
            slug TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            name_hi TEXT NOT NULL,
            variety_code TEXT UNIQUE NOT NULL,
            botanical_name TEXT NOT NULL,
            category TEXT NOT NULL,
            description TEXT NOT NULL,
            description_hi TEXT NOT NULL,
            plant_age TEXT NOT NULL,
            rootstock_info TEXT NOT NULL,
            climatic_conditions TEXT NOT NULL,
            planting_guide TEXT NOT NULL,
            planting_guide_hi TEXT NOT NULL,
            expected_fruiting_info TEXT,
            min_booking_qty INT NOT NULL DEFAULT 1,
            max_booking_qty INT NOT NULL DEFAULT 5000,
            is_active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS policy_versions (
            id UUID PRIMARY KEY,
            version_code TEXT UNIQUE NOT NULL,
            title TEXT NOT NULL,
            title_hi TEXT NOT NULL,
            content_en TEXT NOT NULL,
            content_hi TEXT NOT NULL,
            is_current BOOLEAN NOT NULL DEFAULT false,
            published_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS seasons (
            id UUID PRIMARY KEY,
            code TEXT UNIQUE NOT NULL,
            name TEXT NOT NULL,
            name_hi TEXT NOT NULL,
            financial_year TEXT NOT NULL DEFAULT '2026-27',
            status "SeasonStatus" NOT NULL DEFAULT 'DRAFT',
            dispatch_status "DispatchOperationalStatus" NOT NULL DEFAULT 'NOT_STARTED',
            booking_opens_at TIMESTAMPTZ NOT NULL,
            booking_closes_at TIMESTAMPTZ NOT NULL,
            auto_open_booking BOOLEAN NOT NULL DEFAULT false,
            auto_close_booking BOOLEAN NOT NULL DEFAULT false,
            final_payment_opens_at TIMESTAMPTZ,
            final_payment_deadline TIMESTAMPTZ,
            expected_dispatch_start TIMESTAMPTZ NOT NULL,
            expected_dispatch_end TIMESTAMPTZ NOT NULL,
            public_announcement_en TEXT,
            public_announcement_hi TEXT,
            policy_version_id UUID REFERENCES policy_versions(id) ON DELETE RESTRICT,
            is_archived BOOLEAN NOT NULL DEFAULT false,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS season_prices (
            id UUID PRIMARY KEY,
            season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
            plant_variety_id UUID NOT NULL REFERENCES plant_varieties(id) ON DELETE RESTRICT,
            unit_price_paise BIGINT NOT NULL,
            currency TEXT NOT NULL DEFAULT 'INR',
            effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            configured_by TEXT NOT NULL,
            is_active BOOLEAN NOT NULL DEFAULT true,
            UNIQUE (season_id, plant_variety_id, is_active)
        );"#,
        r#"CREATE TABLE IF NOT EXISTS inventory_balances (
            id UUID PRIMARY KEY,
            nursery_location_id UUID NOT NULL REFERENCES nursery_locations(id) ON DELETE RESTRICT,
            season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
            plant_variety_id UUID NOT NULL REFERENCES plant_varieties(id) ON DELETE RESTRICT,
            projected_qty INT NOT NULL DEFAULT 0,
            physical_qty INT NOT NULL DEFAULT 0,
            quality_approved_qty INT NOT NULL DEFAULT 0,
            damaged_qty INT NOT NULL DEFAULT 0,
            rejected_qty INT NOT NULL DEFAULT 0,
            mortality_qty INT NOT NULL DEFAULT 0,
            safety_buffer_qty INT NOT NULL DEFAULT 0,
            bookable_future_qty INT NOT NULL DEFAULT 0,
            reserved_qty INT NOT NULL DEFAULT 0,
            allocated_qty INT NOT NULL DEFAULT 0,
            dispatched_qty INT NOT NULL DEFAULT 0,
            version INT NOT NULL DEFAULT 1,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (nursery_location_id, season_id, plant_variety_id)
        );"#,
        r#"CREATE TABLE IF NOT EXISTS bookings (
            id UUID PRIMARY KEY,
            public_reference TEXT UNIQUE NOT NULL,
            external_reference TEXT UNIQUE,
            customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
            season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
            booking_source "BookingSource" NOT NULL DEFAULT 'ONLINE_WEB',
            booking_status "BookingStatus" NOT NULL DEFAULT 'AWAITING_ADVANCE',
            payment_status "PaymentStatus" NOT NULL DEFAULT 'UNPAID',
            fulfilment_status "FulfilmentStatus" NOT NULL DEFAULT 'NOT_STARTED',
            currency TEXT NOT NULL DEFAULT 'INR',
            subtotal_paise BIGINT NOT NULL,
            tax_paise BIGINT NOT NULL DEFAULT 0,
            additional_charges_paise BIGINT NOT NULL DEFAULT 0,
            adjustment_paise BIGINT NOT NULL DEFAULT 0,
            total_paise BIGINT NOT NULL,
            required_advance_paise BIGINT NOT NULL,
            policy_version_id UUID NOT NULL REFERENCES policy_versions(id) ON DELETE RESTRICT,
            delivery_preference "DeliveryPreference" NOT NULL DEFAULT 'TRANSPORTER_DELIVERY',
            delivery_address_snapshot JSONB NOT NULL,
            remarks TEXT,
            is_historical BOOLEAN NOT NULL DEFAULT false,
            is_archived BOOLEAN NOT NULL DEFAULT false,
            operational_hold_reason TEXT,
            reservation_expires_at TIMESTAMPTZ NOT NULL,
            confirmed_at TIMESTAMPTZ,
            cancelled_at TIMESTAMPTZ,
            completed_at TIMESTAMPTZ,
            assigned_staff_id TEXT,
            created_by TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            version INT NOT NULL DEFAULT 1
        );"#,
        r#"CREATE TABLE IF NOT EXISTS booking_items (
            id UUID PRIMARY KEY,
            booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
            plant_variety_id UUID NOT NULL REFERENCES plant_varieties(id) ON DELETE RESTRICT,
            season_price_id UUID REFERENCES season_prices(id) ON DELETE RESTRICT,
            variety_name_snapshot TEXT NOT NULL,
            quantity INT NOT NULL,
            unit_price_paise BIGINT NOT NULL,
            line_total_paise BIGINT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS booking_status_events (
            id UUID PRIMARY KEY,
            booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
            machine TEXT NOT NULL,
            previous_status TEXT NOT NULL,
            new_status TEXT NOT NULL,
            actor_id TEXT NOT NULL,
            reason TEXT,
            related_entity_id TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS inventory_reservations (
            id UUID PRIMARY KEY,
            booking_item_id UUID NOT NULL REFERENCES booking_items(id) ON DELETE RESTRICT,
            inventory_balance_id UUID NOT NULL REFERENCES inventory_balances(id) ON DELETE RESTRICT,
            quantity INT NOT NULL,
            status "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
            expires_at TIMESTAMPTZ NOT NULL,
            review_deadline TIMESTAMPTZ,
            allocated_at TIMESTAMPTZ,
            released_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS payments (
            id UUID PRIMARY KEY,
            public_reference TEXT UNIQUE NOT NULL,
            customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
            payment_method "PaymentMethod" NOT NULL,
            claimed_amount_paise BIGINT NOT NULL,
            verified_amount_paise BIGINT,
            currency TEXT NOT NULL DEFAULT 'INR',
            transaction_reference TEXT NOT NULL,
            normalized_transaction_reference TEXT NOT NULL,
            payment_date TIMESTAMPTZ NOT NULL,
            status "IndividualPaymentStatus" NOT NULL DEFAULT 'SUBMITTED',
            submitted_by TEXT NOT NULL,
            verified_by TEXT,
            verified_at TIMESTAMPTZ,
            verification_notes TEXT,
            is_duplicate_flagged BOOLEAN NOT NULL DEFAULT false,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS payment_proofs (
            id UUID PRIMARY KEY,
            payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
            storage_object_key TEXT UNIQUE NOT NULL,
            original_filename TEXT NOT NULL,
            content_type TEXT NOT NULL,
            file_size INT NOT NULL,
            sha256_hash TEXT NOT NULL,
            upload_status TEXT NOT NULL DEFAULT 'PENDING',
            scan_status TEXT NOT NULL DEFAULT 'PENDING_VALIDATION',
            ocr_extracted_json JSONB,
            uploaded_by TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS payment_allocations (
            id UUID PRIMARY KEY,
            payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
            booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
            allocated_paise BIGINT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (payment_id, booking_id)
        );"#,
        r#"CREATE TABLE IF NOT EXISTS financial_ledger_entries (
            id UUID PRIMARY KEY,
            booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
            payment_id UUID REFERENCES payments(id) ON DELETE RESTRICT,
            refund_id TEXT,
            entry_type "LedgerEntryType" NOT NULL,
            amount_paise BIGINT NOT NULL,
            currency TEXT NOT NULL DEFAULT 'INR',
            source_reference TEXT NOT NULL,
            reversal_of_entry_id TEXT,
            recorded_by TEXT NOT NULL,
            recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS refund_requests (
            id UUID PRIMARY KEY,
            public_reference TEXT UNIQUE NOT NULL,
            booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
            requested_by TEXT NOT NULL,
            reason TEXT NOT NULL,
            status "RefundStatus" NOT NULL DEFAULT 'REQUESTED',
            requested_amount_paise BIGINT NOT NULL,
            approved_amount_paise BIGINT,
            decision_reason TEXT,
            decided_by TEXT,
            decided_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS dispatches (
            id UUID PRIMARY KEY,
            public_reference TEXT UNIQUE NOT NULL,
            booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
            nursery_location_id UUID NOT NULL REFERENCES nursery_locations(id) ON DELETE RESTRICT,
            delivery_method "DeliveryPreference" NOT NULL,
            transporter_id TEXT,
            vehicle_number TEXT,
            driver_contact TEXT,
            tracking_reference TEXT,
            transport_charge_paise BIGINT NOT NULL DEFAULT 0,
            dispatch_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            expected_delivery_at TIMESTAMPTZ,
            remarks TEXT,
            dispatched_by TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS company_profiles (
            id UUID PRIMARY KEY,
            legal_name TEXT NOT NULL,
            brand_name TEXT NOT NULL,
            tagline TEXT,
            tagline_hi TEXT,
            email TEXT NOT NULL,
            phone TEXT NOT NULL,
            whatsapp TEXT,
            address TEXT NOT NULL,
            address_hi TEXT,
            gstin TEXT,
            llpin TEXT,
            is_configured BOOLEAN NOT NULL DEFAULT false,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS payment_accounts (
            id UUID PRIMARY KEY,
            label TEXT NOT NULL,
            upi_id TEXT,
            upi_qr_url TEXT,
            bank_name TEXT,
            account_name TEXT,
            account_number TEXT,
            ifsc_code TEXT,
            is_active BOOLEAN NOT NULL DEFAULT true,
            updated_by TEXT,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS audit_logs (
            id UUID PRIMARY KEY,
            actor_id TEXT NOT NULL,
            actor_role TEXT NOT NULL,
            action TEXT NOT NULL,
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            previous_values JSONB,
            new_values JSONB,
            reason TEXT,
            request_id TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS translation_cache (
            id UUID PRIMARY KEY,
            source_hash TEXT NOT NULL,
            source_text TEXT NOT NULL,
            target_lang TEXT NOT NULL,
            translated_text TEXT NOT NULL,
            provider TEXT NOT NULL,
            model_or_endpoint TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (source_hash, target_lang)
        );"#,
        r#"CREATE TABLE IF NOT EXISTS notifications (
            id UUID PRIMARY KEY,
            recipient_id TEXT NOT NULL,
            event_key TEXT NOT NULL,
            channel TEXT NOT NULL,
            language TEXT NOT NULL DEFAULT 'en',
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'DELIVERED',
            is_read BOOLEAN NOT NULL DEFAULT false,
            dedupe_key TEXT UNIQUE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"INSERT INTO policy_versions (id, version_code, title, title_hi, content_en, content_hi, is_current, published_at)
        VALUES (
            '00000000-0000-0000-0000-000000000001',
            'v1.0-2026',
            'Booking, Advance, Full-Payment & Cancellation Policy (v1.0)',
            'बुकिंग, अग्रिम, पूर्ण-भुगतान और रद्दीकरण नीति (v1.0)',
            '1. Minimum 10% advance payment verification is required to confirm any booking.\n2. Unpaid reservations expire automatically after 24 hours.\n3. 100% verified payment is mandatory before dispatch or self-pickup.',
            '1. किसी भी बुकिंग की पुष्टि के लिए न्यूनतम 10% अग्रिम भुगतान का सत्यापन आवश्यक है।\n2. अवैतनिक आरक्षण 24 घंटे के बाद स्वतः समाप्त हो जाते हैं।\n3. डिस्पैच या सेल्फ-पिकअप से पहले 100% सत्यापित भुगतान अनिवार्य है।',
            true,
            NOW()
        ) ON CONFLICT (version_code) DO NOTHING;"#,
        r#"ALTER TABLE customers
            ADD COLUMN IF NOT EXISTS address_line TEXT,
            ADD COLUMN IF NOT EXISTS village TEXT,
            ADD COLUMN IF NOT EXISTS tehsil TEXT,
            ADD COLUMN IF NOT EXISTS district TEXT,
            ADD COLUMN IF NOT EXISTS state TEXT,
            ADD COLUMN IF NOT EXISTS pincode TEXT;"#,
        r#"CREATE TABLE IF NOT EXISTS import_jobs (
            id UUID PRIMARY KEY,
            import_type TEXT NOT NULL,
            filename TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'STAGED',
            total_rows INT NOT NULL DEFAULT 0,
            valid_rows INT NOT NULL DEFAULT 0,
            error_rows INT NOT NULL DEFAULT 0,
            payload_json JSONB NOT NULL,
            errors_json JSONB NOT NULL DEFAULT '[]'::jsonb,
            created_by UUID,
            confirmed_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS historical_records (
            id UUID PRIMARY KEY,
            import_job_id UUID REFERENCES import_jobs(id) ON DELETE SET NULL,
            season_label TEXT,
            customer_name TEXT NOT NULL,
            mobile TEXT,
            variety_name TEXT,
            quantity INT NOT NULL DEFAULT 0,
            total_amount_paise BIGINT NOT NULL DEFAULT 0,
            raw_row_json JSONB NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"ALTER TABLE historical_records
           ADD COLUMN IF NOT EXISTS season_year INT,
           ADD COLUMN IF NOT EXISTS notebook_ref TEXT,
           ADD COLUMN IF NOT EXISTS line_no INT,
           ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES customers(id) ON DELETE RESTRICT,
           ADD COLUMN IF NOT EXISTS fulfilment_status "FulfilmentStatus";"#,
        r#"CREATE UNIQUE INDEX IF NOT EXISTS idx_archive_line ON historical_records(season_year,notebook_ref,line_no);"#,
        r#"CREATE INDEX IF NOT EXISTS idx_archive_customer ON historical_records(customer_id) WHERE customer_id IS NOT NULL;"#,
        r#"CREATE TABLE IF NOT EXISTS availability_alerts (
            id UUID PRIMARY KEY,
            email TEXT NOT NULL,
            plant_variety_id UUID REFERENCES plant_varieties(id) ON DELETE SET NULL,
            is_active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (email, plant_variety_id)
        );"#,
        r#"CREATE TABLE IF NOT EXISTS contact_inquiries (
            id UUID PRIMARY KEY,
            public_reference TEXT UNIQUE NOT NULL,
            full_name TEXT NOT NULL,
            mobile TEXT NOT NULL,
            email TEXT,
            subject TEXT NOT NULL,
            message TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'NEW',
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"ALTER TABLE plant_varieties ADD COLUMN IF NOT EXISTS image_url TEXT;"#,
        r#"ALTER TABLE contact_inquiries
            ADD COLUMN IF NOT EXISTS admin_reply TEXT,
            ADD COLUMN IF NOT EXISTS replied_by TEXT,
            ADD COLUMN IF NOT EXISTS replied_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS delivery_status TEXT,
            ADD COLUMN IF NOT EXISTS assigned_to_id TEXT,
            ADD COLUMN IF NOT EXISTS assigned_to_name TEXT,
            ADD COLUMN IF NOT EXISTS internal_notes TEXT,
            ADD COLUMN IF NOT EXISTS linked_customer_id UUID,
            ADD COLUMN IF NOT EXISTS linked_booking_id UUID;"#,
        r#"DO $$ BEGIN ALTER TYPE "IndividualPaymentStatus" ADD VALUE IF NOT EXISTS 'NEEDS_CLARIFICATION'; EXCEPTION WHEN duplicate_object THEN null; END $$;"#,
        r#"ALTER TABLE payments
            ADD COLUMN IF NOT EXISTS receiving_account_id UUID,
            ADD COLUMN IF NOT EXISTS receiving_account_label TEXT,
            ADD COLUMN IF NOT EXISTS clarification_reason TEXT;"#,
        r#"ALTER TABLE refund_requests
            ADD COLUMN IF NOT EXISTS payout_reference TEXT,
            ADD COLUMN IF NOT EXISTS payout_reason TEXT,
            ADD COLUMN IF NOT EXISTS paid_out_by TEXT,
            ADD COLUMN IF NOT EXISTS paid_out_at TIMESTAMPTZ;"#,
        r#"ALTER TABLE dispatches
            ADD COLUMN IF NOT EXISTS carrier_name TEXT,
            ADD COLUMN IF NOT EXISTS tracking_version INT NOT NULL DEFAULT 0,
            ADD COLUMN IF NOT EXISTS idempotency_key TEXT UNIQUE;"#,
        r#"ALTER TABLE company_profiles
            ADD COLUMN IF NOT EXISTS logo_url TEXT,
            ADD COLUMN IF NOT EXISTS support_phone TEXT,
            ADD COLUMN IF NOT EXISTS support_email TEXT,
            ADD COLUMN IF NOT EXISTS support_hours_ist TEXT,
            ADD COLUMN IF NOT EXISTS grievance_officer_name TEXT,
            ADD COLUMN IF NOT EXISTS grievance_contact TEXT;"#,
        r#"ALTER TABLE contact_inquiries
            ADD COLUMN IF NOT EXISTS inquiry_category TEXT NOT NULL DEFAULT 'GENERAL',
            ADD COLUMN IF NOT EXISTS booking_reference TEXT,
            ADD COLUMN IF NOT EXISTS payment_reference TEXT,
            ADD COLUMN IF NOT EXISTS amount_inr TEXT,
            ADD COLUMN IF NOT EXISTS payment_date TEXT;"#,
        r#"ALTER TABLE customers
            ADD COLUMN IF NOT EXISTS account_claim_status TEXT NOT NULL DEFAULT 'UNCLAIMED',
            ADD COLUMN IF NOT EXISTS identity_conflict_reason TEXT;"#,
        r#"ALTER TABLE bookings
            ADD COLUMN IF NOT EXISTS notebook_payload_hash TEXT,
            ADD COLUMN IF NOT EXISTS imported_by TEXT,
            ADD COLUMN IF NOT EXISTS imported_at TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS delivery_charge_paise BIGINT,
            ADD COLUMN IF NOT EXISTS delivery_charge_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
            ADD COLUMN IF NOT EXISTS packed_weight_grams BIGINT,
            ADD COLUMN IF NOT EXISTS is_weight_estimated BOOLEAN NOT NULL DEFAULT false,
            ADD COLUMN IF NOT EXISTS delivery_quote_notes TEXT,
            ADD COLUMN IF NOT EXISTS delivery_quoted_by TEXT,
            ADD COLUMN IF NOT EXISTS delivery_quoted_at TIMESTAMPTZ;"#,
        r#"ALTER TABLE payments
            ADD COLUMN IF NOT EXISTS external_payment_ref TEXT UNIQUE;"#,
        r#"CREATE TABLE IF NOT EXISTS booking_documents (
            id UUID PRIMARY KEY,
            booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
            document_type TEXT NOT NULL,
            document_number TEXT UNIQUE NOT NULL,
            status TEXT NOT NULL DEFAULT 'ACTIVE',
            amount_paise BIGINT NOT NULL,
            total_booking_paise BIGINT NOT NULL,
            issued_by TEXT NOT NULL,
            issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            voided_at TIMESTAMPTZ,
            void_reason TEXT,
            snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb
        );"#,
        r#"CREATE TABLE IF NOT EXISTS plant_variety_slug_redirects (
            id UUID PRIMARY KEY,
            old_slug TEXT UNIQUE NOT NULL,
            plant_variety_id UUID NOT NULL REFERENCES plant_varieties(id) ON DELETE CASCADE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS inventory_lots (
            id UUID PRIMARY KEY,
            lot_code TEXT UNIQUE NOT NULL,
            season_id UUID NOT NULL REFERENCES seasons(id) ON DELETE RESTRICT,
            plant_variety_id UUID NOT NULL REFERENCES plant_varieties(id) ON DELETE RESTRICT,
            nursery_location_id UUID NOT NULL REFERENCES nursery_locations(id) ON DELETE RESTRICT,
            initial_qty INT NOT NULL DEFAULT 0,
            available_qty INT NOT NULL DEFAULT 0,
            qc_status TEXT NOT NULL DEFAULT 'PENDING_QC',
            readiness_type TEXT NOT NULL DEFAULT 'READY_NOW',
            expected_ready_date TIMESTAMPTZ,
            notes TEXT,
            received_by TEXT NOT NULL,
            inspected_by TEXT,
            inspected_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"ALTER TABLE inventory_lots
            ADD COLUMN IF NOT EXISTS source_balance_id UUID UNIQUE;"#,
        r#"CREATE TABLE IF NOT EXISTS lot_movements (
            id UUID PRIMARY KEY,
            lot_id UUID NOT NULL REFERENCES inventory_lots(id) ON DELETE RESTRICT,
            movement_type TEXT NOT NULL,
            quantity_delta INT NOT NULL,
            old_qty INT NOT NULL,
            new_qty INT NOT NULL,
            from_location_id UUID,
            to_location_id UUID,
            booking_id UUID,
            reason TEXT NOT NULL,
            actor_id TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS booking_lot_allocations (
            id UUID PRIMARY KEY,
            booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
            booking_item_id UUID REFERENCES booking_items(id) ON DELETE RESTRICT,
            lot_id UUID NOT NULL REFERENCES inventory_lots(id) ON DELETE RESTRICT,
            quantity INT NOT NULL,
            assigned_by TEXT NOT NULL,
            assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            idempotency_key TEXT,
            UNIQUE (booking_id, lot_id)
        );"#,
        r#"ALTER TABLE booking_lot_allocations ADD COLUMN IF NOT EXISTS idempotency_key TEXT;"#,
        r#"CREATE INDEX IF NOT EXISTS idx_kg_lots_stock ON inventory_lots (season_id, plant_variety_id, nursery_location_id) WHERE qc_status = 'QC_PASSED' AND readiness_type = 'READY_NOW';"#,
        r#"CREATE INDEX IF NOT EXISTS idx_kg_allocations_lot ON booking_lot_allocations (lot_id, booking_id);"#,
        r#"CREATE INDEX IF NOT EXISTS idx_kg_items_booking ON booking_items (booking_id);"#,
        r#"CREATE INDEX IF NOT EXISTS idx_kg_ledger_booking ON financial_ledger_entries (booking_id);"#,
        r#"CREATE INDEX IF NOT EXISTS idx_kg_customer_bookings ON bookings (customer_id, created_at DESC) WHERE is_archived = false;"#,
        r#"CREATE INDEX IF NOT EXISTS idx_kg_customer_link ON customer_account_links (user_id, verified_at DESC);"#,
        r#"CREATE UNIQUE INDEX IF NOT EXISTS idx_bla_booking_idem_key ON booking_lot_allocations (booking_id, idempotency_key) WHERE idempotency_key IS NOT NULL;"#,
        r#"ALTER TABLE bookings ADD COLUMN IF NOT EXISTS scheduled_handover_date TIMESTAMPTZ;"#,
        r#"CREATE UNIQUE INDEX IF NOT EXISTS idx_users_normalized_email ON users ((LOWER(TRIM(email))));"#,
        r#"ALTER TABLE sessions ADD COLUMN IF NOT EXISTS customer_otp_verified BOOLEAN NOT NULL DEFAULT false;"#,
        r#"CREATE TABLE IF NOT EXISTS pending_customer_signups (
            id UUID PRIMARY KEY,
            email TEXT NOT NULL,
            password_hash TEXT NOT NULL,
            full_name TEXT NOT NULL,
            mobile TEXT NOT NULL,
            preferred_lang TEXT NOT NULL DEFAULT 'en',
            expires_at TIMESTAMPTZ NOT NULL,
            consumed_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE TABLE IF NOT EXISTS email_otp_challenges (
            id UUID PRIMARY KEY,
            purpose TEXT NOT NULL,
            user_id UUID REFERENCES users(id) ON DELETE CASCADE,
            pending_signup_id UUID REFERENCES pending_customer_signups(id) ON DELETE CASCADE,
            email TEXT NOT NULL,
            flow_token_hash TEXT NOT NULL,
            otp_hmac_hex TEXT NOT NULL,
            attempt_count INT NOT NULL DEFAULT 0,
            max_attempts INT NOT NULL DEFAULT 5,
            expires_at TIMESTAMPTZ NOT NULL,
            resend_available_at TIMESTAMPTZ NOT NULL,
            consumed_at TIMESTAMPTZ,
            invalidated_at TIMESTAMPTZ,
            invalidation_reason TEXT,
            account_state_fingerprint TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE INDEX IF NOT EXISTS idx_otp_challenges_lookup ON email_otp_challenges (id, purpose, expires_at);"#,
        r#"CREATE INDEX IF NOT EXISTS idx_otp_challenges_email ON email_otp_challenges (email, purpose, created_at DESC);"#,
        r#"CREATE TABLE IF NOT EXISTS otp_rate_limits (
            bucket_key TEXT PRIMARY KEY,
            window_started_at TIMESTAMPTZ NOT NULL,
            hit_count INT NOT NULL DEFAULT 0
        );"#,
        r#"CREATE TABLE IF NOT EXISTS payment_verification_emails (
            id UUID PRIMARY KEY,
            dedupe_key TEXT UNIQUE NOT NULL,
            payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE CASCADE,
            booking_id UUID NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
            recipient_email TEXT,
            email_kind TEXT NOT NULL,
            subject TEXT NOT NULL,
            body_text TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'QUEUED',
            attempts INT NOT NULL DEFAULT 0,
            last_error TEXT,
            sent_at TIMESTAMPTZ,
            next_retry_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );"#,
        r#"CREATE INDEX IF NOT EXISTS idx_pay_emails_booking ON payment_verification_emails (booking_id, created_at DESC);"#,
        // Full history includes archived orders, unlike the storefront listing.
        r#"CREATE INDEX IF NOT EXISTS idx_crm_orders ON bookings (customer_id, created_at DESC);"#,
        r#"CREATE INDEX IF NOT EXISTS idx_crm_payments ON payments (customer_id, created_at DESC);"#,
        r#"CREATE INDEX IF NOT EXISTS idx_crm_events ON booking_status_events (booking_id, created_at DESC);"#,
        r#"CREATE INDEX IF NOT EXISTS idx_crm_notifications ON notifications (recipient_id, created_at DESC);"#,
        r#"CREATE INDEX IF NOT EXISTS idx_crm_inquiries ON contact_inquiries (linked_customer_id) WHERE linked_customer_id IS NOT NULL;"#,
        r#"CREATE INDEX IF NOT EXISTS idx_crm_booking_inquiries ON contact_inquiries (linked_booking_id) WHERE linked_booking_id IS NOT NULL;"#,
        r#"CREATE INDEX IF NOT EXISTS idx_report_dates ON bookings (created_at) WHERE NOT is_archived;"#,
        r#"CREATE INDEX IF NOT EXISTS idx_report_variety ON booking_items (plant_variety_id, booking_id);"#,
        r#"CREATE INDEX IF NOT EXISTS idx_pay_emails_status ON payment_verification_emails (status, next_retry_at);"#,
    ];

    // Publish new tables only after their access controls are in place.
    let mut schema = pool.begin().await?;
    // One simple-protocol batch avoids hundreds of remote prepare/execute trips.
    // Only compile-time SQL goes into this batch. Keep RLS and grants atomic.
    let ddl = statements.join("\n");
    (&mut *schema).execute(ddl.as_str()).await?;
    // Only the server accesses these tables. Keep table names and role names static.
    let mut roles = vec!["PUBLIC"];
    for role in ["anon", "authenticated"] {
        let exists: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pg_roles WHERE rolname=$1)")
            .bind(role).fetch_one(&mut *schema).await?;
        if exists {
            roles.push(role);
        }
    }
    let mut grants = String::new();
    for table in PRIVATE_TABLES {
        grants.push_str(&format!("ALTER TABLE {table} ENABLE ROW LEVEL SECURITY;\n"));
    }
    grants.push_str(&format!(
        "REVOKE ALL PRIVILEGES ON TABLE {} FROM {}",
        PRIVATE_TABLES.join(", "), roles.join(", ")
    ));
    (&mut *schema).execute(grants.as_str()).await?;
    schema.commit().await?;

    // Reconcile legacy confirmed bookings whose net verified credit is below 10% required advance.
    let reconcile_bookings_sql = r#"
        WITH underpaid_confirmed AS (
            SELECT b.id,
                   b.booking_status::text AS old_status,
                   GREATEST(0, COALESCE((
                       SELECT SUM(CASE
                           WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                           WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                           ELSE 0
                       END)
                       FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
                   ), 0))::bigint AS net_verified
            FROM bookings b
            WHERE b.is_archived = false
              AND b.is_historical = false
              AND b.booking_status = 'CONFIRMED'
              AND b.fulfilment_status NOT IN ('DISPATCHED', 'COLLECTED', 'DELIVERED', 'COMPLETED')
              AND b.required_advance_paise > 0
              AND GREATEST(0, COALESCE((
                  SELECT SUM(CASE
                      WHEN fle.entry_type = 'VERIFIED_RECEIPT' THEN fle.amount_paise
                      WHEN fle.entry_type IN ('REFUND_COMPLETED', 'PAYMENT_REVERSAL') THEN -fle.amount_paise
                      ELSE 0
                  END)
                  FROM financial_ledger_entries fle WHERE fle.booking_id = b.id
              ), 0)) < b.required_advance_paise
        ),
        updated AS (
            UPDATE bookings b
            SET booking_status = 'AWAITING_ADVANCE'::"BookingStatus",
                payment_status = CASE
                    WHEN uc.net_verified <= 0 THEN 'UNPAID'::"PaymentStatus"
                    ELSE 'ADVANCE_PARTIALLY_PAID'::"PaymentStatus"
                END,
                confirmed_at = NULL,
                operational_hold_reason = COALESCE(b.operational_hold_reason, 'PAYMENT_REVERSED_REVIEW_REQUIRED'),
                version = b.version + 1,
                updated_at = NOW()
            FROM underpaid_confirmed uc
            WHERE b.id = uc.id
            RETURNING b.id, uc.old_status, uc.net_verified
        )
        INSERT INTO booking_status_events (id, booking_id, machine, previous_status, new_status, actor_id, reason, created_at)
        SELECT md5(u.id::text || clock_timestamp()::text)::uuid, u.id, 'BOOKING', u.old_status, 'AWAITING_ADVANCE', 'SYSTEM_RECONCILIATION',
               'Reconciled legacy confirmed booking whose net verified credit (' || u.net_verified::text || ' paise) is below required 10% advance.',
               NOW()
        FROM updated u;
    "#;
    sqlx::query(reconcile_bookings_sql).execute(pool).await?;

    // Publish canonical local-grafted-walnut URL and retain franquette-grafted-walnut redirect if renamed.
    let reconcile_slug_sql = r#"
        DO $$
        DECLARE
            v_id UUID;
        BEGIN
            SELECT id INTO v_id
            FROM plant_varieties
            WHERE slug = 'franquette-grafted-walnut'
              AND name ILIKE '%Local%Walnut%'
            LIMIT 1;

            IF v_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM plant_varieties WHERE slug = 'local-grafted-walnut') THEN
                INSERT INTO plant_variety_slug_redirects (id, old_slug, plant_variety_id, created_at)
                VALUES (md5(v_id::text || 'franquette-grafted-walnut')::uuid, 'franquette-grafted-walnut', v_id, NOW())
                ON CONFLICT (old_slug) DO NOTHING;

                UPDATE plant_varieties
                SET slug = 'local-grafted-walnut', updated_at = NOW()
                WHERE id = v_id;
            END IF;
        END $$;
    "#;
    sqlx::query(reconcile_slug_sql).execute(pool).await?;

    // Reconcile unverified legacy aggregate inventory balances (with 0 lots) into PENDING_QC lots
    // Keyed by full source_balance_id (preserving existing LEGACY-QC-000000 and avoiding prefix collisions).
    let backfill_source_balance_sql = r#"
        UPDATE inventory_lots il
        SET source_balance_id = ib.id
        FROM inventory_balances ib
        WHERE il.source_balance_id IS NULL
          AND il.lot_code LIKE 'LEGACY-QC-%'
          AND il.season_id = ib.season_id
          AND il.plant_variety_id = ib.plant_variety_id
          AND il.nursery_location_id = ib.nursery_location_id;
    "#;
    sqlx::query(backfill_source_balance_sql).execute(pool).await?;

    // NOTE: Never auto-approve un-lotted balances into QC_PASSED lots.
    // All un-lotted balances go through reconcile_legacy_stock_sql as PENDING_QC below.

    let reconcile_legacy_stock_sql = r#"
        WITH legacy_balances AS (
            SELECT ib.id AS balance_id,
                   ib.season_id,
                   ib.plant_variety_id,
                   ib.nursery_location_id,
                   GREATEST(ib.physical_qty, ib.quality_approved_qty) AS total_legacy_qty,
                   GREATEST(0, GREATEST(ib.physical_qty, ib.quality_approved_qty) - ib.reserved_qty - ib.allocated_qty) AS avail_qty
            FROM inventory_balances ib
            WHERE (ib.physical_qty > 0 OR ib.quality_approved_qty > 0)
              AND NOT EXISTS (
                  SELECT 1 FROM inventory_lots il
                  WHERE il.source_balance_id = ib.id
                     OR (
                         il.season_id = ib.season_id
                         AND il.plant_variety_id = ib.plant_variety_id
                         AND il.nursery_location_id = ib.nursery_location_id
                     )
              )
        ),
        inserted_lots AS (
            INSERT INTO inventory_lots (
                id, lot_code, source_balance_id, season_id, plant_variety_id, nursery_location_id,
                initial_qty, available_qty, qc_status, readiness_type,
                notes, received_by, created_at, updated_at
            )
            SELECT md5(lb.balance_id::text || 'legacy-lot')::uuid,
                   'LEGACY-QC-' || UPPER(SUBSTRING(md5(lb.balance_id::text), 1, 10)),
                   lb.balance_id,
                   lb.season_id,
                   lb.plant_variety_id,
                   lb.nursery_location_id,
                   lb.total_legacy_qty,
                   lb.avail_qty,
                   'PENDING_QC',
                   'READY_NOW',
                   'Reconciled from unverified legacy aggregate balance — requires physical count & QC inspection before sale/dispatch.',
                   'SYSTEM_RECONCILIATION',
                   NOW(),
                   NOW()
            FROM legacy_balances lb
            ON CONFLICT (source_balance_id) DO NOTHING
            RETURNING id, available_qty, nursery_location_id
        ),
        cleared_unverified AS (
            UPDATE inventory_balances ib
            SET quality_approved_qty = 0,
                version = ib.version + 1,
                updated_at = NOW()
            FROM legacy_balances lb
            WHERE ib.id = lb.balance_id AND ib.quality_approved_qty > 0
        )
        INSERT INTO lot_movements (id, lot_id, movement_type, quantity_delta, old_qty, new_qty, to_location_id, reason, actor_id, created_at)
        SELECT md5(il.id::text || 'legacy-mv')::uuid,
               il.id,
               'LEGACY_RECONCILIATION',
               il.available_qty,
               0,
               il.available_qty,
               il.nursery_location_id,
               'Converted unverified legacy aggregate stock to PENDING_QC lot (must pass QC before sale)',
               'SYSTEM_RECONCILIATION',
               NOW()
        FROM inserted_lots il
        ON CONFLICT (id) DO NOTHING;
    "#;
    sqlx::query(reconcile_legacy_stock_sql).execute(pool).await?;

    // Idempotent repair: ensure inventory_balances.quality_approved_qty matches actual QC_PASSED READY_NOW lots
    // (plus open lot assignments not yet dispatched), never overstating uninspected PENDING_QC stock.
    let sync_balance_qc_from_lots_sql = r#"
        WITH lot_qc_totals AS (
            SELECT ib.id AS balance_id,
                   ib.quality_approved_qty AS old_qc_qty,
                   (
                       COALESCE((
                           SELECT SUM(il.available_qty)::int
                           FROM inventory_lots il
                           WHERE il.season_id = ib.season_id
                             AND il.plant_variety_id = ib.plant_variety_id
                             AND il.nursery_location_id = ib.nursery_location_id
                             AND il.qc_status = 'QC_PASSED'
                             AND il.readiness_type = 'READY_NOW'
                             AND il.available_qty > 0
                       ), 0)
                       + COALESCE((
                           SELECT SUM(bla.quantity)::int
                           FROM booking_lot_allocations bla
                           JOIN inventory_lots il ON il.id = bla.lot_id
                           JOIN bookings b ON b.id = bla.booking_id
                           WHERE il.season_id = ib.season_id
                             AND il.plant_variety_id = ib.plant_variety_id
                             AND il.nursery_location_id = ib.nursery_location_id
                             AND il.qc_status = 'QC_PASSED'
                             AND il.readiness_type = 'READY_NOW'
                             AND b.is_archived = false
                             AND b.booking_status::text NOT IN ('CANCELLED', 'EXPIRED', 'COMPLETED')
                             AND b.fulfilment_status::text NOT IN ('DISPATCHED', 'DELIVERED', 'PICKED_UP', 'COMPLETED')
                       ), 0)
                   ) AS expected_qc_qty
            FROM inventory_balances ib
        ),
        updated_balances AS (
            UPDATE inventory_balances ib
            SET quality_approved_qty = lt.expected_qc_qty,
                version = ib.version + 1,
                updated_at = NOW()
            FROM lot_qc_totals lt
            WHERE ib.id = lt.balance_id
              AND ib.quality_approved_qty IS DISTINCT FROM lt.expected_qc_qty
            RETURNING ib.id, lt.old_qc_qty, lt.expected_qc_qty
        )
        INSERT INTO audit_logs (id, actor_id, actor_role, action, entity_type, entity_id, previous_values, new_values, reason, created_at)
        SELECT gen_random_uuid(),
               'SYSTEM_RECONCILIATION',
               'SYSTEM',
               'STOCK_QC_BALANCE_RECONCILED',
               'INVENTORY_BALANCE',
               ub.id::text,
               jsonb_build_object('qualityApprovedQty', ub.old_qc_qty),
               jsonb_build_object('qualityApprovedQty', ub.expected_qc_qty),
               'Synced Variety Balance QC Approved quantity from QC_PASSED Nursery Lots',
               NOW()
        FROM updated_balances ub;
    "#;
    sqlx::query(sync_balance_qc_from_lots_sql).execute(pool).await?;

    // Publish policy v2.0-2026 with final-booking rule & consumer exceptions (older bookings keep v1.0-2026).
    let publish_v2_policy_sql = r#"
        DO $$
        BEGIN
            IF NOT EXISTS (SELECT 1 FROM policy_versions WHERE version_code = 'UNKNOWN-NOTEBOOK') THEN
                INSERT INTO policy_versions (id, version_code, title, title_hi, content_en, content_hi, is_current, published_at)
                VALUES (
                    '00000000-0000-0000-0000-000000000000',
                    'UNKNOWN-NOTEBOOK',
                    'Historical / Offline Notebook Terms (Not Online-Accepted)',
                    'ऐतिहासिक / ऑफ़लाइन नोटबुक शर्तें',
                    'Imported from nursery paper notebook. Online policy acceptance was not recorded at original order time; staff must review terms before changes or refunds.',
                    'नर्सरी पेपर नोटबुक से आयातित। मूल ऑर्डर के समय ऑनलाइन नीति स्वीकृति दर्ज नहीं की गई थी; बदलाव या रिफंड से पहले स्टाफ समीक्षा आवश्यक है।',
                    false,
                    NOW()
                );
            END IF;
            IF NOT EXISTS (SELECT 1 FROM policy_versions WHERE version_code = 'v2.0-2026') THEN
                UPDATE policy_versions SET is_current = false WHERE is_current = true;
                INSERT INTO policy_versions (id, version_code, title, title_hi, content_en, content_hi, is_current, published_at)
                VALUES (
                    '00000000-0000-0000-0000-000000000002',
                    'v2.0-2026',
                    'Booking Confirmation, Final-Booking & Consumer Exception Policy (v2.0)',
                    'बुकिंग पुष्टि, अंतिम-बुकिंग और उपभोक्ता अपवाद नीति (v2.0)',
                    E'1. 24-Hour Unpaid Hold: Reservations without verified 10% advance expire automatically after 24 hours and reserved stock is released.\n2. 10% Advance Confirmation: Bookings confirm only after an authorized admin matches your transfer to an actual incoming bank/UPI credit.\n3. Final-Booking Rule: Once we verify your advance and confirm your booking, you cannot cancel for a change of mind or get a refund for that reason. If there is a payment problem, we cannot fulfil your booking, or you receive the wrong or damaged plants, contact Payment & Order Support. This policy does not limit your legal rights.\n4. 100% Verified Settlement Before Handover: Full 100% verified payment, QC-approved lot readiness, and separate dispatch/pickup authorization are required before handover.',
                    E'1. 24-घंटे का अवैतनिक होल्ड: सत्यापित 10% अग्रिम के बिना आरक्षण 24 घंटे बाद स्वतः समाप्त हो जाता है और आरक्षित स्टॉक जारी कर दिया जाता है।\n2. 10% अग्रिम पुष्टि: एडमिन द्वारा वास्तविक बैंक/UPI क्रेडिट से मिलान और सत्यापन के बाद ही बुकिंग की पुष्टि होती है।\n3. अंतिम-बुकिंग नियम: एक बार जब हम आपका अग्रिम सत्यापित कर लेते हैं और आपकी बुकिंग की पुष्टि हो जाती है, तो आप मन बदलने के कारण इसे रद्द नहीं कर सकते और न ही उस कारण से रिफंड प्राप्त कर सकते हैं। यदि भुगतान में कोई समस्या है, हम आपकी बुकिंग पूरी नहीं कर सकते, या आपको गलत या क्षतिग्रस्त पौधे मिलते हैं, तो भुगतान एवं ऑर्डर सहायता से संपर्क करें। यह नीति आपके कानूनी अधिकारों को सीमित नहीं करती है।\n4. हैंडओवर से पहले 100% सत्यापन: डिस्पैच या सेल्फ-पिकअप से पहले 100% सत्यापित भुगतान, QC लॉट तैयारी और अलग हैंडओवर अनुमति अनिवार्य है।',
                    true,
                    NOW()
                );
            END IF;
        END $$;
    "#;
    sqlx::query(publish_v2_policy_sql).execute(pool).await?;

    // Preserve the existing catalogue exclusion. Stock, movements and historical
    // pricing are operational records, even when a variety is no longer sold.
    let archive_seed_varieties_sql = r#"
        UPDATE plant_varieties
        SET is_active = false, updated_at = NOW()
        WHERE variety_code IN ('WAL-CHANDLER', 'WAL-LOCAL') AND is_active = true;
    "#;
    sqlx::query(archive_seed_varieties_sql).execute(pool).await?;

    // Mark active unsettled TRANSPORTER_DELIVERY bookings with no delivery quote as PENDING_QUOTE
    // without backfilling delivery_charge_paise = 0 or altering historical settled orders.
    let mark_pending_delivery_quotes_sql = r#"
        UPDATE bookings
        SET delivery_charge_status = 'PENDING_QUOTE'
        WHERE delivery_preference = 'TRANSPORTER_DELIVERY'
          AND delivery_charge_paise IS NULL
          AND delivery_charge_status = 'NOT_REQUIRED'
          AND booking_status NOT IN ('CANCELLED', 'EXPIRED', 'COMPLETED')
          AND fulfilment_status NOT IN ('DISPATCHED', 'COLLECTED', 'DELIVERED', 'COMPLETED')
          AND payment_status NOT IN ('FULLY_PAID', 'OVERPAID');
    "#;
    sqlx::query(mark_pending_delivery_quotes_sql).execute(pool).await?;

    Ok(())
}

const PRIVATE_TABLES: &[&str] = &[
    "payment_verification_emails", "pending_customer_signups", "email_otp_challenges", "otp_rate_limits",
    "users", "roles", "permissions", "user_roles", "role_permissions", "sessions",
    "email_verification_tokens", "customers", "customer_account_links", "nursery_locations",
    "plant_varieties", "plant_variety_slug_redirects", "policy_versions", "seasons", "season_prices", "inventory_balances",
    "inventory_lots", "lot_movements", "booking_lot_allocations",
    "bookings", "booking_items", "booking_status_events", "booking_documents", "inventory_reservations",
    "payments", "payment_proofs", "payment_allocations", "financial_ledger_entries",
    "refund_requests", "dispatches", "company_profiles", "payment_accounts", "audit_logs", "translation_cache", "notifications",
    "import_jobs", "historical_records", "availability_alerts", "contact_inquiries",
];

#[cfg(test)]
mod tests {
    #[test]
    fn all_bootstrap_tables_are_private() {
        let ddl = include_str!("db_init.rs").split("let statements = [").nth(1).unwrap();
        for statement in ddl.split("CREATE TABLE IF NOT EXISTS ").skip(1) {
            let table = statement.split_whitespace().next().unwrap();
            assert!(super::PRIVATE_TABLES.contains(&table), "Add {table} to PRIVATE_TABLES");
        }
    }
}
