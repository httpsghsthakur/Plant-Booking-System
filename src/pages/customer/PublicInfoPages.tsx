import React, { useEffect, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../../lib/api';
import { PaymentHelpCard } from '../../components/PaymentHelpCard';

export function PoliciesPage() {
  const { i18n } = useTranslation();
  const [policy, setPolicy] = useState<{
    versionCode: string;
    title: string;
    titleHi: string;
    contentEn: string;
    contentHi: string;
  } | null>(null);

  useEffect(() => {
    apiFetch<typeof policy>('/policies/current').then(setPolicy);
  }, []);

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10 space-y-6">
      <div className="kgn-card rounded-2xl p-6 sm:p-8 space-y-4">
        <h1 className="font-display text-2xl font-bold text-[#123B26]">
          {policy ? (i18n.language === 'hi' ? policy.titleHi : policy.title) : 'Company Policies'}
        </h1>
        {policy && (
          <>
            <p className="text-xs font-semibold text-[#5C3D24]">Policy Version: {policy.versionCode}</p>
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
            <strong>Unpaid 24-Hour Hold Expiry:</strong> Reservations without verified 10% advance expire after 24 hours and release stock. Late credits go to manual review without guaranteeing stock.
          </li>
          <li>
            <strong>Nursery Non-Fulfilment or Wrong / Damaged Plants:</strong> Contact Payment &amp; Order Support. Verified non-fulfilment or nonconforming plant cases are reviewed separately; damaged plants are never auto-restocked as sellable inventory.
          </li>
          <li>
            <strong>Duplicate, Excess, or Unmatched Payment:</strong> Submit a support exception with your UTR and payment date so our team can reconcile bank/UPI records.
          </li>
        </ol>
      </div>
      <PaymentHelpCard />
    </div>
  );
}

export function ContactPage() {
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
    apiFetch<typeof company>('/company').then(setCompany);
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
        <h1 className="font-display text-2xl font-bold text-[#123B26]">Contact Kishtwar Gold Nuts LLP</h1>
        <p className="text-xs text-[#17231C]/70 leading-relaxed">
          Reach out for walnut plant availability, bulk orchard orders, rootstock guidance, or existing booking support.
        </p>
        <div className="space-y-3 text-sm text-[#17231C]/85 pt-2 border-t border-[#E5E0D3]">
          <p>
            <strong>Entity:</strong> {company?.profile?.legalName ?? 'Kishtwar Gold Nuts LLP'}
          </p>
          <p>
            <strong>Nursery Address:</strong>{' '}
            {company?.profile?.address ?? 'Kishtwar, Jammu & Kashmir 182204, India'}
          </p>
          <p>
            <strong>Email:</strong>{' '}
            {hasRealEmail ? (
              <a href={`mailto:${rawEmail}`} className="text-[#123B26] font-semibold underline">
                {rawEmail}
              </a>
            ) : (
              <span className="text-[#17231C]/65">
                Official email support is being updated — use the inquiry form or your Booking Portal.
              </span>
            )}
          </p>
          <p>
            <strong>Phone:</strong>{' '}
            {hasRealPhone ? (
              <a href={`tel:${rawPhone}`} className="text-[#123B26] font-semibold underline tabular-nums">
                {rawPhone}
              </a>
            ) : (
              <span className="text-[#17231C]/65">
                Official phone support is being updated — use the inquiry form or your Booking Portal.
              </span>
            )}
          </p>
          {company?.profile?.supportHoursIst && (
            <p>
              <strong>Support Hours (IST):</strong> {company.profile.supportHoursIst}
            </p>
          )}
          {(company?.profile?.grievanceOfficerName || company?.profile?.grievanceContact) && (
            <p>
              <strong>Grievance Contact:</strong>{' '}
              {[company.profile.grievanceOfficerName, company.profile.grievanceContact].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
        <PaymentHelpCard compact />
      </div>

      <div className="lg:col-span-7 kgn-card rounded-2xl p-6 sm:p-8 space-y-4">
        <div>
          <h2 className="font-display text-xl font-bold text-[#123B26]">Send an Inquiry</h2>
          <p className="text-xs text-[#17231C]/70 mt-0.5">
            Our nursery team in Kishtwar will review your message and respond on your phone or email.
          </p>
        </div>

        {submittedRef && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
            Inquiry received! Reference: <span className="font-mono font-bold">{submittedRef}</span>
          </div>
        )}
        {err && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold">
            {err}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="contact-name" className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
                Full Name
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
              <label htmlFor="contact-mobile" className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
                Mobile Number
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
              <label htmlFor="contact-email" className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
                Email (Optional)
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
              <label htmlFor="contact-subject" className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
                Support Category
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
                <option value="GENERAL">General / Pre-Booking Inquiry</option>
                <option value="UNMATCHED_PAYMENT">Paid But Don&apos;t Have a Booking</option>
                <option value="PAYMENT_EXCEPTION">Payment / Duplicate / Reversal Issue</option>
                <option value="DAMAGED_PLANTS">Wrong or Damaged Plants Received</option>
                <option value="NON_FULFILMENT">Nursery Supply / Fulfilment Issue</option>
              </select>
            </div>
          </div>

          {form.inquiryCategory !== 'GENERAL' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0]">
              <div>
                <label className="block font-bold text-[#17231C]/70 mb-1">Booking Reference (Optional)</label>
                <input
                  type="text"
                  placeholder="KGN-BK-..."
                  value={form.bookingReference}
                  onChange={(e) => setForm((f) => ({ ...f, bookingReference: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#D4CEC0] text-xs"
                />
              </div>
              <div>
                <label className="block font-bold text-[#17231C]/70 mb-1">Payment Ref / UTR (Optional)</label>
                <input
                  type="text"
                  placeholder="UTR / Bank Reference"
                  value={form.paymentReference}
                  onChange={(e) => setForm((f) => ({ ...f, paymentReference: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#D4CEC0] text-xs"
                />
              </div>
              <div>
                <label className="block font-bold text-[#17231C]/70 mb-1">Amount Paid ₹ (Optional)</label>
                <input
                  type="text"
                  placeholder="e.g. 2000"
                  value={form.amountInr}
                  onChange={(e) => setForm((f) => ({ ...f, amountInr: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#D4CEC0] text-xs"
                />
              </div>
              <div>
                <label className="block font-bold text-[#17231C]/70 mb-1">Payment Date (Optional)</label>
                <input
                  type="date"
                  value={form.paymentDate}
                  onChange={(e) => setForm((f) => ({ ...f, paymentDate: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-white border border-[#D4CEC0] text-xs"
                />
              </div>
            </div>
          )}

          <div>
            <label htmlFor="contact-message" className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1.5">
              Message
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
              {submitting ? 'Sending...' : 'Send Inquiry'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function VerifyDocumentPage() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<{
    authentic: boolean;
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
        <h1 className="text-xl font-bold text-[#214B35]">Document Authenticity Verification</h1>
        {error && <p className="text-sm text-red-700">{error}</p>}
        {info && (
          <div className="text-sm space-y-1.5">
            <p className="text-emerald-800 font-semibold">Authentic Document Verified</p>
            <p>Document No: <span className="font-mono">{info.documentNumber}</span></p>
            <p>Type: {info.documentType}</p>
            <p>Version: {info.version}</p>
            {info.bookingReference && <p>Booking Ref: {info.bookingReference}</p>}
            <p>Issued At: {new Date(info.issuedAt).toLocaleDateString('en-IN')}</p>
          </div>
        )}
      </div>
    </div>
  );
}
