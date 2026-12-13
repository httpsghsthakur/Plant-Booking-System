import { copy } from '../../i18n/copy';
import { Retry } from '../../components/Feedback';
import React, { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../../lib/api';
import { PaymentHelpCard } from '../../components/PaymentHelpCard';

export function PoliciesPage() {
  const { i18n } = useTranslation();
  const [failed, setFailed] = useState(false);
  const [policy, setPolicy] = useState<{
    versionCode: string;
    title: string;
    titleHi: string;
    contentEn: string;
    contentHi: string;
  } | null>(null);

  useEffect(() => {
    apiFetch<typeof policy>('/policies/current')
      .then(setPolicy)
      .catch(() => setFailed(true));
  }, []);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="kgn-card rounded-2xl p-6 sm:p-8 space-y-4">
        <h1 className="font-display text-2xl font-bold text-[#123B26]">
          {policy
            ? i18n.language === 'hi'
              ? policy.titleHi
              : policy.title
            : copy('Company Policies', 'कंपनी की नीतियाँ')}
        </h1>
        {failed && <Retry />}
        {policy && (
          <>
            <p className="text-xs font-semibold text-[#5C3D24]">
              {copy('Policy Version:', 'नीति संस्करण')} {policy.versionCode}
            </p>
            <div className="whitespace-pre-line text-sm leading-relaxed text-[#17231C]/85">
              {i18n.language === 'hi' ? policy.contentHi : policy.contentEn}
            </div>
          </>
        )}
      </div>

      <div className="kgn-card rounded-2xl p-6 sm:p-8 space-y-3">
        <h2 className="font-display text-xl font-bold text-[#123B26]">
          {i18n.language === 'hi' ? 'अंतिम-बुकिंग नियम और उपभोक्ता अपवाद' : 'Final-Booking Rule & Consumer Exceptions'}
        </h2>
        <p className="text-sm text-[#17231C]/85 leading-relaxed">
          {i18n.language === 'hi'
            ? 'एक बार जब हम आपका अग्रिम सत्यापित कर लेते हैं और आपकी बुकिंग की पुष्टि हो जाती है, तो आप मन बदलने के कारण इसे रद्द नहीं कर सकते और न ही उस कारण से रिफंड प्राप्त कर सकते हैं। यदि भुगतान में कोई समस्या है, हम आपकी बुकिंग पूरी नहीं कर सकते, या आपको गलत या क्षतिग्रस्त पौधे मिलते हैं, तो भुगतान एवं ऑर्डर सहायता से संपर्क करें। यह नीति आपके कानूनी अधिकारों को सीमित नहीं करती है।'
            : 'Once we verify your advance and confirm your booking, you cannot cancel for a change of mind or get a refund for that reason. If there is a payment problem, we cannot fulfil your booking, or you receive the wrong or damaged plants, contact Payment & Order Support. This policy does not limit your legal rights.'}
        </p>
        <ol className="list-decimal pl-5 space-y-2 text-sm text-[#17231C]/85 leading-relaxed">
          <li>
            <strong>{copy('Unpaid 24-Hour Hold Expiry:', '24 घंटे के आरक्षण की समाप्ति')}</strong>{' '}
            {copy(
              'Reservations without verified 10% advance expire after 24 hours and release stock. Late credits go to manual review without guaranteeing stock.',
              '10% अग्रिम सत्यापित न होने पर 24 घंटे बाद आरक्षण समाप्त होता है। देर से मिले भुगतान की समीक्षा होगी। पौधों की उपलब्धता की गारंटी नहीं है।',
            )}
          </li>
          <li>
            <strong>
              {copy(
                'Nursery Non-Fulfilment or Wrong / Damaged Plants:',
                'आपूर्ति न होने या गलत या क्षतिग्रस्त पौधे मिलने पर',
              )}
            </strong>{' '}
            {copy(
              'Contact Payment & Order Support. Verified non-fulfilment or nonconforming plant cases are reviewed separately; damaged plants are never auto-restocked as sellable inventory.',
              'भुगतान और ऑर्डर सहायता से संपर्क करें। इन मामलों की अलग समीक्षा होती है। क्षतिग्रस्त पौधे स्वतः बिक्री के लिए वापस नहीं रखे जाते।',
            )}
          </li>
          <li>
            <strong>{copy('Duplicate, Excess, or Unmatched Payment:', 'दोहरा, अतिरिक्त या बेमेल भुगतान')}</strong>{' '}
            {copy(
              'Submit a support exception with your UTR and payment date so our team can reconcile bank/UPI records.',
              'बैंक या यूपीआई से मिलान के लिए यूटीआर और भुगतान की तारीख के साथ अनुरोध भेजें।',
            )}
          </li>
        </ol>
      </div>
      <PaymentHelpCard />
    </div>
  );
}

