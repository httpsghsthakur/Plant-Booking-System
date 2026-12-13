import { copy } from '../i18n/copy';
import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, ExternalLink, QrCode, Smartphone } from 'lucide-react';
import { formatInrFromPaise } from '../lib/api';

export interface PaymentAccountInfo {
  id?: string;
  label?: string | null;
  upiId?: string | null;
  bankName?: string | null;
  accountName?: string | null;
  accountNumber?: string | null;
  ifscCode?: string | null;
}

interface UpiPaymentDetailsCardProps {
  account?: PaymentAccountInfo | null;
  amountPaise?: bigint | string | number | null;
  bookingReference?: string | null;
  title?: string;
  compact?: boolean;
}

function toPaiseBigInt(val: bigint | string | number | null | undefined): bigint {
  if (val === null || val === undefined) return 0n;
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number') return BigInt(Math.round(val));
  try {
    return BigInt(val);
  } catch {
    return 0n;
  }
}

export function UpiPaymentDetailsCard({
  account,
  amountPaise,
  bookingReference,
  title = 'Official Payment Account & UPI QR',
  compact = false,
}: UpiPaymentDetailsCardProps) {
  const [qrFailed, setQrFailed] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copiedField, setCopiedField] = useState<string>('');

  const paise = toPaiseBigInt(amountPaise);
  const amountInrStr = useMemo(() => {
    if (paise <= 0n) return '';
    const whole = paise / 100n;
    const rem = paise % 100n;
    return rem === 0n ? `${whole}` : `${whole}.${rem.toString().padStart(2, '0')}`;
  }, [paise]);

  // Development seed accounts are instructions for staff, never payment destinations.
  const configured = account?.upiId !== 'kgnuts.configure@upi' && account?.accountNumber !== 'CONFIGURE-IN-ADMIN';
  const upiId = configured ? account?.upiId?.trim() || '' : '';
  const payeeName = account?.accountName?.trim() || 'Kishtwar Gold Nuts LLP';
  const txNote = bookingReference ? `KG Nuts Booking ${bookingReference}` : 'Kishtwar Gold Nuts Plant Booking';

  const upiQuery = useMemo(() => {
    if (!upiId) return '';
    const p = new URLSearchParams();
    p.set('pa', upiId);
    p.set('pn', payeeName);
    p.set('cu', 'INR');
    if (amountInrStr) p.set('am', amountInrStr);
    p.set('tn', txNote);
    return p.toString();
  }, [upiId, payeeName, amountInrStr, txNote]);

  const standardUpiUri = upiQuery ? `upi://pay?${upiQuery}` : '';

  useEffect(() => {
    let active = true;
    if (!standardUpiUri) {
      setQrDataUrl('');
      return;
    }
    setQrFailed(false);
    QRCode.toDataURL(standardUpiUri, {
      width: compact ? 168 : 210,
      margin: 2,
      color: { dark: '#0B2618', light: '#FFFFFF' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) {
          setQrDataUrl('');
          setQrFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [standardUpiUri, compact]);

  const copyText = async (field: string, text?: string | null) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      setTimeout(() => setCopiedField((prev) => (prev === field ? '' : prev)), 1800);
    } catch {
      // Clipboard may be blocked in non-HTTPS contexts
    }
  };

  if (!account || !configured) {
    return (
      <div className="border border-amber-300 bg-amber-50 rounded-xl p-4 text-xs text-amber-900">
        {copy(
          'Official UPI / bank account details have not been configured by the admin yet. Please check Settings → Payment Accounts or contact the nursery.',
          'आधिकारिक यूपीआई या बैंक खाता उपलब्ध नहीं है। भुगतान से पहले नर्सरी से संपर्क करें।',
        )}
      </div>
    );
  }

  const upiApps = upiQuery
    ? [
        { name: 'Google Pay', href: `tez://upi/pay?${upiQuery}`, badge: 'GPay' },
        { name: 'PhonePe', href: `phonepe://pay?${upiQuery}`, badge: 'PhonePe' },
        { name: 'Paytm', href: `paytmmp://pay?${upiQuery}`, badge: 'Paytm' },
        { name: 'BHIM UPI', href: `bhim://upi/pay?${upiQuery}`, badge: 'BHIM' },
        { name: 'Other UPI Apps', href: `upi://pay?${upiQuery}`, badge: 'Amazon / Any UPI' },
      ]
    : [];

  return (
    <div className="border border-[#C5A46B] bg-[#FBF9F2] rounded-2xl p-4 sm:p-5 space-y-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5DEC9] pb-2.5">
        <div>
          <p className="font-bold text-[#14452B] flex items-center gap-1.5">
            <QrCode className="w-4 h-4 text-[#8C6A2E]" />
            <span>{title}</span>
          </p>
          {account.label && <p className="text-xs text-[#17231C]/70">{account.label}</p>}
        </div>
        {paise > 0n && (
          <span className="px-2.5 py-1 rounded-full bg-[#14452B] text-white text-xs font-bold tabular-nums">
            {copy('Pay', 'भुगतान करें')} {formatInrFromPaise(paise)}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-4 items-center">
        {upiId ? (
          <div className="flex flex-col items-center bg-white border border-[#E2DDD0] rounded-xl p-3 shadow-xs">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`UPI QR for ${upiId}`}
                className={compact ? 'w-36 h-36 object-contain' : 'w-44 h-44 object-contain'}
              />
            ) : (
              <div className="w-36 h-36 flex items-center justify-center text-xs text-[#17231C]/50">
                {qrFailed
                  ? copy('Use the UPI ID below', 'नीचे दी गई यूपीआई आईडी उपयोग करें')
                  : copy('Generating QR...', 'क्यूआर बन रहा है…')}
              </div>
            )}
            <span className="text-[11px] font-semibold text-[#14452B] mt-1.5">
              {copy('Scan with any UPI App', 'किसी भी यूपीआई ऐप से स्कैन करें')}
            </span>
          </div>
        ) : (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
            {copy(
              'UPI ID not configured yet — use bank transfer details.',
              'यूपीआई आईडी उपलब्ध नहीं है। बैंक ट्रांसफ़र का उपयोग करें।',
            )}
          </div>
        )}

        <div className="space-y-2 text-xs">
          {upiId && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-stone-200 rounded-lg px-3 py-2">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[#17231C]/60 font-semibold">
                  {copy('Official UPI ID', 'आधिकारिक यूपीआई आईडी')}
                </p>
                <p className="font-mono font-bold text-sm text-[#14452B]">{upiId}</p>
              </div>
              <button
                type="button"
                onClick={() => copyText('upi', upiId)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F6F4EC] border border-stone-300 font-semibold hover:bg-stone-200"
              >
                {copiedField === 'upi' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-700" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedField === 'upi' ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}

          <div className="bg-white border border-stone-200 rounded-lg p-3 space-y-1">
            <p className="text-[10px] uppercase tracking-wider text-[#17231C]/60 font-semibold">
              {copy('Bank Transfer Details (NEFT / RTGS / IMPS)', 'बैंक ट्रांसफ़र विवरण (NEFT / RTGS / IMPS)')}
            </p>
            {account.bankName && (
              <p>
                {copy('Bank:', 'बैंक')} <strong className="text-[#17231C]">{account.bankName}</strong>
              </p>
            )}
            {account.accountName && (
              <p>
                {copy('Account Name:', 'खाताधारक')}{' '}
                <strong className="text-[#17231C]">{account.accountName}</strong>
              </p>
            )}
            {account.accountNumber && (
              <div className="flex items-center justify-between gap-2">
                <p>
                  {copy('Account No:', 'खाता संख्या')}{' '}
                  <span className="font-mono font-bold">{account.accountNumber}</span>
                </p>
                <button
                  type="button"
                  onClick={() => copyText('acc', account.accountNumber)}
                  className="text-[11px] font-semibold text-[#14452B] hover:underline"
                >
                  {copiedField === 'acc' ? 'Copied!' : 'Copy'}
                </button>
              </div>
            )}
            {account.ifscCode && (
              <div className="flex items-center justify-between gap-2">
                <p>
                  {copy('IFSC:', 'IFSC')} <span className="font-mono font-bold">{account.ifscCode}</span>
                </p>
                <button
                  type="button"
                  onClick={() => copyText('ifsc', account.ifscCode)}
                  className="text-[11px] font-semibold text-[#14452B] hover:underline"
                >
                  {copiedField === 'ifsc' ? 'Copied!' : 'Copy'}
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {upiApps.length > 0 && (
        <div className="pt-2 border-t border-[#E5DEC9] space-y-2">
          <p className="text-xs font-bold text-[#14452B] flex items-center gap-1.5">
            <Smartphone className="w-3.5 h-3.5" />
            <span>
              {copy('Open UPI App (Auto-fills UPI ID', 'यूपीआई ऐप खोलें (आईडी')} {upiId}
              {amountInrStr ? ` & ₹${amountInrStr}` : ''})
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            {upiApps.map((app) => (
              <a
                key={app.name}
                href={app.href}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#14452B]/25 text-xs font-bold text-[#14452B] hover:bg-[#14452B] hover:text-white transition-colors shadow-2xs"
              >
                <span>{app.name}</span>
                <ExternalLink className="w-3 h-3 opacity-75" />
              </a>
            ))}
          </div>
          <p className="text-[11px] text-[#17231C]/65">
            {copy(
              "On mobile, tapping any UPI app opens it with the admin's UPI ID pre-filled. On desktop, scan the QR code above and save your UTR / Transaction Reference for the next step.",
              'मोबाइल पर ऐप खोलने से नर्सरी की यूपीआई आईडी स्वतः भर जाएगी। कंप्यूटर पर क्यूआर स्कैन करें। अगले चरण के लिए यूटीआर सुरक्षित रखें।',
            )}
          </p>
        </div>
      )}
    </div>
  );
}
