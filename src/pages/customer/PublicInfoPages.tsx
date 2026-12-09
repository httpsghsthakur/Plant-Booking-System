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

  useEffect(() => {
    apiFetch<typeof company>('/company').then(setCompany);
  }, []);

  const rawEmail = company?.profile?.email?.trim() ?? '';
  const rawPhone = company?.profile?.phone?.trim() ?? '';
  const hasRealEmail = Boolean(rawEmail) && !rawEmail.toLowerCase().includes('admin settings');
  const hasRealPhone = Boolean(rawPhone) && !rawPhone.toLowerCase().includes('admin settings');

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
      <div className="kgn-card rounded-2xl p-6 sm:p-8 space-y-4">
        <h1 className="font-display text-2xl font-bold text-[#123B26]">Contact Kishtwar Gold Nuts LLP</h1>
        <div className="space-y-2 text-sm text-[#17231C]/85">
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
                Official email support is being updated — please check your Booking Portal for order inquiries.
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
                Official phone support is being updated — please check your Booking Portal for order inquiries.
              </span>
            )}
          </p>
        </div>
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
