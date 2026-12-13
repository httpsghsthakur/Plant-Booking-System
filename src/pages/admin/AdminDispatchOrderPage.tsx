import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Clock,
  MapPin,
  PackageCheck,
  Printer,
  Truck,
} from 'lucide-react';
import { apiFetch, formatInrFromPaise, formatIstDate, formatIstDateTime } from '../../lib/api';
import { Modal } from '../../components/Modal';

interface DispatchOrderResponse {
  order: {
    id: string;
    publicReference: string;
    customerName: string;
    customerMobile: string;
    deliveryPreference: 'SELF_PICKUP' | 'TRANSPORTER_DELIVERY';
    deliveryAddress: Record<string, unknown> | null;
    items: Array<{ plantVarietyId: string; varietyName: string; quantity: number }>;
    totalQuantity: number;
    subtotalPaise: string;
    deliveryChargePaise: string | null;
    deliveryChargeStatus: string;
    totalPaise: string;
    netVerifiedPaise: string;
    scheduledDate?: string | null;
    seasonName: string;
    seasonDispatchStatus: string;
    nurseryLocationId?: string | null;
  };
  eligibility: {
    bucket: string;
    eligible: boolean;
    isDone: boolean;
    outstandingPaise: number | null;
    checklist: {
      paymentVerified: boolean;
      deliveryQuotePending: boolean;
      deliveryQuoteIncluded: boolean;
      lotsAssigned: boolean;
      plantsPrepared: boolean;
      dispatchOpen: boolean;
    };
    primaryBlockerEn: string | null;
    primaryBlockerHi: string | null;
    otherBlockersEn: string[];
    otherBlockersHi: string[];
    nextAction: {
      code: string;
      labelEn: string;
      labelHi: string;
      route: string;
      permitted: boolean;
    };
  };
  assignedLots: Array<{
    lotId: string;
    lotCode: string;
    qcStatus: string;
    locationName: string;
    varietyName: string;
    quantity: number;
  }>;
  suggestedLots: Array<{
    id: string;
    lotCode: string;
    availableQty: number;
    qcStatus: string;
    nurseryLocationId: string;
    locationName: string;
    varietyId: string;
    varietyName: string;
  }>;
  dispatches: Array<{
    id: string;
    publicReference: string;
    deliveryMethod: string;
    dispatchDate: string;
    vehicleNumber?: string | null;
    trackingReference?: string | null;
    carrierName?: string | null;
    trackingVersion: number;
    recordedBy: string;
  }>;
  permissions: {
    canDispatch: boolean;
    canVerifyPayment: boolean;
    canManageInventory: boolean;
    canManageSettings: boolean;
  };
  details: {
    bookingStatus: string;
    fulfilmentStatus: string;
    operationalHoldReason?: string | null;
    ledgerEntries: Array<{
      id: string;
      entryType: string;
      amountPaise: string;
      sourceReference?: string | null;
      recordedAt: string;
    }>;
    auditLogs: Array<{
      id: string;
      action: string;
      actorRole?: string;
      reason?: string | null;
      createdAt: string;
    }>;
  };
}

type Tracking = { carrierName: string; trackingReference: string; trackingVersion: number };

