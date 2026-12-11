import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer, ShieldCheck, X } from 'lucide-react';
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

export interface DocumentPaymentLine {
  publicReference: string;
  paymentMethod?: string | null;
  transactionReference?: string | null;
  amountPaise: string;
  paymentDate?: string | null;
}

export interface BookingDocumentModalProps {
  doc: BookingDocumentRecord | null;
  onClose: () => void;
  bookingReference: string;
  customerName: string;
  customerMobile?: string | null;
  customerEmail?: string | null;
  seasonName?: string | null;
  dispatchWindow?: string | null;
  deliveryPreference?: string | null;
  requiredAdvancePaise?: string | null;
  subtotalPaise?: string | null;
  deliveryChargePaise?: string | null;
  packedWeightKg?: string | null;
  items: Array<{ varietyName: string; quantity: number; unitPricePaise: string; lineTotalPaise: string }>;
  verifiedPayments?: DocumentPaymentLine[];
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
  customerEmail,
  seasonName,
  dispatchWindow,
  deliveryPreference,
  requiredAdvancePaise,
  subtotalPaise,
  deliveryChargePaise,
  packedWeightKg,
  items,
  verifiedPayments = [],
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
  const totalPlants = items.reduce((s, it) => s + Number(it.quantity || 0), 0);

  const title = isPermanent
    ? isHi
      ? 'स्थायी चालान (100% भुगतान पूर्ण)'
      : 'Permanent Invoice (100% Paid)'
    : isHi
      ? 'अस्थायी अग्रिम रसीद (10% बुकिंग पुष्टि)'
      : 'Temporary Advance Receipt (10% Confirmation)';

  const deliveryLabel =
    deliveryPreference === 'SELF_PICKUP'
      ? isHi
        ? 'नर्सरी सेल्फ-पिकअप'
        : 'Nursery Self-Pickup'
      : deliveryPreference === 'TRANSPORTER_DELIVERY'
        ? isHi
          ? 'ट्रांसपोर्टर डिलीवरी'
          : 'Transporter Delivery'
        : null;

