import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { HelpCircle, Mail, Phone, ShieldAlert } from 'lucide-react';
import { useCompanyProfile } from './BrandLogo';

interface PaymentHelpCardProps {
  bookingReference?: string | null;
  compact?: boolean;
}

export function PaymentHelpCard({ bookingReference, compact = false }: PaymentHelpCardProps) {
  const { i18n } = useTranslation();
  const company = useCompanyProfile();
  const isHi = i18n.language === 'hi';

  const phone = (company?.supportPhone || company?.phone || '').trim();
  const email = (company?.supportEmail || company?.email || '').trim();
  const validPhone = phone && !phone.toLowerCase().includes('admin settings') ? phone : '';
  const validEmail = email && !email.toLowerCase().includes('admin settings') ? email : '';
  const hours = (company?.supportHoursIst || '').trim() || 'Mon–Sat, 9:30 AM – 6:00 PM IST';
  const grievanceOfficer = (company?.grievanceOfficerName || '').trim();
  const grievanceContact = (company?.grievanceContact || '').trim();

  return (
    <div
      className={`rounded-2xl border border-[#D4E2D8] bg-[#F5F7F5] text-xs text-[#17231C]/85 space-y-2.5 ${
        compact ? 'p-3.5' : 'p-4 sm:p-5'
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-bold text-sm text-[#14452B] flex items-center gap-1.5">
          <HelpCircle className="w-4 h-4 shrink-0" />
          <span>{isHi ? 'भुगतान और ऑर्डर सहायता' : 'Payment & Order Support'}</span>
        </p>
        <span className="text-[11px] font-medium text-[#17231C]/65">{hours}</span>
      </div>

      <div className="flex flex-wrap gap-2">
        {validPhone ? (
          <a
            href={`tel:${validPhone}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#14452B]/25 text-[#14452B] font-bold hover:bg-[#14452B] hover:text-white transition-colors"
          >
            <Phone className="w-3.5 h-3.5" />
            <span>{validPhone}</span>
          </a>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-stone-200 text-[#17231C]/65">
            <Phone className="w-3.5 h-3.5" />
            <span>{isHi ? 'सहायता फ़ोन सेटिंग्स में कॉन्फ़िगर किया जा रहा है' : 'Support phone being configured in Settings'}</span>
          </span>
        )}

        {validEmail ? (
          <a
            href={`mailto:${validEmail}`}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#14452B]/25 text-[#14452B] font-bold hover:bg-[#14452B] hover:text-white transition-colors"
          >
            <Mail className="w-3.5 h-3.5" />
            <span>{validEmail}</span>
          </a>
        ) : (
          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-stone-200 text-[#17231C]/65">
            <Mail className="w-3.5 h-3.5" />
            <span>{isHi ? 'सहायता ईमेल सेटिंग्स में कॉन्फ़िगर किया जा रहा है' : 'Support email being configured in Settings'}</span>
          </span>
        )}

        <Link
          to="/contact"
          state={{
            topic: bookingReference ? 'PAYMENT_EXCEPTION' : 'UNMATCHED_PAYMENT',
            bookingReference: bookingReference || '',
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#14452B] text-white font-bold hover:bg-[#0B2618] transition-colors"
        >
          <span>
            {bookingReference
              ? isHi
                ? 'भुगतान / ऑर्डर समस्या रिपोर्ट करें →'
                : 'Report Payment / Order Issue →'
              : isHi
                ? 'भुगतान कर दिया पर बुकिंग नहीं है? →'
                : "Paid but don't have a booking? →"}
          </span>
        </Link>
      </div>

      {(grievanceOfficer || grievanceContact) && (
        <p className="text-[11px] text-[#17231C]/75">
          <strong>{isHi ? 'शिकायत अधिकारी:' : 'Grievance Contact:'}</strong>{' '}
          {[grievanceOfficer, grievanceContact].filter(Boolean).join(' · ')}
        </p>
      )}

      <p className="text-[11px] text-[#17231C]/70 flex items-start gap-1.5">
        <ShieldAlert className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
        <span>
          {isHi
            ? 'हम कभी भी OTP, UPI PIN, पासवर्ड, कार्ड विवरण या पूरा बैंक स्टेटमेंट नहीं मांगते। सहायता टिकट बनाना बुकिंग या धन सत्यापन नहीं है।'
            : 'We never request OTP, UPI PIN, password, card details, or full bank statements. Submitting a support inquiry is neither a booking nor verification of funds.'}
        </span>
      </p>
    </div>
  );
}