function ShipmentTracking({ shipment, bookingId, editable, onSaved }: {
  shipment: DispatchOrderResponse['dispatches'][number];
  bookingId: string;
  editable: boolean;
  onSaved: (details: Tracking) => void;
}) {
  const { i18n } = useTranslation();
  const hi = i18n.language === 'hi';
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [carrier, setCarrier] = useState(shipment.carrierName ?? '');
  const [number, setNumber] = useState(shipment.trackingReference ?? '');

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !carrier.trim() || !number.trim()) return;
    setBusy(true);
    setError('');
    try {
      const details = await apiFetch<Tracking>(
        `/admin/dispatch/${bookingId}/shipments/${shipment.id}/tracking`,
        {
          method: 'POST',
          body: JSON.stringify({
            carrierName: carrier.trim(),
            trackingReference: number.trim(),
            trackingVersion: shipment.trackingVersion,
          }),
        },
      );
      onSaved(details);
      setSaved(true);
      setEditing(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : hi ? 'ट्रैकिंग सहेजी नहीं गई।' : 'Could not save tracking.');
    } finally {
      setBusy(false);
    }
  }

  const action = 'rounded-xl bg-[#14452B] px-4 py-2.5 font-bold text-white disabled:opacity-50';
  const field = 'block mt-1 w-full min-w-0 rounded-lg border border-stone-300 bg-white p-2.5 font-medium';
  return (
    <div className="w-full min-w-0 border-t border-emerald-200 pt-3 space-y-2">
      {editing ? (
        <form onSubmit={save} className="space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="min-w-0 font-semibold">
              {hi ? 'कूरियर या परिवहन कंपनी' : 'Courier or transport company'}
              <input className={field} required maxLength={120} disabled={busy} value={carrier}
                onChange={e => setCarrier(e.target.value)} />
            </label>
            <label className="min-w-0 font-semibold">
              {hi ? 'ट्रैकिंग नंबर या बिल्टी नंबर' : 'Tracking number / AWB / LR'}
              <input className={field} required maxLength={100} disabled={busy} value={number}
                spellCheck={false} onChange={e => setNumber(e.target.value)} />
            </label>
          </div>
          <p>{hi ? 'यह जानकारी ग्राहक के बुकिंग विवरण में दिखेगी।' : 'These details will appear in the customer’s booking.'}</p>
          {error && <p role="alert" className="text-red-800">{error}</p>}
          <button className={action} disabled={busy || !carrier.trim() || !number.trim()}>
            {busy ? (hi ? 'सहेज रहे हैं…' : 'Saving…') : (hi ? 'ट्रैकिंग सहेजें' : 'Save tracking')}
          </button>
          <button type="button" className="px-4 py-2 font-semibold" disabled={busy} onClick={() => setEditing(false)}>
            {hi ? 'रद्द करें' : 'Cancel'}
          </button>
        </form>
      ) : (
        <>
          {shipment.carrierName && <p className="break-all">{hi ? 'कंपनी' : 'Carrier'} · <b>{shipment.carrierName}</b></p>}
          {shipment.trackingReference && <p className="break-all">{hi ? 'ट्रैकिंग नंबर' : 'Tracking number'} · <b className="font-mono">{shipment.trackingReference}</b></p>}
          {saved && <p role="status">{hi ? 'ट्रैकिंग सहेज दी गई।' : 'Tracking saved.'}</p>}
          {editable && <button type="button" className={action} onClick={() => {
            setCarrier(shipment.carrierName ?? '');
            setNumber(shipment.trackingReference ?? '');
            setError('');
            setSaved(false);
            setEditing(true);
          }}>
            {shipment.carrierName && shipment.trackingReference
              ? (hi ? 'ट्रैकिंग बदलें' : 'Edit tracking')
              : (hi ? 'ट्रैकिंग जोड़ें' : 'Add tracking')}
          </button>}
        </>
      )}
    </div>
  );
}

