import React, { useEffect, useState } from 'react';
import { apiFetch, invalidateApiCache } from '../lib/api';

export interface CompanyProfileData {
  legalName?: string | null;
  brandName?: string | null;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  addressHi?:string|null;
  gstin?: string | null;
  llpin?: string | null;
  logoUrl?: string | null;
  tagline?: string | null;
  taglineHi?: string | null;
  supportPhone?: string | null;
  supportEmail?: string | null;
  supportHoursIst?: string | null;
  grievanceOfficerName?: string | null;
  grievanceContact?: string | null;
}

let cachedProfile: CompanyProfileData | null = null;
let inflightPromise: Promise<CompanyProfileData | null> | null = null;
const COMPANY_UPDATED_EVENT = 'kg-company-updated';

async function loadCompanyProfile(force = false): Promise<CompanyProfileData | null> {
  if (!force && cachedProfile) return cachedProfile;
  if (!force && inflightPromise) return inflightPromise;
  if (force) invalidateApiCache('/company');
  inflightPromise = apiFetch<{ profile?: CompanyProfileData | null }>('/company', force ? { cache: 'no-store' } : {})
    .then((res) => {
      cachedProfile = res?.profile ?? null;
      return cachedProfile;
    })
    .catch(() => cachedProfile)
    .finally(() => {
      inflightPromise = null;
    });
  return inflightPromise;
}

export async function refreshCompanyProfile() {
  const next = await loadCompanyProfile(true);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(COMPANY_UPDATED_EVENT, { detail: next }));
  }
  return next;
}

export function useCompanyProfile(): CompanyProfileData | null {
  const [profile, setProfile] = useState<CompanyProfileData | null>(cachedProfile);

  useEffect(() => {
    let mounted = true;
    loadCompanyProfile(false).then((p) => {
      if (mounted && p) setProfile(p);
    });
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<CompanyProfileData | null>).detail;
      if (mounted) setProfile(detail ?? cachedProfile);
    };
    window.addEventListener(COMPANY_UPDATED_EVENT, onUpdate);
    return () => {
      mounted = false;
      window.removeEventListener(COMPANY_UPDATED_EVENT, onUpdate);
    };
  }, []);

  return profile;
}

export function FallbackCrest({ className = 'w-9 h-9' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" fill="none" className={className} aria-hidden="true">
      <rect width="40" height="40" rx="10" fill="url(#kgCrestGrad)" />
      <rect x="1" y="1" width="38" height="38" rx="9" stroke="#DFC085" strokeOpacity="0.45" />
      <path
        d="M20 8.5C15.5 11.2 12.5 15.8 12.5 21C12.5 25.8 15.8 29.8 20 31.2C24.2 29.8 27.5 25.8 27.5 21C27.5 15.8 24.5 11.2 20 8.5Z"
        fill="#0E3320"
        stroke="#DFC085"
        strokeWidth="1.4"
      />
      <path d="M20 11.5V29.5" stroke="#DFC085" strokeWidth="1.2" strokeLinecap="round" />
      <path
        d="M20 16.5C17.8 17.5 16.3 19.3 15.8 21.5M20 20.5C22.2 21.5 23.7 23.3 24.2 25.5"
        stroke="#C69D58"
        strokeWidth="1.15"
        strokeLinecap="round"
      />
      <defs>
        <linearGradient id="kgCrestGrad" x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop stopColor="#DFC085" />
          <stop offset="1" stopColor="#B88E46" />
        </linearGradient>
      </defs>
    </svg>
  );
}

export function BrandLogo({
  className = 'w-9 h-9',
  roundedClass = 'rounded-xl',
}: {
  className?: string;
  roundedClass?: string;
}) {
  const profile = useCompanyProfile();
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [profile?.logoUrl]);

  if (profile?.logoUrl && !imgFailed) {
    return (
      <img
        src={profile.logoUrl}
        alt={profile.brandName || 'Kishtwar Gold Nuts LLP'}
        onError={() => setImgFailed(true)}
        className={`${className} ${roundedClass} object-contain bg-white/95 p-0.5 border border-[#DFC085]/50 shadow-xs shrink-0`}
      />
    );
  }

  return <FallbackCrest className={className} />;
}
