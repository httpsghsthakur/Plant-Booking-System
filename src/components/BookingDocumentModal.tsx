import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer, X } from 'lucide-react';
import { formatInrFromPaise, formatIstDateTime } from '../lib/api';
import { BrandLogo, useCompanyProfile } from './BrandLogo';

export interface BookingDocumentRecord {
  id: string;
  documentType: 'TEMPORARY_ADVANCE_RECEIPT' | 'PERMANENT_INVOICE' | string;
  documentNumber: string;
  status: 'ACTIVE' | 'VOIDED' | string;
  amountPaise: string;
  totalBookingPaise: string;
  issuedAt: string;
  voidedAt?: string | null;
  voidReason?: string | null;
}

export interface BookingDocumentModalProps {
  doc: BookingDocumentRecord | null;
  onClose: () => void;
  bookingReference: string;
  customerName: string;
  customerMobile?: string | null;
  seasonName?: string | null;
  items: Array<{ varietyName: string; quantity: number; unitPricePaise: string; lineTotalPaise: string }>;
  netVerifiedPaise: string;
  outstandingPaise: string;
  lang?: 'en' | 'hi';
}

export function BookingDocumentModal({
  doc,
  onClose,
  bookingReference,
  customerName,
  customerMobile,
  seasonName,
  items,
  netVerifiedPaise,
  outstandingPaise,
  lang = 'en',
}: BookingDocumentModalProps) {
  const company = useCompanyProfile();

  useEffect(() => {
    if (!doc) return;
    document.body.classList.add('printing-document');
    return () => {
      document.body.classList.remove('printing-document');
    };
  }, [doc]);

  if (!doc) return null;

  const isPermanent = doc.documentType === 'PERMANENT_INVOICE';
  const isVoided = doc.status === 'VOIDED';
  const isHi = lang === 'hi';

  const title = isPermanent
    ? isHi
      ? 'स्थायी चालान (100% भुगतान पूर्ण)'
      : 'Permanent Invoice (100% Paid)'
    : isHi
      ? 'अस्थायी अग्रिम रसीद (10% बुकिंग पुष्टि)'
      : 'Temporary Advance Receipt (10% Confirmation)';

  return createPortal(
    <div className="print-document-portal fixed inset-0 z-50 bg-black/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="print-document-sheet bg-white w-full max-w-2xl rounded-2xl border border-stone-200 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-3.5 bg-[#0E3320] text-white print:hidden">
          <span className="font-bold text-sm">{title}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#C69D58] text-[#0B2618] font-bold text-xs hover:bg-[#DFC085]"
            >
              <Printer className="w-3.5 h-3.5" />
              {isHi ? 'प्रिंट / PDF सहेजें' : 'Print / Save PDF'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg hover:bg-white/10"
              aria-label="Close document"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 sm:p-8 space-y-6 print:p-2 print:space-y-3 text-sm text-[#17231C] relative">
          {isVoided && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-bold">
              VOIDED / REVERSED
              {doc.voidReason ? ` — ${doc.voidReason}` : ''}
              {doc.voidedAt ? ` (${formatIstDateTime(doc.voidedAt)})` : ''}
            </div>
          )}

          {/* Header with Admin-configured Company Logo */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-5">
            <div className="flex items-start gap-3.5">
              <BrandLogo className="w-14 h-14" />
              <div>
                <h2 className="font-display font-bold text-lg text-[#14452B]">
                  {company?.legalName || 'Kishtwar Gold Nuts LLP'}
                </h2>
                {company?.brandName && company.brandName !== company.legalName && (
                  <p className="text-xs font-semibold text-[#17231C]/75">{company.brandName}</p>
                )}
                <p className="text-xs text-[#17231C]/70 mt-1 max-w-xs">
                  {company?.address || 'Kishtwar, Jammu & Kashmir'}
                </p>
                <p className="text-xs text-[#17231C]/70">
                  {[company?.phone, company?.email].filter(Boolean).join(' · ') || 'Official Nursery Record'}
                </p>
                {company?.gstin && (
                  <p className="text-[11px] font-mono text-[#17231C]/70 mt-0.5">GSTIN: {company.gstin}</p>
                )}
              </div>
            </div>

            <div className="text-left sm:text-right">
              <span
                className={`inline-block px-3 py-1 rounded-full text-[11px] font-bold uppercase tracking-wider border ${
                  isPermanent
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {isPermanent ? 'Permanent Invoice' : 'Temporary 10% Receipt'}
              </span>
              <p className="font-mono font-bold text-sm mt-2">{doc.documentNumber}</p>
              <p className="text-xs text-[#17231C]/65">Issued: {formatIstDateTime(doc.issuedAt)}</p>
            </div>
          </div>

          {/* Booking & Customer Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F7F6F0] rounded-xl p-4 text-xs">
            <div>
              <p className="text-[#17231C]/60 font-semibold uppercase tracking-wider text-[10px]">
                {isHi ? 'ग्राहक विवरण' : 'Billed To'}
              </p>
              <p className="font-bold text-sm mt-0.5">{customerName}</p>
              {customerMobile && <p className="text-[#17231C]/75">{customerMobile}</p>}
            </div>
            <div className="sm:text-right">
              <p className="text-[#17231C]/60 font-semibold uppercase tracking-wider text-[10px]">
                {isHi ? 'बुकिंग संदर्भ' : 'Booking Reference'}
              </p>
              <p className="font-mono font-bold text-sm mt-0.5">{bookingReference}</p>
              {seasonName && <p className="text-[#17231C]/75">{seasonName}</p>}
            </div>
          </div>

          {/* Line Items */}
          <div className="overflow-x-auto border border-stone-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-stone-50 text-[#17231C]/70 border-b border-stone-200">
                <tr>
                  <th className="text-left px-3.5 py-2.5 font-semibold">{isHi ? 'पौधे की किस्म' : 'Plant Variety'}</th>
                  <th className="text-right px-3.5 py-2.5 font-semibold">{isHi ? 'मात्रा' : 'Qty'}</th>
                  <th className="text-right px-3.5 py-2.5 font-semibold">{isHi ? 'दर' : 'Unit Price'}</th>
                  <th className="text-right px-3.5 py-2.5 font-semibold">{isHi ? 'राशि' : 'Amount'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {items.map((it, idx) => (
                  <tr key={idx}>
                    <td className="px-3.5 py-2.5 font-medium">{it.varietyName}</td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums">{it.quantity}</td>
                    <td className="px-3.5 py-2.5 text-right tabular-nums">{formatInrFromPaise(it.unitPricePaise)}</td>
                    <td className="px-3.5 py-2.5 text-right font-semibold tabular-nums">
                      {formatInrFromPaise(it.lineTotalPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Totals */}
          <div className="flex justify-end">
            <div className="w-full sm:w-72 space-y-1.5 text-xs bg-[#F7F6F0] rounded-xl p-4">
              <div className="flex justify-between">
                <span className="text-[#17231C]/70">{isHi ? 'कुल बुकिंग राशि' : 'Total Booking Value'}</span>
                <span className="font-semibold tabular-nums">{formatInrFromPaise(doc.totalBookingPaise)}</span>
              </div>
              <div className="flex justify-between text-emerald-800 font-bold">
                <span>{isHi ? 'सत्यापित प्राप्त राशि' : 'Net Verified Credited'}</span>
                <span className="tabular-nums">{formatInrFromPaise(netVerifiedPaise)}</span>
              </div>
              <div className="flex justify-between border-t border-stone-200 pt-1.5 font-bold">
                <span>{isHi ? 'शेष देय राशि' : 'Remaining Balance Due'}</span>
                <span className="tabular-nums">{formatInrFromPaise(outstandingPaise)}</span>
              </div>
            </div>
          </div>

          {/* Explicit Document Notice */}
          <div className="p-3.5 rounded-xl border border-stone-200 bg-stone-50 text-[11px] text-[#17231C]/75 leading-relaxed">
            {isPermanent ? (
              isHi ? (
                <p>
                  यह 100% सत्यापित भुगतान के बाद जारी किया गया <strong>स्थायी चालान</strong> है। पौधों की हैंडओवर/डिस्पैच पात्रता लॉट आवंटन और QC तैयारी पर निर्भर करती है।
                </p>
              ) : (
                <p>
                  This is the <strong>Permanent Invoice</strong> issued upon 100% verified payment settlement. Physical handover remains subject to lot allocation and QC readiness.
                </p>
              )
            ) : isHi ? (
              <p>
                यह एडमिन द्वारा 10%+ अग्रिम भुगतान सत्यापित करने के बाद जारी की गई <strong>अस्थायी अग्रिम रसीद</strong> है। डिस्पैच या सेल्फ-पिकअप से पहले 100% भुगतान सत्यापन और पौधे की QC तैयारी अनिवार्य है; 100% भुगतान पर स्थायी चालान जारी किया जाएगा।
              </p>
            ) : (
              <p>
                This is a <strong>Temporary Advance Receipt</strong> generated only after admin verification of your 10%+ advance transfer. Full 100% verified payment and plant QC readiness are mandatory before dispatch or pickup; your Permanent Invoice will be issued upon 100% settlement.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