  return createPortal(
    <div className="print-document-portal fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 overflow-y-auto">
      <div className="print-document-sheet bg-white w-full max-w-3xl rounded-2xl border border-stone-200 shadow-2xl overflow-hidden">
        {/* Screen-only toolbar */}
        <div className="flex items-center justify-between px-5 py-3 bg-[#0E3320] text-white print:hidden">
          <span className="font-bold text-sm">{title}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#C69D58] text-[#0B2618] font-bold text-xs hover:bg-[#DFC085]"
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

        {/* Top gold/forest accent rule */}
        <div className="h-1.5 bg-gradient-to-r from-[#0E3320] via-[#C69D58] to-[#0E3320]" />

        <div className="p-5 sm:p-7 space-y-4 print:p-2 print:space-y-2.5 text-xs text-[#17231C] relative">
          {isVoided && (
            <div className="p-2.5 rounded-xl bg-red-50 border border-red-300 text-red-900 text-xs font-bold">
              VOIDED / REVERSED
              {doc.voidReason ? ` — ${doc.voidReason}` : ''}
              {doc.voidedAt ? ` (${formatIstDateTime(doc.voidedAt)})` : ''}
            </div>
          )}

          {/* Letterhead */}
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-stone-200 pb-4 print:pb-2.5">
            <div className="flex items-start gap-3.5">
              <BrandLogo className="w-14 h-14 print:w-12 print:h-12" />
              <div>
                <h2 className="font-display font-bold text-lg sm:text-xl text-[#14452B] leading-tight">
                  {company?.legalName || 'Kishtwar Gold Nuts LLP'}
                </h2>
                {company?.brandName && company.brandName !== company.legalName && (
                  <p className="text-[11px] font-semibold text-[#8C6A2E]">{company.brandName}</p>
                )}
                <p className="text-[11px] text-[#17231C]/75 mt-1 max-w-xs leading-snug">
                  {company?.address || 'Kishtwar, Jammu & Kashmir'}
                </p>
                <p className="text-[11px] text-[#17231C]/75">
                  {[company?.phone, company?.email].filter(Boolean).join(' · ') || 'Official Nursery Document'}
                </p>
                <div className="flex flex-wrap gap-x-3 text-[10px] font-mono text-[#17231C]/70 mt-0.5">
                  {company?.gstin && <span>GSTIN: {company.gstin}</span>}
                  {company?.llpin && <span>LLPIN: {company.llpin}</span>}
                </div>
              </div>
            </div>

            <div className="text-left sm:text-right bg-[#F7F6F0] border border-[#E2DDD0] rounded-xl px-4 py-2.5 min-w-[210px]">
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${
                  isPermanent
                    ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                    : 'bg-amber-100 text-amber-900 border-amber-300'
                }`}
              >
                <ShieldCheck className="w-3 h-3" />
                {isPermanent ? 'Permanent Invoice' : 'Temporary 10% Receipt'}
              </span>
              <p className="font-mono font-extrabold text-sm text-[#14452B] mt-1.5">{doc.documentNumber}</p>
              <p className="text-[11px] text-[#17231C]/70">Issued: {formatIstDateTime(doc.issuedAt)}</p>
              <p className="text-[11px] font-semibold text-[#17231C]/85 mt-0.5">
                Status:{' '}
                <span className={isVoided ? 'text-red-700' : isPermanent ? 'text-emerald-800' : 'text-amber-800'}>
                  {isVoided ? 'Voided' : isPermanent ? '100% Paid in Full' : '10%+ Advance Verified'}
                </span>
              </p>
            </div>
          </div>

          {/* Parties & Order Details */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#F7F6F0] border border-[#E5DEC9] rounded-xl p-3.5 print:p-2.5">
            <div className="space-y-0.5">
              <p className="text-[#17231C]/60 font-bold uppercase tracking-wider text-[10px]">
                {isHi ? 'ग्राहक / उत्पादक विवरण' : 'Billed To / Grower'}
              </p>
              <p className="font-bold text-sm text-[#14452B]">{customerName}</p>
              {customerMobile && <p className="text-[11px] text-[#17231C]/80">Mobile: {customerMobile}</p>}
              {customerEmail && <p className="text-[11px] text-[#17231C]/80">Email: {customerEmail}</p>}
              {deliveryLabel && (
                <p className="text-[11px] text-[#17231C]/80">
                  Fulfilment Mode: <strong>{deliveryLabel}</strong>
                </p>
              )}
            </div>

            <div className="sm:text-right space-y-0.5">
              <p className="text-[#17231C]/60 font-bold uppercase tracking-wider text-[10px]">
                {isHi ? 'बुकिंग और सीज़न विवरण' : 'Booking & Season Details'}
              </p>
              <p className="font-mono font-bold text-sm text-[#14452B]">{bookingReference}</p>
              {seasonName && <p className="text-[11px] text-[#17231C]/80">Season: {seasonName}</p>}
              {dispatchWindow && (
                <p className="text-[11px] text-[#17231C]/80">Expected Dispatch: {dispatchWindow}</p>
              )}
              <p className="text-[11px] text-[#17231C]/80">
                Total Plants Reserved: <strong>{totalPlants.toLocaleString('en-IN')}</strong>
              </p>
            </div>
          </div>

          {/* Line Items Table */}
          <div className="overflow-x-auto border border-stone-200 rounded-xl">
            <table className="w-full text-xs">
              <thead className="bg-[#0E3320] text-white text-[11px]">
                <tr>
                  <th className="text-left px-3 py-2 font-semibold w-8">#</th>
                  <th className="text-left px-3 py-2 font-semibold">{isHi ? 'पौधे की किस्म' : 'Plant Variety & Specification'}</th>
                  <th className="text-right px-3 py-2 font-semibold">{isHi ? 'मात्रा' : 'Qty'}</th>
                  <th className="text-right px-3 py-2 font-semibold">{isHi ? 'दर / पौधा' : 'Rate / Plant'}</th>
                  <th className="text-right px-3 py-2 font-semibold">{isHi ? 'कुल राशि' : 'Line Total'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {items.map((it, idx) => (
                  <tr key={idx} className="bg-white">
                    <td className="px-3 py-2 text-[#17231C]/60 tabular-nums">{idx + 1}</td>
                    <td className="px-3 py-2 font-semibold text-[#17231C]">{it.varietyName}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{it.quantity.toLocaleString('en-IN')}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatInrFromPaise(it.unitPricePaise)}</td>
                    <td className="px-3 py-2 text-right font-bold tabular-nums">
                      {formatInrFromPaise(it.lineTotalPaise)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Verified Payment Ledger + Financial Summary Side-by-Side */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_270px] gap-3 items-start">
            <div className="border border-stone-200 rounded-xl overflow-hidden">
              <div className="bg-stone-50 px-3 py-1.5 border-b border-stone-200 text-[10px] font-bold uppercase tracking-wider text-[#14452B]">
                {isHi ? 'सत्यापित भुगतान विवरण' : 'Verified Payment Receipts Applied'}
              </div>
              {verifiedPayments.length === 0 ? (
                <p className="p-3 text-[11px] text-[#17231C]/65">
                  Verified credit applied via official nursery ledger ({formatInrFromPaise(netVerifiedPaise)}).
                </p>
              ) : (
                <table className="w-full text-[11px]">
                  <thead className="bg-stone-50/60 text-[#17231C]/65 border-b border-stone-100">
                    <tr>
                      <th className="text-left px-2.5 py-1.5 font-semibold">Pay Ref / Method</th>
                      <th className="text-left px-2.5 py-1.5 font-semibold">UTR / Bank Ref</th>
                      <th className="text-right px-2.5 py-1.5 font-semibold">Verified</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {verifiedPayments.map((vp, i) => (
                      <tr key={i}>
                        <td className="px-2.5 py-1.5">
                          <span className="font-mono font-semibold">{vp.publicReference}</span>
                          {vp.paymentMethod && <span className="text-[#17231C]/60"> · {vp.paymentMethod}</span>}
                        </td>
                        <td className="px-2.5 py-1.5 font-mono text-[#17231C]/80">
                          {vp.transactionReference || '—'}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-bold text-emerald-800 tabular-nums">
                          {formatInrFromPaise(vp.amountPaise)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="space-y-1.5 text-xs bg-[#F7F6F0] border border-[#E5DEC9] rounded-xl p-3.5">
              {isPermanent && subtotalPaise && (
                <div className="flex justify-between text-[11px] text-[#17231C]/75">
                  <span>{isHi ? 'पौधों का उप-योग' : 'Plant Subtotal'}</span>
                  <span className="tabular-nums">{formatInrFromPaise(subtotalPaise)}</span>
                </div>
              )}
              {isPermanent && deliveryChargePaise != null && (
                <div className="flex justify-between text-[11px] text-[#17231C]/75">
                  <span>
                    {isHi ? 'डिलीवरी शुल्क' : 'Delivery Charge'}
                    {packedWeightKg ? ` (${packedWeightKg} kg)` : ''}
                  </span>
                  <span className="tabular-nums">{formatInrFromPaise(deliveryChargePaise)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-[#17231C]/75">{isHi ? 'कुल बुकिंग राशि' : 'Total Order Value'}</span>
                <span className="font-semibold tabular-nums">{formatInrFromPaise(doc.totalBookingPaise)}</span>
              </div>
              {requiredAdvancePaise && BigInt(requiredAdvancePaise) > 0n && (
                <div className="flex justify-between text-[11px] text-[#17231C]/65">
                  <span>{isHi ? 'न्यूनतम 10% अग्रिम' : 'Min. 10% Advance Required'}</span>
                  <span className="tabular-nums">{formatInrFromPaise(requiredAdvancePaise)}</span>
                </div>
              )}
              <div className="flex justify-between text-emerald-800 font-bold pt-1 border-t border-stone-200">
                <span>{isHi ? 'सत्यापित प्राप्त राशि' : 'Net Verified Credited'}</span>
                <span className="tabular-nums">{formatInrFromPaise(netVerifiedPaise)}</span>
              </div>
              <div className="flex justify-between border-t border-stone-300 pt-1.5 font-extrabold text-sm text-[#14452B]">
                <span>{isHi ? 'शेष देय राशि' : 'Balance Due'}</span>
                <span className="tabular-nums">{formatInrFromPaise(outstandingPaise)}</span>
              </div>
            </div>
          </div>

          {/* Terms & Signatory */}
          <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px] gap-3 items-end pt-2 border-t border-stone-200">
            <div className="p-2.5 rounded-lg border border-stone-200 bg-stone-50 text-[10px] text-[#17231C]/75 leading-relaxed">
              {isPermanent ? (
                isHi ? (
                  <p>
                    यह 100% सत्यापित भुगतान के बाद जारी किया गया <strong>स्थायी चालान</strong> है। पौधों की हैंडओवर/डिस्पैच पात्रता लॉट आवंटन और QC तैयारी पर निर्भर करती है।
                  </p>
                ) : (
                  <p>
                    <strong>Permanent Invoice:</strong> Issued upon 100% verified settlement. Physical plant handover remains subject to nursery lot allocation, QC approval, and dispatch/pickup authorization.
                  </p>
                )
              ) : isHi ? (
                <p>
                  यह एडमिन द्वारा 10%+ अग्रिम भुगतान सत्यापित करने के बाद जारी की गई <strong>अस्थायी अग्रिम रसीद</strong> है। डिस्पैच से पहले 100% भुगतान और QC तैयारी अनिवार्य है; 100% भुगतान पर स्थायी चालान जारी किया जाएगा।
                </p>
              ) : (
                <p>
                  <strong>Temporary Advance Receipt:</strong> Generated only after admin verification of your 10%+ advance transfer. Full 100% verified payment and plant QC readiness are mandatory before handover; your Permanent Invoice will be issued upon 100% settlement.
                </p>
              )}
              <p className="mt-1 text-[#17231C]/55">
                Computer-generated official record · {company?.legalName || 'Kishtwar Gold Nuts LLP'}
                {(company?.supportPhone || company?.supportEmail) && (
                  <> · Support: {[company?.supportPhone, company?.supportEmail].filter(Boolean).join(' / ')}</>
                )}
              </p>
            </div>

            <div className="text-center border border-dashed border-stone-300 rounded-lg p-2.5 text-[10px] text-[#17231C]/65">
              <p className="font-semibold text-[#14452B]">Authorized Signatory</p>
              <p className="mt-3 text-[9px] text-[#17231C]/50">
                {company?.legalName || 'Kishtwar Gold Nuts LLP'}
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
