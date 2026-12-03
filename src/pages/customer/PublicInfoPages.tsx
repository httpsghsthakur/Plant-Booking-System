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
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
      <div className="bg-white rounded-2xl border border-[#214B35]/15 p-6 sm:p-8 space-y-4">
        <h1 className="text-2xl font-bold text-[#214B35]">
          {policy ? (i18n.language === 'hi' ? policy.titleHi : policy.title) : 'Company Policies'}
        </h1>
        {policy && (
          <>
            <p className="text-xs text-[#17231C]/60">Policy Version: {policy.versionCode}</p>
            <div className="whitespace-pre-line text-sm leading-relaxed text-[#17231C]/85">
              {i18n.language === 'hi' ? policy.contentHi : policy.contentEn}
            </div>
          </>
        )}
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

  return (
    <div className="max-w-3xl mx-auto px-4 sm:px-6 py-10">
      <div className="bg-white rounded-2xl border border-[#214B35]/15 p-6 sm:p-8 space-y-3">
        <h1 className="text-2xl font-bold text-[#214B35]">Contact Kishtwar Gold Nuts LLP</h1>
        <p className="text-sm"><strong>Entity:</strong> {company?.profile?.legalName ?? 'Kishtwar Gold Nuts LLP'}</p>
        <p className="text-sm"><strong>Address:</strong> {company?.profile?.address ?? 'Kishtwar, Jammu & Kashmir 182204, India'}</p>
        <p className="text-sm"><strong>Email:</strong> {company?.profile?.email ?? 'Configured in Admin Settings'}</p>
        <p className="text-sm"><strong>Phone:</strong> {company?.profile?.phone ?? 'Configured in Admin Settings'}</p>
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