export function AdminDispatchOrderPage() {
  const { bookingId } = useParams<{ bookingId: string }>();
  const { i18n } = useTranslation();
  const isHi = i18n.language === 'hi';

  const [data, setData] = useState<DispatchOrderResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  const [refreshErr, setRefreshErr] = useState('');
  const [msg, setMsg] = useState('');

  const [selectedLotId, setSelectedLotId] = useState('');
  const [lotQty, setLotQty] = useState('');
  const [busyAction, setBusyAction] = useState(false);
  const [assignIdemKey, setAssignIdemKey] = useState(() => `lot-${Date.now()}`);
  const [assignOutcomeUnknown, setAssignOutcomeUnknown] = useState(false);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [verifiedQty, setVerifiedQty] = useState('');
  const [vehicleNumber, setVehicleNumber] = useState('');
  const [trackingRef, setTrackingRef] = useState('');
  const [idemKey, setIdemKey] = useState('');
  const [successReceipt, setSuccessReceipt] = useState<{
    publicReference: string;
    totalQty: number;
    recordedAt: string;
    deliveryMethod: string;
    trackingReference?: string | null;
  } | null>(null);

  const load = useCallback(async (): Promise<DispatchOrderResponse | null> => {
    if (!bookingId) return null;
    setLoading(true);
    setRefreshErr('');
    try {
      const res = await apiFetch<DispatchOrderResponse>(`/admin/dispatch/${bookingId}/order`);
      setData(res);
      setAssignOutcomeUnknown(false);
      setVerifiedQty(String(res.order.totalQuantity));
      const suggestedLot = res.suggestedLots[0];
      if (suggestedLot) {
        const remainingToAssign = Math.max(
          1,
          res.order.totalQuantity - res.assignedLots.reduce((s, l) => s + l.quantity, 0),
        );
        setSelectedLotId((prev) => prev || suggestedLot.id);
        setLotQty((prev) => prev || String(Math.min(remainingToAssign, suggestedLot.availableQty)));
      }
      return res;
    } catch (e) {
      const msgText = e instanceof Error ? e.message : 'Could not load order';
      setRefreshErr(msgText);
      setErr((prev) => prev || msgText);
      return null;
    } finally {
      setLoading(false);
    }
  }, [bookingId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAssignLot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bookingId || !selectedLotId || busyAction || assignOutcomeUnknown) return;
    setErr('');
    setRefreshErr('');
    setMsg('');
    setBusyAction(true);
    const keyToUse = assignIdemKey;
    try {
      await apiFetch(`/admin/dispatch/${bookingId}/assign-lot`, {
        method: 'POST',
        body: JSON.stringify({
          lotId: selectedLotId,
          quantity: Number(lotQty),
          idempotencyKey: keyToUse,
        }),
      });
      setAssignIdemKey(`lot-${bookingId}-${Date.now()}`);
      const fresh = await load();
      if (fresh) {
        setMsg(isHi ? 'पौधों का बैच चुन लिया गया।' : 'Plant batch assigned.');
      } else {
        setMsg(isHi ? 'बैच सहेजा गया, पर स्क्रीन रीफ़्रेश नहीं हो सकी। Retry दबाएं।' : 'Plant batch assigned, but refreshing order details failed. Click Check status to sync.');
      }
    } catch (e) {
      const errMsg = e instanceof Error ? e.message : 'Failed to assign batch';
      const isTimeoutOrNetwork =
        errMsg.toLowerCase().includes('timed out') ||
        errMsg.toLowerCase().includes('network') ||
        errMsg.toLowerCase().includes('fetch');
      const fresh = await load();
      if (fresh) {
        const alreadySaved = fresh.assignedLots.some((al) => al.lotId === selectedLotId);
        if (alreadySaved) {
          setAssignIdemKey(`lot-${bookingId}-${Date.now()}`);
          setMsg(
            isHi
              ? 'सर्वर पर बैच सहेजा जा चुका है और विवरण अपडेट हो गए हैं।'
              : 'Save succeeded on the server after a slow response — the assigned batch is now shown below.',
          );
        } else {
          setErr(errMsg);
        }
      } else if (isTimeoutOrNetwork) {
        setAssignOutcomeUnknown(true);
        setErr(
          isHi
            ? 'समय समाप्त होने के बाद परिणाम अज्ञात है। दोबारा प्रयास करने से पहले "स्थिति जांचें" दबाएं।'
            : 'Request timed out and the save outcome is still unknown. Click "Check status" before retrying so plants are not allocated twice.',
        );
      } else {
        setErr(errMsg);
      }
    } finally {
      setBusyAction(false);
    }
  };

  const handleMarkReady = async () => {
    if (!bookingId || busyAction) return;
    setErr('');
    setRefreshErr('');
    setMsg('');
    setBusyAction(true);
    try {
      await apiFetch(`/admin/dispatch/${bookingId}/ready`, { method: 'POST' });
      const fresh = await load();
      if (fresh) {
        setMsg(isHi ? 'पौधे हैंडओवर के लिए तैयार चिह्नित किए गए।' : 'Plants marked prepared and ready.');
      } else {
        setMsg(isHi ? 'स्थिति सहेजी गई, पर स्क्रीन रीफ़्रेश नहीं हो सकी। Check status दबाएं।' : 'Plants marked prepared, but refreshing order details failed. Click Check status to sync.');
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not mark plants prepared');
      await load();
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!data || busyAction) return;
    setErr('');
    setRefreshErr('');
    setMsg('');
    setBusyAction(true);
    try {
      const locId =
        data.order.nurseryLocationId ||
        data.suggestedLots[0]?.nurseryLocationId ||
        '00000000-0000-0000-0000-000000000001';
      const res = await apiFetch<{
        publicReference: string;
        totalQty: number;
        recordedAt: string;
        deliveryMethod: string;
        trackingReference?: string | null;
      }>('/admin/dispatch', {
        method: 'POST',
        body: JSON.stringify({
          bookingId: data.order.id,
          nurseryLocationId: locId,
          deliveryMethod: data.order.deliveryPreference,
          vehicleNumber: vehicleNumber.trim() || null,
          trackingReference: trackingRef.trim() || null,
          idempotencyKey: idemKey,
          verifiedTotalQty: Number(verifiedQty),
        }),
      });
      setConfirmOpen(false);
      setSuccessReceipt(res);
      await load();
    } catch (e) {
      setConfirmOpen(false);
      setErr(e instanceof Error ? e.message : 'Could not record handover');
      await load();
    } finally {
      setBusyAction(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="p-6 text-sm text-[#17231C]/70">
        {isHi ? 'ऑर्डर लोड हो रहा है...' : 'Loading order...'}
      </div>
    );
  }

  if (!data) {
    return (
      <div className="space-y-3">
        <Link to="/admin/dispatch" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14452B] hover:underline">
          <ArrowLeft className="w-4 h-4" /> {isHi ? 'डिस्पैच सूची पर वापस जाएं' : 'Back to Dispatch'}
        </Link>
        <div className="p-4 rounded-xl bg-red-50 border border-red-200 text-red-900 text-sm">
          {err || (isHi ? 'ऑर्डर नहीं मिला।' : 'Order not found.')}
        </div>
      </div>
    );
  }

  const { order, eligibility, assignedLots, suggestedLots, dispatches, permissions, details } = data;
  const isPickup = order.deliveryPreference === 'SELF_PICKUP';
  const nextStepLabel = isHi ? eligibility.nextAction.labelHi : eligibility.nextAction.labelEn;
  const primaryBlocker = isHi ? eligibility.primaryBlockerHi : eligibility.primaryBlockerEn;
  const otherBlockers = isHi ? eligibility.otherBlockersHi : eligibility.otherBlockersEn;

  const addrParts = order.deliveryAddress
    ? [
        order.deliveryAddress.addressLine,
        order.deliveryAddress.villageCity,
        order.deliveryAddress.tehsil,
        order.deliveryAddress.district,
        order.deliveryAddress.state,
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex items-center justify-between gap-3">
        <Link to="/admin/dispatch" className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#14452B] hover:underline">
          <ArrowLeft className="w-4 h-4" /> {isHi ? 'डिस्पैच पर वापस' : 'Back to Dispatch'}
        </Link>
        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-stone-300 bg-white text-xs font-semibold hover:bg-stone-50 print:hidden"
        >
          <Printer className="w-3.5 h-3.5" /> {isHi ? 'प्रिंट' : 'Print'}
        </button>
      </div>

      {refreshErr && (
        <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex flex-wrap items-center justify-between gap-2">
          <span>
            <strong>{isHi ? 'डेटा पुराना हो सकता है:' : 'Refresh failed (view may be stale):'}</strong> {refreshErr}
          </span>
          <button
            type="button"
            onClick={() => void load()}
            disabled={loading}
            className="px-3 py-1 rounded-lg bg-[#14452B] text-white font-bold disabled:opacity-50"
          >
            {loading ? (isHi ? 'रीफ़्रेश हो रहा है...' : 'Retrying...') : (isHi ? 'पुनः प्रयास करें' : 'Retry')}
          </button>
        </div>
      )}

      {/* Plain-Language Next Step Banner */}
      {successReceipt ? (
        <div className="p-4 rounded-2xl bg-emerald-50 border-2 border-emerald-400 text-emerald-950 space-y-1">
          <div className="flex items-center gap-2 font-bold text-sm">
            <CheckCircle2 className="w-5 h-5 text-emerald-700" />
            <span>
              {successReceipt.deliveryMethod === 'SELF_PICKUP'
                ? isHi ? 'पिकअप दर्ज हो गया' : 'Pickup recorded'
                : isHi ? 'डिस्पैच दर्ज हो गया' : 'Dispatch recorded'}
            </span>
          </div>
          <p className="text-xs">
            {order.publicReference} • {successReceipt.totalQty} {isHi ? 'पौधे' : 'plants'} •{' '}
            {formatIstDateTime(successReceipt.recordedAt)}
            {successReceipt.trackingReference ? ` • Ref: ${successReceipt.trackingReference}` : ''}
          </p>
        </div>
      ) : (
        <div
          className={`p-4 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
            eligibility.isDone
              ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
              : eligibility.eligible
                ? 'bg-[#E7F2EA] border-[#14452B]/30 text-[#0F3822]'
                : 'bg-amber-50 border-amber-200 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {eligibility.isDone || eligibility.eligible ? (
              <CheckCircle2 className="w-5 h-5 shrink-0 mt-0.5" />
            ) : (
              <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
            )}
            <div>
              <p className="text-xs uppercase font-bold opacity-75">
                {isHi ? 'अगला कदम' : 'Next step'}
              </p>
              <p className="text-base font-bold">
                {eligibility.isDone
                  ? `${nextStepLabel}${dispatches[0] ? ` • ${formatIstDateTime(dispatches[0].dispatchDate)}` : ''}`
                  : eligibility.eligible
                    ? isPickup
                      ? isHi ? 'पिकअप देने के लिए तैयार' : 'Ready to record pickup'
                      : isHi ? 'डिस्पैच करने के लिए तैयार' : 'Ready to record dispatch'
                    : primaryBlocker ?? nextStepLabel}
              </p>
            </div>
          </div>

          {!eligibility.isDone && eligibility.eligible && permissions.canDispatch && (
            <button
              type="button"
              onClick={() => {
                setIdemKey(`dsp-${order.id}-${Date.now()}`);
                setConfirmOpen(true);
              }}
              className="px-4 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
            >
              {nextStepLabel}
            </button>
          )}
          {!eligibility.isDone && !eligibility.eligible && eligibility.nextAction.permitted && eligibility.nextAction.route !== `/admin/dispatch/${order.id}` && (
            <Link
              to={eligibility.nextAction.route}
              className="px-4 py-2.5 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
            >
              {nextStepLabel}
            </Link>
          )}
        </div>
      )}

      {msg && <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">{msg}</div>}
      {err && <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-900 text-xs font-semibold">{err}</div>}

      {/* Section 1: Order */}
      <section className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-stone-100 pb-3">
          <div>
            <p className="text-xs font-semibold text-[#17231C]/60">{order.seasonName}</p>
            <h1 className="text-xl font-bold text-[#14452B]">{order.publicReference}</h1>
            <p className="text-sm font-semibold text-[#17231C] mt-0.5">
              {order.customerName} • <span className="font-mono text-xs">{order.customerMobile}</span>
            </p>
          </div>
          <div className="text-right text-xs space-y-1">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#F6F4EC] border border-stone-200 font-bold text-[#17231C]">
              {isPickup ? <PackageCheck className="w-3.5 h-3.5" /> : <Truck className="w-3.5 h-3.5" />}
              {isPickup ? (isHi ? 'नर्सरी पिकअप' : 'Pickup') : (isHi ? 'डिलीवरी' : 'Delivery')}
            </span>
            {order.scheduledDate && (
              <p className="text-[#17231C]/70 flex items-center justify-end gap-1">
                <Clock className="w-3 h-3" /> {isHi ? 'निर्धारित:' : 'Scheduled:'} {formatIstDate(order.scheduledDate)}
              </p>
            )}
          </div>
        </div>

        <div className="space-y-1.5 text-xs">
          <p className="font-bold text-[#17231C]/75 uppercase text-[11px]">{isHi ? 'पौधे और मात्रा' : 'Plants'}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {order.items.map((it) => (
              <div key={it.plantVarietyId} className="flex justify-between px-3 py-2 rounded-xl bg-[#F6F4EC]">
                <span className="font-semibold">{it.varietyName}</span>
                <span className="font-bold tabular-nums">{it.quantity}</span>
              </div>
            ))}
          </div>
        </div>

        {!isPickup && order.deliveryAddress && addrParts && (
          <div className="flex items-start gap-2 p-3 rounded-xl bg-stone-50 border border-stone-200 text-xs">
            <MapPin className="w-4 h-4 text-[#14452B] shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-[#17231C]">{isHi ? 'डिलीवरी पता' : 'Delivery Address'}</p>
              <p className="text-[#17231C]/80">
                {addrParts}
                {order.deliveryAddress.pincode ? ` — ${String(order.deliveryAddress.pincode)}` : ''}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* Section 2: Before handover */}
      <section className="bg-white rounded-2xl border border-stone-200 p-5 space-y-3">
        <h2 className="text-sm font-bold text-[#14452B]">{isHi ? 'हैंडओवर से पहले जांच' : 'Before handover'}</h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className={`p-3 rounded-xl border ${eligibility.checklist.paymentVerified ? 'bg-emerald-50/70 border-emerald-200' : 'bg-amber-50/70 border-amber-200'}`}>
            <div className="flex items-center gap-1.5 font-bold">
              {eligibility.checklist.paymentVerified ? <CheckCircle2 className="w-4 h-4 text-emerald-700" /> : <AlertTriangle className="w-4 h-4 text-amber-700" />}
              <span>{isHi ? 'भुगतान सत्यापित' : 'Payment verified'}</span>
            </div>
            <p className="mt-1 text-[#17231C]/80">
              {isPickup
                ? eligibility.checklist.paymentVerified
                  ? isHi ? 'पूरा भुगतान हो गया' : 'Paid in full'
                  : eligibility.outstandingPaise != null
                    ? isHi ? `${formatInrFromPaise(eligibility.outstandingPaise)} बाकी है` : `${formatInrFromPaise(eligibility.outstandingPaise)} still due`
                    : isHi ? 'भुगतान बाकी है' : 'Payment due'
                : eligibility.checklist.deliveryQuotePending
                  ? isHi ? 'डिलीवरी शुल्क बाकी है (पहले शुल्क सेट करें)' : 'Delivery charge pending (set charge first)'
                  : eligibility.checklist.paymentVerified
                    ? isHi ? `डिलीवरी शुल्क (${formatInrFromPaise(order.deliveryChargePaise ?? '0')}) सहित पूरा भुगतान` : `Paid in full (incl. ${formatInrFromPaise(order.deliveryChargePaise ?? '0')} delivery)`
                    : eligibility.outstandingPaise != null
                      ? isHi ? `${formatInrFromPaise(eligibility.outstandingPaise)} बाकी है` : `${formatInrFromPaise(eligibility.outstandingPaise)} still due`
                      : isHi ? 'भुगतान बाकी है' : 'Payment due'}
            </p>
          </div>

          <div className={`p-3 rounded-xl border ${eligibility.checklist.plantsPrepared ? 'bg-emerald-50/70 border-emerald-200' : 'bg-amber-50/70 border-amber-200'}`}>
            <div className="flex items-center gap-1.5 font-bold">
              {eligibility.checklist.plantsPrepared ? <CheckCircle2 className="w-4 h-4 text-emerald-700" /> : <AlertTriangle className="w-4 h-4 text-amber-700" />}
              <span>{isHi ? 'पौधे तैयार' : 'Plants prepared'}</span>
            </div>
            <p className="mt-1 text-[#17231C]/80">
              {eligibility.checklist.plantsPrepared
                ? isHi ? `${order.totalQuantity} पौधे तैयार हैं` : `${order.totalQuantity} plants ready`
                : !eligibility.checklist.lotsAssigned
                  ? isHi ? 'पौधों का बैच चुनना बाकी है' : 'Choose plant batch first'
                  : isHi ? `${order.totalQuantity} पौधे तैयार करना बाकी है` : `Mark ${order.totalQuantity} plants prepared`}
            </p>
          </div>

          <div className={`p-3 rounded-xl border ${eligibility.checklist.dispatchOpen ? 'bg-emerald-50/70 border-emerald-200' : 'bg-amber-50/70 border-amber-200'}`}>
            <div className="flex items-center gap-1.5 font-bold">
              {eligibility.checklist.dispatchOpen ? <CheckCircle2 className="w-4 h-4 text-emerald-700" /> : <AlertTriangle className="w-4 h-4 text-amber-700" />}
              <span>{isHi ? 'डिस्पैच खुला है' : 'Dispatch open'}</span>
            </div>
            <p className="mt-1 text-[#17231C]/80">
              {eligibility.checklist.dispatchOpen
                ? isHi ? 'सीज़न डिस्पैच खुला है' : 'Open for handover'
                : isHi ? 'मैनेजर द्वारा डिस्पैच खोलने की प्रतीक्षा' : 'Waiting for a manager to open dispatch'}
            </p>
          </div>
        </div>

        {otherBlockers.length > 0 && (
          <p className="text-xs text-[#17231C]/75">
            {isHi ? 'अन्य रुकावटें:' : 'Other items:'} {otherBlockers.join(' · ')}
          </p>
        )}
      </section>

      {/* Section 3: Handover */}
      <section className="bg-white rounded-2xl border border-stone-200 p-5 space-y-4">
        <h2 className="text-sm font-bold text-[#14452B]">{isHi ? 'हैंडओवर और बैच' : 'Handover'}</h2>

        {eligibility.isDone ? (
          <div className="space-y-2 text-xs">
            {dispatches.map((d) => (
              <div key={d.id} className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap justify-between gap-2">
                <div>
                  <p className="font-bold text-emerald-950">
                    {d.deliveryMethod === 'SELF_PICKUP' ? (isHi ? 'पिकअप हो गया' : 'Picked up') : (isHi ? 'डिस्पैच हो गया' : 'Dispatched')} • {d.publicReference}
                  </p>
                  <p className="text-emerald-900">
                    {isHi ? 'दर्ज किया:' : 'Recorded by:'} {d.recordedBy} • {formatIstDateTime(d.dispatchDate)}
                  </p>
                </div>
                {d.vehicleNumber && <p className="font-mono font-semibold">{d.vehicleNumber}</p>}
                {d.deliveryMethod === 'TRANSPORTER_DELIVERY' && (
                  <ShipmentTracking shipment={d} bookingId={order.id} editable={permissions.canDispatch}
                    onSaved={details => {
                      setSuccessReceipt(null);
                      setData(current => current && ({
                        ...current,
                        dispatches: current.dispatches.map(item => item.id === d.id ? { ...item, ...details } : item),
                      }));
                    }}
                  />
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            {/* Assigned batches */}
            <div>
              <p className="font-bold text-[#17231C]/75 mb-1.5">
                {isHi ? 'चुने गए पौधों के बैच' : 'Selected batches to pack'}
              </p>
              {assignedLots.length === 0 ? (
                <p className="text-[#17231C]/65">{isHi ? 'अभी कोई बैच नहीं चुना गया है।' : 'No batch selected yet.'}</p>
              ) : (
                <div className="space-y-1.5">
                  {assignedLots.map((al) => (
                    <div key={al.lotId} className="flex justify-between px-3 py-2 rounded-xl bg-[#F6F4EC]">
                      <span>
                        <strong>{al.varietyName}</strong> · {al.locationName} ({al.lotCode})
                      </span>
                      <span className="font-bold tabular-nums">{al.quantity} {isHi ? 'पौधे' : 'plants'}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Suggest eligible lots & let staff confirm batch */}
            {!eligibility.checklist.lotsAssigned && (permissions.canDispatch || permissions.canManageInventory) && (
              <form onSubmit={handleAssignLot} className="p-3.5 rounded-xl bg-stone-50 border border-stone-200 space-y-2.5">
                <p className="font-bold text-[#17231C]">{isHi ? 'उपलब्ध बैच से पौधे चुनें' : 'Choose plants from an approved batch'}</p>
                {suggestedLots.length === 0 ? (
                  <p className="text-amber-900 font-semibold">
                    {isHi ? 'कोई QC-पास बैच उपलब्ध नहीं है।' : 'No QC-passed batch with available stock found.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <select
                      value={selectedLotId}
                      onChange={(e) => setSelectedLotId(e.target.value)}
                      className="sm:col-span-2 px-3 py-2 rounded-lg border border-stone-300 bg-white"
                    >
                      {suggestedLots.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.varietyName} — {l.locationName} ({l.lotCode}, {l.availableQty} avail)
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={1}
                      required
                      value={lotQty}
                      onChange={(e) => setLotQty(e.target.value)}
                      className="px-3 py-2 rounded-lg border border-stone-300 bg-white"
                    />
                  </div>
                )}
                {suggestedLots.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="submit"
                      disabled={busyAction || assignOutcomeUnknown}
                      className="px-4 py-2 rounded-lg bg-[#14452B] text-white font-bold disabled:opacity-50"
                    >
                      {busyAction ? (isHi ? 'सहेजा जा रहा है...' : 'Assigning...') : (isHi ? 'बैच चुनें' : 'Confirm batch')}
                    </button>
                    {assignOutcomeUnknown && (
                      <button
                        type="button"
                        onClick={() => void load()}
                        disabled={loading}
                        className="px-4 py-2 rounded-lg border border-amber-500 bg-amber-50 text-amber-950 font-bold hover:bg-amber-100 disabled:opacity-50"
                      >
                        {loading ? (isHi ? 'जांच हो रही है...' : 'Checking...') : (isHi ? 'स्थिति जांचें' : 'Check status')}
                      </button>
                    )}
                  </div>
                )}
              </form>
            )}

            {/* Mark plants prepared (explicit staff check, never automatic) */}
            {eligibility.checklist.lotsAssigned && !eligibility.checklist.plantsPrepared && permissions.canDispatch && (
              <div className="flex flex-wrap items-center justify-between gap-2 p-3.5 rounded-xl bg-stone-50 border border-stone-200">
                <p className="font-semibold text-[#17231C]">
                  {isHi ? 'बैच की जांच के बाद पौधों को तैयार चिह्नित करें।' : 'After checking the physical plants, mark them prepared.'}
                </p>
                <button
                  type="button"
                  disabled={busyAction}
                  onClick={handleMarkReady}
                  className="px-4 py-2 rounded-lg border border-[#14452B] text-[#14452B] font-bold hover:bg-[#E7F2EA] disabled:opacity-50"
                >
                  {isHi ? `${order.totalQuantity} पौधे तैयार करें` : `Mark ${order.totalQuantity} plants prepared`}
                </button>
              </div>
            )}

            {/* Primary handover button */}
            {eligibility.eligible && permissions.canDispatch && (
              <div className="flex justify-end pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIdemKey(`dsp-${order.id}-${Date.now()}`);
                    setConfirmOpen(true);
                  }}
                  className="px-5 py-2.5 rounded-xl bg-[#14452B] text-white font-bold hover:bg-[#0F3822]"
                >
                  {nextStepLabel}
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Collapsed Details (Ledger, Lot IDs, Audit History) */}
      <details className="bg-white rounded-2xl border border-stone-200 p-4 text-xs">
        <summary className="cursor-pointer font-bold text-[#17231C] flex items-center justify-between">
          <span>{isHi ? 'विवरण (लेजर, लॉट आईडी और ऑडिट इतिहास)' : 'Details (payment ledger, lot IDs & audit history)'}</span>
          <ChevronDown className="w-4 h-4" />
        </summary>
        <div className="mt-4 space-y-4 border-t border-stone-100 pt-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div><span className="text-[#17231C]/60">Booking:</span> <strong>{details.bookingStatus}</strong></div>
            <div><span className="text-[#17231C]/60">Fulfilment:</span> <strong>{details.fulfilmentStatus}</strong></div>
            <div><span className="text-[#17231C]/60">Total:</span> <strong>{formatInrFromPaise(order.totalPaise)}</strong></div>
            <div><span className="text-[#17231C]/60">Credited:</span> <strong>{formatInrFromPaise(order.netVerifiedPaise)}</strong></div>
          </div>

          {details.ledgerEntries.length > 0 && (
            <div>
              <p className="font-bold mb-1">Payment Ledger</p>
              <div className="space-y-1">
                {details.ledgerEntries.map((le) => (
                  <div key={le.id} className="flex justify-between py-1 border-b border-stone-100">
                    <span>{le.entryType} {le.sourceReference ? `(${le.sourceReference})` : ''}</span>
                    <span className="font-bold tabular-nums">{formatInrFromPaise(le.amountPaise)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {details.auditLogs.length > 0 && (
            <div>
              <p className="font-bold mb-1">Audit History</p>
              <div className="space-y-1">
                {details.auditLogs.map((al) => (
                  <div key={al.id} className="flex justify-between py-1 border-b border-stone-100">
                    <span>{al.action}{al.reason ? ` — ${al.reason}` : ''}</span>
                    <span className="text-[#17231C]/60">{formatIstDateTime(al.createdAt)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </details>

      {/* Single Confirmation Modal */}
      <Modal
        open={confirmOpen}
        onClose={() => !busyAction && setConfirmOpen(false)}
        title={`${nextStepLabel} — ${order.publicReference}`}
      >
        <form onSubmit={handleConfirmHandover} className="space-y-4 text-xs">
          <div className="p-3.5 rounded-xl bg-[#F6F4EC] border border-stone-200 space-y-1">
            <p><strong>{order.publicReference}</strong> • {order.customerName}</p>
            <p>{order.items.map((i) => `${i.varietyName} × ${i.quantity}`).join(', ')}</p>
            <p>{isPickup ? (isHi ? 'नर्सरी पिकअप' : 'Nursery Pickup') : addrParts}</p>
          </div>
          <div>
            <label className="block font-semibold mb-1">{isHi ? 'कुल पौधों की पुष्टि करें *' : 'Confirm total plants handed over *'}</label>
            <input
              type="number"
              min={1}
              required
              value={verifiedQty}
              onChange={(e) => setVerifiedQty(e.target.value)}
              className="w-full px-3 py-2 rounded-xl border border-stone-300 font-bold"
            />
          </div>
          {!isPickup && (
            <>
              <div>
                <label className="block font-semibold mb-1">{isHi ? 'गाड़ी नंबर (वैकल्पिक)' : 'Vehicle number (optional)'}</label>
                <input
                  type="text"
                  value={vehicleNumber}
                  onChange={(e) => setVehicleNumber(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-[#F6F4EC]"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">{isHi ? 'ट्रैकिंग / चालान नंबर (वैकल्पिक)' : 'Tracking reference (optional)'}</label>
                <input
                  type="text"
                  value={trackingRef}
                  onChange={(e) => setTrackingRef(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-stone-200 bg-[#F6F4EC]"
                />
              </div>
            </>
          )}
          <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
            <button type="button" disabled={busyAction} onClick={() => setConfirmOpen(false)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
              {isHi ? 'रद्द करें' : 'Cancel'}
            </button>
            <button type="submit" disabled={busyAction} className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold disabled:opacity-60">
              {busyAction ? (isHi ? 'दर्ज हो रहा है...' : 'Recording...') : nextStepLabel}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