export function ContactPage() {
  useTranslation();
  const location = useLocation();
  const routeState = (location.state as { topic?: string; bookingReference?: string } | null) ?? null;
  const [company, setCompany] = useState<{
    profile: {
      legalName: string;
      email: string;
      phone: string;
      address: string;
      supportPhone?: string | null;
      supportEmail?: string | null;
      supportHoursIst?: string | null;
      grievanceOfficerName?: string | null;
      grievanceContact?: string | null;
    } | null;
  } | null>(null);
  const [form, setForm] = useState({
    fullName: '',
    mobile: '',
    email: '',
    inquiryCategory: routeState?.topic || 'GENERAL',
    bookingReference: routeState?.bookingReference || '',
    paymentReference: '',
    amountInr: '',
    paymentDate: '',
    subject:
      routeState?.topic === 'UNMATCHED_PAYMENT'
        ? 'Paid Without Booking / Unmatched Payment'
        : routeState?.topic === 'PAYMENT_EXCEPTION'
          ? 'Payment & Order Support Exception'
          : 'Plant Pre-Booking & Variety Inquiry',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    apiFetch<typeof company>('/company')
      .then(setCompany)
      .catch(() => setCompany(null));
  }, []);

  const rawEmail = (company?.profile?.supportEmail || company?.profile?.email || '').trim();
  const rawPhone = (company?.profile?.supportPhone || company?.profile?.phone || '').trim();
  const hasRealEmail = Boolean(rawEmail) && !rawEmail.toLowerCase().includes('admin settings');
  const hasRealPhone = Boolean(rawPhone) && !rawPhone.toLowerCase().includes('admin settings');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setErr('');
    setSubmittedRef(null);
    try {
      const res = await apiFetch<{ publicReference: string }>('/contact', {
        method: 'POST',
        body: JSON.stringify(form),
      });
      setSubmittedRef(res.publicReference);
      setForm({
        fullName: '',
        mobile: '',
        email: '',
        inquiryCategory: 'GENERAL',
        bookingReference: '',
        paymentReference: '',
        amountInr: '',
        paymentDate: '',
        subject: 'Plant Pre-Booking & Variety Inquiry',
        message: '',
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not send inquiry. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      <div className="lg:col-span-5 kgn-card rounded-2xl p-6 sm:p-8 space-y-4">
        <h1 className="font-display text-2xl font-bold text-[#123B26]">
          {copy('Contact Kishtwar Gold Nuts LLP', 'किश्तवाड़ गोल्ड नट्स एलएलपी से संपर्क करें')}
        </h1>
        <p className="text-xs text-[#17231C]/70 leading-relaxed">
          {copy(
            'Reach out for walnut plant availability, bulk orchard orders, rootstock guidance, or existing booking support.',
            'पौधों की उपलब्धता, थोक ऑर्डर, मूलवृंत या मौजूदा बुकिंग के बारे में पूछें।',
          )}
        </p>
        <div className="space-y-3 text-sm text-[#17231C]/85 pt-2 border-t border-[#E5E0D3]">
          <p>
            <strong>{copy('Entity:', 'संस्था')}</strong> {company?.profile?.legalName ?? 'Kishtwar Gold Nuts LLP'}
          </p>
          <p>
            <strong>{copy('Nursery Address:', 'नर्सरी का पता')}</strong>{' '}
            {company?.profile?.address ?? 'Kishtwar, Jammu & Kashmir 182204, India'}
          </p>
          <p>
            <strong>{copy('Email:', 'ईमेल')}</strong>{' '}
            {hasRealEmail ? (
              <a href={`mailto:${rawEmail}`} className="text-[#123B26] font-semibold underline">
                {rawEmail}
              </a>
            ) : (
              <span className="text-[#17231C]/65">
                {copy(
                  'Official email support is being updated — use the inquiry form or your Booking Portal.',
                  'ईमेल उपलब्ध नहीं है। फ़ॉर्म या बुकिंग पोर्टल का उपयोग करें।',
                )}
              </span>
            )}
          </p>
          <p>
            <strong>{copy('Phone:', 'फ़ोन')}</strong>{' '}
            {hasRealPhone ? (
              <a href={`tel:${rawPhone}`} className="text-[#123B26] font-semibold underline tabular-nums">
                {rawPhone}
              </a>
            ) : (
              <span className="text-[#17231C]/65">
                {copy(
                  'Official phone support is being updated — use the inquiry form or your Booking Portal.',
                  'फ़ोन उपलब्ध नहीं है। फ़ॉर्म या बुकिंग पोर्टल का उपयोग करें।',
                )}
              </span>
            )}
          </p>
          {company?.profile?.supportHoursIst && (
            <p>
              <strong>{copy('Support Hours (IST):', 'सहायता का समय (भारतीय समय)')}</strong>{' '}
              {company.profile.supportHoursIst}
            </p>
          )}
          {(company?.profile?.grievanceOfficerName || company?.profile?.grievanceContact) && (
            <p>
              <strong>{copy('Grievance Contact:', 'शिकायत संपर्क')}</strong>{' '}
              {[company.profile.grievanceOfficerName, company.profile.grievanceContact]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
        </div>
        <PaymentHelpCard compact />
      </div>

      <div className="lg:col-span-7 kgn-card rounded-2xl p-6 sm:p-8 space-y-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[#123B26]">{copy('Send an Inquiry', 'पूछताछ भेजें')}</h2>
          <p className="text-xs text-[#17231C]/70 mt-0.5">
            {copy(
              'Our nursery team in Kishtwar will review your message and respond on your phone or email.',
              'हमारी टीम आपके संदेश की समीक्षा करके फ़ोन या ईमेल से जवाब देगी।',
            )}
          </p>
        </div>

        {submittedRef && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
            {copy('Inquiry received! Reference:', 'अनुरोध मिला। संदर्भ')}{' '}
            <span className="font-mono font-bold">{submittedRef}</span>
          </div>
        )}
        {err && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold"
          >
            {err}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="contact-name"
                className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
              >
                {copy('Full Name', 'पूरा नाम')}
              </label>
              <input
                id="contact-name"
                type="text"
                autoComplete="name"
                required
                value={form.fullName}
                onChange={(e) => setForm((f) => ({ ...f, fullName: e.target.value }))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
              />
            </div>
            <div>
              <label
                htmlFor="contact-mobile"
                className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
              >
                {copy('Mobile Number', 'मोबाइल नंबर')}
              </label>
              <input
                id="contact-mobile"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                required
                value={form.mobile}
                onChange={(e) => setForm((f) => ({ ...f, mobile: e.target.value }))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm tabular-nums focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="contact-email"
                className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
              >
                {copy('Email (Optional)', 'ईमेल (वैकल्पिक)')}
              </label>
              <input
                id="contact-email"
                type="email"
                autoComplete="email"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
              />
            </div>
            <div>
              <label
                htmlFor="contact-subject"
                className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
              >
                {copy('Support Category', 'सहायता का विषय')}
              </label>
              <select
                id="contact-subject"
                value={form.inquiryCategory}
                onChange={(e) => {
                  const cat = e.target.value;
                  const subjMap: Record<string, string> = {
                    GENERAL: 'Plant Pre-Booking & Variety Inquiry',
                    PAYMENT_EXCEPTION: 'Payment & Order Support Exception',
                    UNMATCHED_PAYMENT: 'Paid Without Booking / Unmatched Payment',
                    DAMAGED_PLANTS: 'Wrong or Damaged Plants Complaint',
                    NON_FULFILMENT: 'Nursery Supply / Fulfilment Issue',
                  };
                  setForm((f) => ({ ...f, inquiryCategory: cat, subject: subjMap[cat] || f.subject }));
                }}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
              >
                <option value="GENERAL">{copy('General / Pre-Booking Inquiry', 'सामान्य / प्री-बुकिंग')}</option>
                <option value="UNMATCHED_PAYMENT">
                  {copy("Paid But Don't Have a Booking", 'भुगतान किया लेकिन बुकिंग नहीं मिली')}
                </option>
                <option value="PAYMENT_EXCEPTION">
                  {copy('Payment / Duplicate / Reversal Issue', 'भुगतान, दोहरी राशि या वापसी')}
                </option>
                <option value="DAMAGED_PLANTS">
                  {copy('Wrong or Damaged Plants Received', 'गलत या क्षतिग्रस्त पौधे')}
                </option>
                <option value="NON_FULFILMENT">
                  {copy('Nursery Supply / Fulfilment Issue', 'नर्सरी से आपूर्ति में समस्या')}
                </option>
              </select>
            </div>
          </div>

          {form.inquiryCategory !== 'GENERAL' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0]">
              <div>
                <label htmlFor="publicinfopages-1" className="block font-bold text-[#17231C]/70 mb-1">
                  {copy('Booking Reference (Optional)', 'बुकिंग संदर्भ (वैकल्पिक)')}
                </label>
                <input
                  id="publicinfopages-1"
                  type="text"
                  placeholder="KGN-BK-..."
                  value={form.bookingReference}
                  onChange={(e) => setForm((f) => ({ ...f, bookingReference: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#D4CEC0] text-xs"
                />
              </div>
              <div>
                <label htmlFor="publicinfopages-2" className="block font-bold text-[#17231C]/70 mb-1">
                  {copy('Payment Ref / UTR (Optional)', 'भुगतान संदर्भ / यूटीआर (वैकल्पिक)')}
                </label>
                <input
                  id="publicinfopages-2"
                  type="text"
                  placeholder="UTR / Bank Reference"
                  value={form.paymentReference}
                  onChange={(e) => setForm((f) => ({ ...f, paymentReference: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#D4CEC0] text-xs"
                />
              </div>
              <div>
                <label htmlFor="publicinfopages-3" className="block font-bold text-[#17231C]/70 mb-1">
                  {copy('Amount Paid ₹ (Optional)', 'भुगतान राशि ₹ (वैकल्पिक)')}
                </label>
                <input
                  id="publicinfopages-3"
                  type="text"
                  placeholder="e.g. 2000"
                  value={form.amountInr}
                  onChange={(e) => setForm((f) => ({ ...f, amountInr: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#D4CEC0] text-xs"
                />
              </div>
              <div>
                <label htmlFor="publicinfopages-4" className="block font-bold text-[#17231C]/70 mb-1">
                  {copy('Payment Date (Optional)', 'भुगतान की तारीख (वैकल्पिक)')}
                </label>
                <input
                  id="publicinfopages-4"
                  type="date"
                  value={form.paymentDate}
                  onChange={(e) => setForm((f) => ({ ...f, paymentDate: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#D4CEC0] text-xs"
                />
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="contact-message"
              className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5"
            >
              {copy('Message', 'संदेश')}
            </label>
            <textarea
              id="contact-message"
              required
              rows={4}
              placeholder="Write your question, preferred variety, quantity, or booking reference..."
              value={form.message}
              onChange={(e) => setForm((f) => ({ ...f, message: e.target.value }))}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-6 py-2.5 rounded-xl bg-[#123B26] text-white text-xs sm:text-sm font-bold hover:bg-[#0B2618] disabled:opacity-60 transition-colors"
            >
              {submitting ? copy('Sending...', 'भेज रहे हैं…') : copy('Send Inquiry', 'पूछताछ भेजें')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function VerifyDocumentPage() {
  useTranslation();
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<{
    authentic?: boolean;
    documentNumber: string;
    documentType: string;
    issuedAt: string;
    version: number;
    bookingReference: string | null;
  } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token) return;
    apiFetch<NonNullable<typeof info>>(`/verify-document/${token}`)
      .then(setInfo)
      .catch((e) => setError(e instanceof Error ? e.message : 'Invalid token'));
  }, [token]);

  return (
    <div className="max-w-lg mx-auto px-4 py-14">
      <div className="bg-white rounded-2xl border border-[#214B35]/15 p-6 space-y-3">
        <h1 className="text-xl font-bold text-[#214B35]">
          {copy('Document Authenticity Verification', 'दस्तावेज़ सत्यापन')}
        </h1>
        {error && <p className="text-sm text-red-700">{error}</p>}
        {info && (info.authentic === false || !info.documentNumber) && (
          <p role="alert">{copy('Document could not be verified.', 'दस्तावेज़ सत्यापित नहीं हुआ।')}</p>
        )}
        {info?.documentNumber && info.authentic !== false && (
          <div className="text-sm space-y-1.5">
            <p className="text-emerald-800 font-semibold">
              {copy('Authentic Document Verified', 'दस्तावेज़ की प्रामाणिकता सत्यापित है')}
            </p>
            <p>
              {copy('Document No:', 'दस्तावेज़ संख्या')} <span className="font-mono">{info.documentNumber}</span>
            </p>
            <p>
              {copy('Type:', 'प्रकार')} {info.documentType}
            </p>
            <p>
              {copy('Version:', 'संस्करण')} {info.version}
            </p>
            {info.bookingReference && (
              <p>
                {copy('Booking Ref:', 'बुकिंग संदर्भ')} {info.bookingReference}
              </p>
            )}
            <p>
              {copy('Issued At:', 'जारी करने की तारीख')} {new Date(info.issuedAt).toLocaleDateString('en-IN')}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
