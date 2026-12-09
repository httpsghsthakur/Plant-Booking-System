import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { apiFetch } from '../../lib/api';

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
        <h2 className="font-display text-xl font-bold text-[#123B26]">Cancellation &amp; Refund Procedure</h2>
        <ol className="list-decimal pl-5 space-y-2 text-sm text-[#17231C]/85 leading-relaxed">
          <li>
            <strong>Unpaid Reservations:</strong> Unpaid reservations automatically expire after 24 hours and reserved stock is released.
          </li>
          <li>
            <strong>Requesting Cancellation:</strong> Sign in to your Booking Portal, open the booking detail page, and submit a cancellation request with your reason.
          </li>
          <li>
            <strong>Review &amp; Refund Decision:</strong> Nursery administration reviews the cancellation request against verified payments and plant allocation status, then records the approved refund or reversal decision in the ledger.
          </li>
        </ol>
      </div>
    </div>
  );
}

export function ContactPage() {
  const [company, setCompany] = useState<{
    profile: { legalName: string; email: string; phone: string; address: string } | null;
  } | null>(null);
  const [form, setForm] = useState({
    fullName: '',
    mobile: '',
    email: '',
    subject: 'Plant Pre-Booking & Variety Inquiry',
    message: '',
  });
  const [submitting, setSubmitting] = useState(false);
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    apiFetch<typeof company>('/company').then(setCompany);
  }, []);

  const rawEmail = company?.profile?.email?.trim() ?? '';
  const rawPhone = company?.profile?.phone?.trim() ?? '';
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
        </div>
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
                Topic
              </label>
              <select
                id="contact-subject"
                value={form.subject}
                onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#F6F3EA] border border-[#D4CEC0] text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#123B26]"
              >
                <option value="Plant Pre-Booking & Variety Inquiry">Plant Pre-Booking &amp; Variety Inquiry</option>
                <option value="Bulk / Commercial Orchard Order">Bulk / Commercial Orchard Order</option>
                <option value="Payment Verification Support">Payment Verification Support</option>
                <option value="Dispatch / Self-Pickup Question">Dispatch / Self-Pickup Question</option>
                <option value="Other">Other</option>
              </select>
            </div>
          </div>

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
