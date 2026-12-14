import { useYearUrl } from '../../lib/seasonYear';
import { parseRupees, paymentInput } from '../../lib/amount';
import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Eye, Plus, X } from 'lucide-react';
import {
  apiFetch,
  formatInrFromPaise,
  formatIstDateTime,
  getBookingStatusDisplay,
  getFulfilmentStatusDisplay,
  getPaymentStatusDisplay,
} from '../../lib/api';
import { Modal } from '../../components/Modal';
import { BookingDocumentModal, BookingDocumentRecord } from '../../components/BookingDocumentModal';

interface AdminBookingRow {
  id: string;
  publicReference: string;
  bookingSource: string;
  bookingStatus: string;
  paymentStatus: string;
  fulfilmentStatus: string;
  deliveryPreference?: string;
  deliveryChargePaise?: string | null;
  deliveryChargeStatus?: string;
  operationalHoldReason?: string | null;
  reservationExpiresAt?: string;
  totalPaise: string;
  requiredAdvancePaise?: string;
  netVerifiedPaise?: string;
  outstandingPaise?: string;
  hasPendingProof?: boolean;
  itemsSummary?: string | null;
  createdAt: string;
  customer: { id?: string; fullName: string; mobile: string; publicReference: string };
  season: { name: string };
  items: Array<{ quantity: number }>;
}

interface AdminBookingDetail extends Omit<
  AdminBookingRow,
  'customer' | 'items' | 'netVerifiedPaise' | 'outstandingPaise'
> {
  customer: AdminBookingRow['customer'] & { email: string | null };
  items: Array<{
    varietyNameSnapshot: string;
    quantity: number;
    unitPricePaise: string;
    lineTotalPaise: string;
  }>;
  netVerifiedPaise: string;
  outstandingPaise: string;
  subtotalPaise?: string;
  deliveryChargePaise?: string | null;
  deliveryChargeStatus?: string;
  packedWeightKg?: string | null;
  isWeightEstimated?: boolean;
  deliveryQuoteNotes?: string | null;
  deliveryQuotedAt?: string | null;
  deliveryAddressSnapshot?: Record<string, unknown> | null;
  remarks?: string | null;
  confirmedAt?: string | null;
  payments: Array<{
    id: string;
    publicReference: string;
    paymentMethod: string;
    claimedAmountPaise: string;
    verifiedAmountPaise: string | null;
    currentlyCreditedPaise: string;
    transactionReference: string;
    paymentDate: string;
    status: string;
    verificationNotes?: string | null;
    clarificationReason?: string | null;
    createdAt: string;
  }>;
  ledgerEntries: Array<{
    id: string;
    entryType: string;
    amountPaise: string;
    sourceReference?: string | null;
    recordedBy: string;
    recordedAt: string;
  }>;
  assignedLots: Array<{
    id: string;
    lotCode: string;
    quantity: number;
    qcStatus: string;
    locationName: string;
  }>;
  documents?: BookingDocumentRecord[];
  emailNotifications?: Array<{
    id: string;
    paymentId: string;
    recipientEmail?: string | null;
    emailKind: string;
    subject: string;
    status: string;
    attempts: number;
    lastError?: string | null;
    sentAt?: string | null;
    createdAt: string;
  }>;
}

interface VarietyOption {
  id: string;
  name: string;
  unitPricePaise?: string | null;
  availableQty?: number;
  readySellableQty?: number;
}

const FILTER_TABS = [
  { key: 'ALL', label: 'All' },
  { key: 'UNPAID', label: 'Unpaid' },
  { key: 'PROOF_PENDING', label: 'Proof pending' },
  { key: 'CONFIRMED', label: 'Confirmed' },
  { key: 'BLOCKED', label: 'Blocked' },
  { key: 'HOLD_EXPIRING', label: 'Hold expiring' },
] as const;

export function AdminBookingsPage() {
  const yearUrl = useYearUrl();
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = useState<AdminBookingRow[]>([]);
  const [detail, setDetail] = useState<AdminBookingDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [showManual, setShowManual] = useState(false);
  const [customers, setCustomers] = useState<Array<{ id: string; fullName: string; mobile: string }>>([]);
  const [seasons, setSeasons] = useState<Array<{ id: string; name: string }>>([]);
  const [varieties, setVarieties] = useState<VarietyOption[]>([]);
  const [manualForm, setManualForm] = useState({
    customerId: '',
    seasonId: '',
    plantVarietyId: '',
    quantity: 50,
    bookingSource: 'TELEPHONE',
    deliveryPreference: 'TRANSPORTER_DELIVERY',
    remarks: '',
  });
  const [manualErr, setManualErr] = useState('');
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCustomer, setNewCustomer] = useState({ fullName: '', mobile: '', email: '' });
  const [savingCustomer, setSavingCustomer] = useState(false);
  const [q, setQ] = useState('');
  const [statusFilter, setStatusFilter] = useState(searchParams.get('status') || 'ALL');
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState('');
  const [actionErr, setActionErr] = useState('');
  const [activeDoc, setActiveDoc] = useState<BookingDocumentRecord | null>(null);
  const [deliveryForm, setDeliveryForm] = useState({
    packedWeightKg: '',
    isWeightEstimated: false,
    deliveryChargeInr: '',
    reason: '',
  });
  const [savingDelivery, setSavingDelivery] = useState(false);

  useEffect(() => {
    if (!detail) return;
    setDeliveryForm({
      packedWeightKg: detail.packedWeightKg ?? '',
      isWeightEstimated: Boolean(detail.isWeightEstimated),
      deliveryChargeInr:
        detail.deliveryChargePaise != null ? paymentInput(BigInt(detail.deliveryChargePaise)) : '',
      reason: detail.deliveryQuoteNotes ?? '',
    });
  }, [detail]);

  const handleSaveDeliveryCharge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setActionErr('');
    setActionMsg('');
    setSavingDelivery(true);
    try {
      const amount = deliveryForm.deliveryChargeInr.trim();
      const paise = Number(parseRupees(amount));
      if (!/^\d{1,17}(?:\.\d{1,2})?$/.test(amount) || !Number.isSafeInteger(paise))
        throw new Error('Provide a valid delivery charge with up to two decimals.');
      await apiFetch(`/admin/bookings/${detail.id}/delivery-charge`, {
        method: 'PUT',
        body: JSON.stringify({
          packedWeightKg: Number(deliveryForm.packedWeightKg),
          isWeightEstimated: deliveryForm.isWeightEstimated,
          deliveryChargePaise: paise,
          reason: deliveryForm.reason.trim() || undefined,
        }),
      });
      setActionMsg('Delivery charge saved & audited. Order total and remaining balance recalculated.');
      const updated = await apiFetch<AdminBookingDetail>(`/admin/bookings/${detail.id}`);
      setDetail(updated);
      load();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Failed to save delivery charge.');
    } finally {
      setSavingDelivery(false);
    }
  };

  // Record received payment modal (for call/farm visit)
  const [showRecordPay, setShowRecordPay] = useState(false);
  const [recordingPay, setRecordingPay] = useState(false);
  const [payForm, setPayForm] = useState({
    paymentMethod: 'CASH_AT_NURSERY',
    amountInr: '',
    transactionReference: '',
    paymentDate: new Date().toISOString().slice(0, 10),
    notes: 'Recorded at nursery / over call',
    confirmed: false,
  });

  const request = React.useRef(0);
  const [page, setPage] = useState(0);
  const [sort, setSort] = useState('recent');
  const [compact, setCompact] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const ordered = useMemo(
    () =>
      [...items].sort((a, b) => {
        if (sort === 'name') return a.customer.fullName.localeCompare(b.customer.fullName);
        if (sort === 'value') {
          const x = BigInt(a.totalPaise),
            y = BigInt(b.totalPaise);
          return x === y ? 0 : x > y ? -1 : 1;
        }
        return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      }),
    [items, sort],
  );
  const invalidateRequest = React.useCallback(() => { request.current++; }, []);
  const load = React.useCallback(() => {
    const id = ++request.current;
    setLoadError(false);
    setLoading(true);
    apiFetch<{ items: AdminBookingRow[] }>(
      yearUrl(`/admin/bookings?pageSize=100&q=${encodeURIComponent(q)}${statusFilter === 'ALL' ? '' : '&status=' + encodeURIComponent(statusFilter)}`),
    )
      .then((res) => {
        if (id === request.current) {
          setItems(res.items);
          setPage(0);
        }
      })
      .catch(() => {
        if (id === request.current) {
          setLoadError(true);
          setItems([]);
        }
      })
      .finally(() => {
        if (id === request.current) setLoading(false);
      });
  }, [yearUrl, q, statusFilter]);

  useEffect(() => {
    const timer = setTimeout(load, q ? 250 : 0);
    return () => {
      clearTimeout(timer);
      invalidateRequest();
    };
  }, [q, load, invalidateRequest]);

  useEffect(() => {
    const id = searchParams.get('bookingId');
    if (id && /^[a-f0-9-]{36}$/i.test(id)) void openDetailModal({ id });
    else if (searchParams.get('new') === '1') {
      void openManualModal(searchParams.get('customerId') ?? '');
    }
  }, [searchParams]);

  const openDetailModal = async (b: Pick<AdminBookingRow, 'id'>) => {
    setActionErr('');
    setActionMsg('');
    setDetailLoading(true);
    try {
      const full = await apiFetch<
        | AdminBookingDetail
        | {
            booking: AdminBookingDetail;
            summary: Pick<AdminBookingDetail, 'netVerifiedPaise' | 'outstandingPaise'>;
          }
      >(`/admin/bookings/${b.id}`);
      if ('booking' in full) {
        setDetail({
          ...full.booking,
          ...full.summary,
          payments: full.booking.payments ?? [],
          ledgerEntries: full.booking.ledgerEntries ?? [],
          assignedLots: full.booking.assignedLots ?? [],
        });
      } else setDetail(full);
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Failed to load booking details');
    } finally {
      setDetailLoading(false);
    }
  };

  const openManualModal = async (prefillCustomerId = '') => {
    setManualErr('');
    setShowManual(true);
    const [cList, sList, vList] = await Promise.all([
      apiFetch<Array<{ id: string; fullName: string; mobile: string }>>('/admin/customers'),
      apiFetch<Array<{ id: string; name: string }>>('/admin/seasons'),
      apiFetch<VarietyOption[]>('/admin/varieties'),
    ]);
    setCustomers(cList);
    setSeasons(sList);
    setVarieties(vList);
    setManualForm((prev) => ({
      ...prev,
      customerId: prefillCustomerId || '',
      seasonId: sList[0]?.id ?? '',
      plantVarietyId: vList[0]?.id ?? '',
    }));
  };

  const handleCreateCustomer = async () => {
    if (!newCustomer.fullName.trim() || !newCustomer.mobile.trim()) {
      setManualErr('Customer full name and mobile number are required.');
      return;
    }
    setManualErr('');
    setSavingCustomer(true);
    try {
      const created = await apiFetch<{ id: string; publicReference: string }>('/admin/customers', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newCustomer.fullName.trim(),
          mobile: newCustomer.mobile.trim(),
          email: newCustomer.email.trim() || null,
        }),
      });
      const added = {
        id: created.id,
        fullName: newCustomer.fullName.trim(),
        mobile: newCustomer.mobile.trim(),
      };
      setCustomers((prev) => [added, ...prev]);
      setManualForm((prev) => ({ ...prev, customerId: created.id }));
      setNewCustomer({ fullName: '', mobile: '', email: '' });
      setShowNewCustomer(false);
    } catch (err) {
      setManualErr(err instanceof Error ? err.message : 'Failed to add new customer.');
    } finally {
      setSavingCustomer(false);
    }
  };

  const submitManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualErr('');
    if (!manualForm.customerId) {
      setManualErr('Please select a customer or add a new customer before creating the booking.');
      return;
    }
    try {
      await apiFetch('/admin/bookings', {
        method: 'POST',
        body: JSON.stringify(manualForm),
      });
      setShowManual(false);
      setSearchParams({});
      load();
    } catch (err) {
      setManualErr(err instanceof Error ? err.message : 'Failed to create manual booking');
    }
  };

  const submitDirectPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setActionErr('');
    setActionMsg('');
    const paise = parseRupees(payForm.amountInr);
    if (paise <= 0n) {
      setActionErr('Enter a valid positive amount in ₹.');
      return;
    }
    if (!payForm.confirmed) {
      setActionErr('Please confirm the exact bank/cash-credited amount before posting to the ledger.');
      return;
    }
    setRecordingPay(true);
    try {
      await apiFetch(`/admin/bookings/${detail.id}/record-payment`, {
        method: 'POST',
        body: JSON.stringify({
          paymentMethod: payForm.paymentMethod,
          amountPaise: paise.toString(),
          transactionReference: payForm.transactionReference,
          paymentDate: payForm.paymentDate,
          notes: payForm.notes,
        }),
      });
      setShowRecordPay(false);
      setActionMsg('Payment verified and posted to ledger.');
      const refreshed = await apiFetch<AdminBookingDetail>(`/admin/bookings/${detail.id}`);
      setDetail(refreshed);
      load();
    } catch (err) {
      setActionErr(err instanceof Error ? err.message : 'Failed to record payment');
    } finally {
      setRecordingPay(false);
    }
  };

  const selectedVariety = useMemo(
    () => varieties.find((v) => v.id === manualForm.plantVarietyId),
    [varieties, manualForm.plantVarietyId],
  );
  const unitPricePaise = BigInt(selectedVariety?.unitPricePaise ?? '0');
  const qtyBig = BigInt(Math.max(1, manualForm.quantity || 1));
  const estTotalPaise = unitPricePaise * qtyBig;
  const estAdvancePaise = estTotalPaise > 0n ? (estTotalPaise * 10n + 99n) / 100n : 0n;
  const previewHoldExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-[#17231C]">Bookings Management</h1>
        <div className="flex flex-wrap items-center gap-2.5">
          <input
            type="search"
            aria-label="Search bookings"
            placeholder="Search ref, customer, mobile..."
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="px-3.5 py-2 rounded-xl bg-white border border-stone-200 text-sm w-64"
          />
          <button
            type="button"
            onClick={() => openManualModal()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#14452B] text-white text-xs font-bold hover:bg-[#0F3822]"
          >
            <Plus className="w-4 h-4" /> Create Manual Booking
          </button>
        </div>
      </div>

      {/* Saved Filters */}
      <div className="flex flex-wrap gap-2">
        {FILTER_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => {
              setStatusFilter(tab.key);
              setSearchParams(tab.key === 'ALL' ? {} : { status: tab.key });
            }}
            className={`px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors ${
              statusFilter === tab.key
                ? 'bg-[#14452B] text-white border-[#14452B]'
                : 'bg-white text-[#17231C]/75 border-stone-200 hover:bg-stone-50'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {actionMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs">
          {actionMsg}
        </div>
      )}
      {actionErr && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs">{actionErr}</div>
      )}

      <div className="pager">
        <select
          aria-label="Sort loaded bookings"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value);
            setPage(0);
          }}
        >
          <option value="recent">Newest first</option>
          <option value="name">Customer A–Z</option>
          <option value="value">Highest value</option>
        </select>
        <label>
          <input type="checkbox" checked={compact} onChange={(e) => setCompact(e.target.checked)} /> Compact
          columns
        </label>
        <span role="status">
          {items.length ? 1 + page * 20 : 0}–{Math.min(items.length, (page + 1) * 20)} of {items.length} loaded{' '}
          {items.length === 100 ? '· Refine search for more' : ''}
        </span>
        <button disabled={!page || loading} onClick={() => setPage(page - 1)}>
          Previous
        </button>
        <button disabled={loading || (page + 1) * 20 >= items.length} onClick={() => setPage(page + 1)}>
          Next
        </button>
      </div>
      {loadError && (
        <div role="alert" className="retry">
          Could not load bookings.<button onClick={load}>Retry</button>
        </div>
      )}
      <div
        className={
          (compact ? 'compact ' : '') + 'bg-white rounded-xl border border-stone-200 overflow-x-auto shadow-xs'
        }
      >
        <table className="booking-table w-full text-left text-xs">
          <thead className="bg-[#F6F4EC] text-[#14452B] uppercase">
            <tr>
              <th className="p-3">Reference</th>
              <th className="p-3">Customer</th>
              <th className="p-3">Plants</th>
              <th className="p-3">Total / Net Credited</th>
              <th className="p-3">Booking Status</th>
              <th className="p-3">Payment Status</th>
              <th className="p-3">Plant Readiness</th>
              <th className="p-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-200">
            {loading ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-[#17231C]/60">
                  Loading bookings...
                </td>
              </tr>
            ) : items.length === 0 ? (
              <tr>
                <td colSpan={8} className="p-6 text-center text-[#17231C]/60">
                  {loadError ? 'Unavailable' : 'No bookings matched this filter.'}
                </td>
              </tr>
            ) : (
              ordered.slice(page * 20, page * 20 + 20).map((b) => {
                const disp = getBookingStatusDisplay(b.bookingStatus, b.operationalHoldReason);
                const badgeClass =
                  disp.tone === 'emerald'
                    ? 'bg-emerald-50 text-emerald-800'
                    : disp.tone === 'red'
                      ? 'bg-red-100 text-red-800'
                      : disp.tone === 'amber'
                        ? 'bg-amber-100 text-amber-900'
                        : 'bg-stone-100 text-stone-700';
                return (
                  <tr key={b.id} className="hover:bg-[#FAF8F2]">
                    <td className="p-3 font-bold text-[#14452B]">
                      {b.publicReference}
                      {b.reservationExpiresAt &&
                        (b.bookingStatus === 'AWAITING_ADVANCE' || b.bookingStatus === 'ADVANCE_UNDER_REVIEW') && (
                          <p className="text-[10px] font-normal text-amber-800 mt-0.5">
                            Hold: {formatIstDateTime(b.reservationExpiresAt)}
                          </p>
                        )}
                    </td>
                    <td className="p-3">
                      <p className="font-semibold">{b.customer.fullName}</p>
                      <p className="text-[11px] text-[#17231C]/60">{b.customer.mobile}</p>
                    </td>
                    <td className="p-3">
                      <p className="font-semibold">{b.items.reduce((s, i) => s + i.quantity, 0)} plants</p>
                      {b.itemsSummary && <p className="text-[11px] text-[#17231C]/60">{b.itemsSummary}</p>}
                    </td>
                    <td className="p-3 tabular-nums">
                      <p className="font-bold">{formatInrFromPaise(b.totalPaise)}</p>
                      <p className="text-[11px] text-emerald-800">
                        Credited: {b.netVerifiedPaise == null ? '—' : formatInrFromPaise(b.netVerifiedPaise)}
                      </p>
                    </td>
                    <td className="p-3">
                      <span className={`px-2 py-0.5 rounded-full font-semibold ${badgeClass}`}>{disp.label}</span>
                    </td>
                    <td className="p-3">
                      {getPaymentStatusDisplay(b.paymentStatus, {
                        deliveryPreference: b.deliveryPreference,
                        deliveryChargeStatus: b.deliveryChargeStatus,
                        deliveryChargePaise: b.deliveryChargePaise,
                      })}
                    </td>
                    <td className="p-3">{getFulfilmentStatusDisplay(b.fulfilmentStatus)}</td>
                    <td className="p-3">
                      <button
                        type="button"
                        onClick={() => openDetailModal(b)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-stone-300 font-semibold hover:bg-stone-100"
                      >
                        <Eye className="w-3.5 h-3.5" /> View
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Booking Detail Modal */}
      {detail && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-3xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5 shadow-xl text-xs">
            <div className="flex items-start justify-between border-b border-stone-200 pb-3">
              <div>
                <h2 className="text-lg font-bold text-[#14452B]">{detail.publicReference}</h2>
                <p className="text-[#17231C]/65">
                  {detail.customer.fullName} ({detail.customer.mobile}) • {detail.season.name}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                className="p-1.5 rounded-lg hover:bg-stone-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Three Separate Questions */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="p-3 rounded-xl bg-[#F6F4EC] border border-stone-200">
                <p className="text-[11px] text-[#17231C]/60 uppercase font-bold">Booking status</p>
                <p className="font-bold text-sm mt-1">
                  {getBookingStatusDisplay(detail.bookingStatus, detail.operationalHoldReason).label}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#F6F4EC] border border-stone-200">
                <p className="text-[11px] text-[#17231C]/60 uppercase font-bold">Payment status</p>
                <p className="font-bold text-sm mt-1">
                  {getPaymentStatusDisplay(detail.paymentStatus, {
                    deliveryPreference: detail.deliveryPreference,
                    deliveryChargeStatus: detail.deliveryChargeStatus,
                    deliveryChargePaise: detail.deliveryChargePaise,
                  })}
                </p>
              </div>
              <div className="p-3 rounded-xl bg-[#F6F4EC] border border-stone-200">
                <p className="text-[11px] text-[#17231C]/60 uppercase font-bold">Plant readiness</p>
                <p className="font-bold text-sm mt-1">{getFulfilmentStatusDisplay(detail.fulfilmentStatus)}</p>
              </div>
            </div>

            {/* Financial Summary */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-stone-50 p-3.5 rounded-xl border border-stone-200">
              <div>
                <p className="text-[#17231C]/60">Plant Subtotal</p>
                <p className="font-bold text-sm tabular-nums">
                  {formatInrFromPaise(detail.subtotalPaise ?? detail.totalPaise)}
                </p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Delivery Charge</p>
                <p className="font-bold text-sm tabular-nums">
                  {detail.deliveryPreference === 'SELF_PICKUP'
                    ? 'Pickup (₹0)'
                    : detail.deliveryChargePaise == null
                      ? 'Pending quote'
                      : formatInrFromPaise(detail.deliveryChargePaise)}
                </p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Final Order Total</p>
                <p className="font-bold text-sm tabular-nums">{formatInrFromPaise(detail.totalPaise)}</p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Net Verified Credit</p>
                <p className="font-bold text-sm text-emerald-800 tabular-nums">
                  {formatInrFromPaise(detail.netVerifiedPaise ?? '0')}
                </p>
              </div>
              <div>
                <p className="text-[#17231C]/60">Remaining Balance</p>
                <p className="font-bold text-sm text-amber-900 tabular-nums">
                  {formatInrFromPaise(detail.outstandingPaise ?? detail.totalPaise)}
                </p>
              </div>
              {detail.reservationExpiresAt && (
                <div className="col-span-2 sm:col-span-5 pt-1 border-t border-stone-200">
                  <span className="text-[#17231C]/60">Hold Expiry (IST): </span>
                  <strong className="text-[#14452B]">{formatIstDateTime(detail.reservationExpiresAt)}</strong>
                </div>
              )}
            </div>

            {/* Delivery Charges Section */}
            <div className="bg-[#F6F4EC] border border-stone-200 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-bold text-sm text-[#14452B]">Delivery Charges</h3>
                <span className="px-2.5 py-0.5 rounded-full bg-white border border-stone-300 font-bold text-[11px]">
                  {detail.deliveryPreference === 'SELF_PICKUP'
                    ? 'Self-Pickup (No delivery charge)'
                    : detail.deliveryChargeStatus === 'QUOTED'
                      ? 'Quoted'
                      : 'Delivery charge pending'}
                </span>
              </div>

              {detail.deliveryPreference === 'TRANSPORTER_DELIVERY' && (
                <>
                  {detail.deliveryAddressSnapshot && (
                    <div className="bg-white rounded-lg p-2.5 border border-stone-200 text-[11px] text-[#17231C]/80">
                      <span className="font-bold text-[#14452B]">Destination: </span>
                      {[
                        detail.deliveryAddressSnapshot.addressLine,
                        detail.deliveryAddressSnapshot.villageCity,
                        detail.deliveryAddressSnapshot.tehsil,
                        detail.deliveryAddressSnapshot.district,
                        detail.deliveryAddressSnapshot.state,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                      {detail.deliveryAddressSnapshot.pincode
                        ? ` — PIN ${String(detail.deliveryAddressSnapshot.pincode)}`
                        : ''}
                    </div>
                  )}

                  {BigInt(detail.netVerifiedPaise ?? '0') < BigInt(detail.requiredAdvancePaise ?? '0') ? (
                    <p className="text-amber-900 font-semibold">
                      At least 10% of plant subtotal ({formatInrFromPaise(detail.requiredAdvancePaise ?? '0')})
                      must be verified before saving a delivery charge.
                    </p>
                  ) : (
                    <form
                      onSubmit={handleSaveDeliveryCharge}
                      className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end"
                    >
                      <div>
                        <label className="block font-bold mb-1">Total packed weight (kg)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0.1"
                          required
                          value={deliveryForm.packedWeightKg}
                          onChange={(e) => setDeliveryForm({ ...deliveryForm, packedWeightKg: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg bg-white border border-stone-300"
                        />
                      </div>
                      <div>
                        <label className="block font-bold mb-1">Delivery charge (₹)</label>
                        <input
                          type="number"
                          step="1"
                          min="0"
                          required
                          placeholder="0 for free delivery"
                          value={deliveryForm.deliveryChargeInr}
                          onChange={(e) => setDeliveryForm({ ...deliveryForm, deliveryChargeInr: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg bg-white border border-stone-300"
                        />
                      </div>
                      <div>
                        <label className="block font-bold mb-1">
                          {detail.deliveryChargePaise != null ? 'Edit reason (required)' : 'Quote notes'}
                        </label>
                        <input
                          type="text"
                          required={detail.deliveryChargePaise != null}
                          placeholder="Transporter / weight note"
                          value={deliveryForm.reason}
                          onChange={(e) => setDeliveryForm({ ...deliveryForm, reason: e.target.value })}
                          className="w-full px-3 py-2 rounded-lg bg-white border border-stone-300"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="flex items-center gap-1.5 text-[11px] font-semibold">
                          <input
                            type="checkbox"
                            checked={deliveryForm.isWeightEstimated}
                            onChange={(e) =>
                              setDeliveryForm({ ...deliveryForm, isWeightEstimated: e.target.checked })
                            }
                          />
                          Estimated weight
                        </label>
                        <button
                          type="submit"
                          disabled={savingDelivery}
                          className="w-full px-3 py-2 rounded-lg bg-[#14452B] text-white font-bold hover:bg-[#0F3822] disabled:opacity-50"
                        >
                          {savingDelivery ? 'Saving...' : 'Save delivery charge'}
                        </button>
                      </div>
                    </form>
                  )}
                </>
              )}
            </div>

            {/* Action Buttons (only where valid) */}
            <div className="flex flex-wrap gap-2">
              {detail.payments.some((p) =>
                ['SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION'].includes(p.status),
              ) && (
                <Link
                  to="/admin/payments/verification"
                  className="px-3.5 py-2 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700"
                >
                  Review proof
                </Link>
              )}
              {detail.bookingStatus !== 'CANCELLED' && detail.bookingStatus !== 'COMPLETED' && (
                <button
                  type="button"
                  onClick={() => {
                    setPayForm((p) => ({
                      ...p,
                      amountInr: '',
                      transactionReference: '',
                      confirmed: false,
                    }));
                    setShowRecordPay(true);
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#14452B] text-white font-semibold hover:bg-[#0F3822]"
                >
                  Record received payment
                </button>
              )}
              {detail.bookingStatus === 'CONFIRMED' && BigInt(detail.outstandingPaise ?? 0) > 0n && (
                <Link
                  to="/admin/seasons"
                  className="px-3.5 py-2 rounded-lg border border-[#14452B]/30 text-[#14452B] font-semibold"
                >
                  Request balance
                </Link>
              )}
              {detail.bookingStatus !== 'CANCELLED' &&
                detail.bookingStatus !== 'COMPLETED' &&
                detail.bookingStatus !== 'EXPIRED' && (
                  <Link
                    to="/admin/refunds"
                    className="px-3.5 py-2 rounded-lg border border-red-300 text-red-700 font-semibold"
                  >
                    Start cancellation / refund
                  </Link>
                )}
            </div>

            {/* Issued Receipts & Invoices */}
            <div className="space-y-2">
              <h3 className="font-bold text-sm text-[#14452B]">Receipts &amp; Permanent Invoice</h3>
              {!detail.documents || detail.documents.length === 0 ? (
                <p className="text-[#17231C]/60 bg-stone-50 p-3 rounded-lg">
                  No receipt or invoice issued yet. Temporary 10% Advance Receipt is generated when 10%+ payment is
                  verified; Permanent Invoice is generated at 100% payment.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {detail.documents.map((doc) => {
                    const isInv = doc.documentType === 'PERMANENT_INVOICE';
                    const isVoided = doc.status === 'VOIDED';
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => setActiveDoc(doc)}
                        className={`px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                          isVoided
                            ? 'border-red-200 bg-red-50 text-red-800'
                            : isInv
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                              : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                        }`}
                      >
                        <span>
                          {isInv ? 'Permanent Invoice (100%)' : 'Temporary 10% Receipt'}
                          {isVoided ? ' · VOIDED' : ''}
                        </span>
                        <span className="font-mono text-[11px]">{doc.documentNumber}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Payment History & Ledger */}
            <div className="space-y-2">
              <h3 className="font-bold text-sm text-[#14452B]">Payment History &amp; Ledger</h3>
              {detail.ledgerEntries.length === 0 && detail.payments.length === 0 ? (
                <p className="text-[#17231C]/60 bg-stone-50 p-3 rounded-lg">
                  No payment submissions or ledger entries yet.
                </p>
              ) : (
                <div className="border border-stone-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left">
                    <thead className="bg-[#F6F4EC] text-[#14452B] uppercase text-[11px]">
                      <tr>
                        <th className="p-2.5">Date (IST)</th>
                        <th className="p-2.5">Type / Ref</th>
                        <th className="p-2.5">Status</th>
                        <th className="p-2.5">Amount</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-200">
                      {detail.ledgerEntries.map((le) => (
                        <tr key={le.id}>
                          <td className="p-2.5">{formatIstDateTime(le.recordedAt)}</td>
                          <td className="p-2.5 font-semibold">
                            {le.entryType} {le.sourceReference ? `(${le.sourceReference})` : ''}
                          </td>
                          <td className="p-2.5">Posted to ledger</td>
                          <td
                            className={`p-2.5 font-bold tabular-nums ${le.entryType === 'PAYMENT_REVERSAL' || le.entryType === 'REFUND_COMPLETED' ? 'text-red-700' : 'text-emerald-800'}`}
                          >
                            {le.entryType === 'PAYMENT_REVERSAL' || le.entryType === 'REFUND_COMPLETED'
                              ? '-'
                              : '+'}
                            {formatInrFromPaise(le.amountPaise)}
                          </td>
                        </tr>
                      ))}
                      {detail.payments
                        .filter((p) => p.status !== 'VERIFIED')
                        .map((p) => (
                          <tr key={p.id} className="bg-stone-50/70">
                            <td className="p-2.5">{formatIstDateTime(p.createdAt)}</td>
                            <td className="p-2.5">
                              {p.publicReference} ({p.transactionReference})
                            </td>
                            <td className="p-2.5 font-semibold">{p.status}</td>
                            <td className="p-2.5 tabular-nums">
                              Claimed {formatInrFromPaise(p.claimedAmountPaise)} • Credited{' '}
                              {formatInrFromPaise(p.currentlyCreditedPaise)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Payment Verification Emails */}
            {detail.emailNotifications && detail.emailNotifications.length > 0 && (
              <div className="space-y-2">
                <h3 className="font-bold text-sm text-[#14452B]">Customer Payment Emails</h3>
                <div className="space-y-2">
                  {detail.emailNotifications.map((em) => {
                    const label =
                      em.status === 'ACCEPTED_BY_GMAIL'
                        ? 'Accepted by Gmail'
                        : em.status === 'FAILED'
                          ? 'Failed'
                          : em.status === 'NEEDS_REVIEW'
                            ? 'Needs review'
                            : em.status === 'NO_VERIFIED_EMAIL'
                              ? 'No verified email'
                              : 'Queued';
                    const badgeCls =
                      em.status === 'ACCEPTED_BY_GMAIL'
                        ? 'bg-emerald-100 text-emerald-800'
                        : em.status === 'FAILED' ||
                            em.status === 'NEEDS_REVIEW' ||
                            em.status === 'NO_VERIFIED_EMAIL'
                          ? 'bg-red-100 text-red-800'
                          : 'bg-amber-100 text-amber-900';
                    return (
                      <div
                        key={em.id}
                        className="p-3 rounded-xl border border-stone-200 bg-stone-50/80 flex flex-wrap items-center justify-between gap-2 text-xs"
                      >
                        <div>
                          <p className="font-bold text-[#17231C]">{em.subject}</p>
                          <p className="text-[11px] text-[#17231C]/65">
                            {em.recipientEmail
                              ? `To: ${em.recipientEmail}`
                              : 'No verified customer email on account'}{' '}
                            •{' '}
                            {em.sentAt
                              ? `Sent ${formatIstDateTime(em.sentAt)}`
                              : `Queued ${formatIstDateTime(em.createdAt)}`}
                          </p>
                          {em.lastError && em.status !== 'ACCEPTED_BY_GMAIL' && (
                            <p className="text-[11px] text-red-700 mt-0.5">{em.lastError}</p>
                          )}
                        </div>
                        <span className={`px-2.5 py-1 rounded-full font-bold text-[11px] ${badgeCls}`}>
                          {label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {detailLoading && <p className="text-[#17231C]/60">Refreshing...</p>}
          </div>
        </div>
      )}

      {/* Record Received Payment Modal */}
      <Modal
        open={showRecordPay}
        onClose={() => setShowRecordPay(false)}
        title={detail ? `Record Received Payment — ${detail.publicReference}` : 'Record Received Payment'}
        subtitle="Uses the exact same bank verification & ledger rules."
      >
        <form onSubmit={submitDirectPayment} className="space-y-3 text-xs">
          {detail?.payments.some((p) =>
            ['SUBMITTED', 'UNDER_REVIEW', 'NEEDS_CLARIFICATION'].includes(p.status),
          ) && (
            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-300 text-amber-950 font-semibold">
              This booking has a pending customer payment proof. If you are verifying that transfer, use the
              Payment Verification Queue instead of recording a duplicate manual receipt.
            </div>
          )}
          {detail &&
            (() => {
              const reqAdvPaise =
                detail.requiredAdvancePaise != null
                  ? BigInt(detail.requiredAdvancePaise)
                  : (BigInt(detail.subtotalPaise ?? detail.totalPaise) + 9n) / 10n;
              const netCredPaise = BigInt(detail.netVerifiedPaise);
              const advRemainingPaise = reqAdvPaise - netCredPaise;
              const outPaise = BigInt(detail.outstandingPaise);
              const advTargetPaise = advRemainingPaise;
              const advInr = paymentInput(advTargetPaise);
              const remInr = paymentInput(outPaise);
              return (
                <div className="p-3 rounded-xl bg-[#F6F4EC] border border-stone-200 space-y-2">
                  <div className="flex flex-wrap justify-between gap-2 text-[11px] text-[#17231C]/75">
                    <span>
                      10% Advance: <strong className="text-[#17231C]">{formatInrFromPaise(reqAdvPaise)}</strong>
                    </span>
                    <span>
                      Credited: <strong className="text-emerald-800">{formatInrFromPaise(netCredPaise)}</strong>
                    </span>
                    <span>
                      Remaining: <strong className="text-amber-900">{formatInrFromPaise(outPaise)}</strong>
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {advTargetPaise > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setPayForm((p) => ({
                            ...p,
                            amountInr: advInr,
                            notes: '10% advance received at nursery / over call',
                            confirmed: false,
                          }))
                        }
                        className={`px-3 py-1.5 rounded-lg border font-semibold transition-colors ${
                          payForm.amountInr === advInr
                            ? 'bg-[#14452B] text-white border-[#14452B]'
                            : 'bg-white text-[#14452B] border-[#14452B]/30 hover:bg-[#E7F2EA]'
                        }`}
                      >
                        {advRemainingPaise > 0 && netCredPaise > 0 ? 'Remaining 10% Advance' : '10% Advance'} (
                        {formatInrFromPaise(advTargetPaise)})
                      </button>
                    )}
                    {outPaise > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          setPayForm((p) => ({
                            ...p,
                            amountInr: remInr,
                            notes: 'Remaining balance received at nursery / over call',
                            confirmed: false,
                          }))
                        }
                        className={`px-3 py-1.5 rounded-lg border font-semibold transition-colors ${
                          payForm.amountInr === remInr
                            ? 'bg-[#14452B] text-white border-[#14452B]'
                            : 'bg-white text-[#14452B] border-[#14452B]/30 hover:bg-[#E7F2EA]'
                        }`}
                      >
                        Remaining Payment ({formatInrFromPaise(outPaise)})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setPayForm((p) => ({
                          ...p,
                          amountInr: '',
                          notes: 'Recorded at nursery / over call',
                          confirmed: false,
                        }))
                      }
                      className={`px-3 py-1.5 rounded-lg border font-semibold transition-colors ${
                        payForm.amountInr !== advInr && payForm.amountInr !== remInr
                          ? 'bg-[#14452B] text-white border-[#14452B]'
                          : 'bg-white text-[#17231C] border-stone-300 hover:bg-stone-50'
                      }`}
                    >
                      Custom Amount
                    </button>
                  </div>
                </div>
              );
            })()}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold mb-1">Method</label>
              <select
                value={payForm.paymentMethod}
                onChange={(e) => setPayForm({ ...payForm, paymentMethod: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              >
                <option value="CASH_AT_NURSERY">Cash at Nursery</option>
                <option value="UPI">UPI</option>
                <option value="BANK_TRANSFER">Bank Transfer</option>
                <option value="NEFT_RTGS_IMPS">NEFT / RTGS / IMPS</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold mb-1">Credited Amount (₹)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="Enter exact bank-credited amount"
                value={payForm.amountInr}
                onChange={(e) => setPayForm({ ...payForm, amountInr: e.target.value, confirmed: false })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">UTR / Bank / Receipt Reference</label>
              <input
                type="text"
                required
                value={payForm.transactionReference}
                onChange={(e) => setPayForm({ ...payForm, transactionReference: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Credit Date</label>
              <input
                type="date"
                required
                value={payForm.paymentDate}
                onChange={(e) => setPayForm({ ...payForm, paymentDate: e.target.value })}
                className="w-full px-3 py-2 rounded-lg border border-stone-300"
              />
            </div>
          </div>
          <div>
            <label className="block font-semibold mb-1">Note</label>
            <input
              type="text"
              value={payForm.notes}
              onChange={(e) => setPayForm({ ...payForm, notes: e.target.value })}
              className="w-full px-3 py-2 rounded-lg border border-stone-300"
            />
          </div>
          <label className="flex items-start gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-950 font-semibold cursor-pointer">
            <input
              type="checkbox"
              checked={payForm.confirmed}
              onChange={(e) => setPayForm({ ...payForm, confirmed: e.target.checked })}
              className="mt-0.5"
            />
            <span>
              I confirm I verified{' '}
              <strong>
                {parseRupees(payForm.amountInr) > 0n
                  ? formatInrFromPaise(parseRupees(payForm.amountInr))
                  : 'the exact amount'}
              </strong>{' '}
              actually credited in the bank/cash ledger for <strong>{detail?.publicReference}</strong>.
            </span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setShowRecordPay(false)}
              className="px-4 py-2 rounded-lg border border-stone-300 font-semibold"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!payForm.confirmed || !(parseRupees(payForm.amountInr) > 0n) || recordingPay}
              className="px-4 py-2 rounded-lg bg-[#14452B] text-white font-bold disabled:opacity-50"
            >
              {recordingPay ? 'Posting...' : 'Verify & Post to Ledger'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Manual Booking Modal */}
      <Modal
        open={showManual}
        onClose={() => setShowManual(false)}
        title="Create Manual Booking"
        subtitle="Creates an atomic 24-hour reservation with a 10% advance requirement."
      >
        <form onSubmit={submitManual} className="space-y-4 text-xs">
          {manualErr && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800">{manualErr}</div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1">
                <label className="font-bold uppercase tracking-wider text-[#17231C]/70">Customer</label>
                <button
                  type="button"
                  onClick={() => setShowNewCustomer((v) => !v)}
                  className="text-[11px] font-bold text-[#14452B] hover:underline"
                >
                  {showNewCustomer ? 'Cancel New Customer' : '+ Add New Customer'}
                </button>
              </div>
              <select
                required
                value={manualForm.customerId}
                onChange={(e) => setManualForm({ ...manualForm, customerId: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200"
              >
                <option value="">Select customer...</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.fullName} ({c.mobile})
                  </option>
                ))}
              </select>
            </div>

            {showNewCustomer && (
              <div className="sm:col-span-2 p-3.5 rounded-xl bg-[#F6F4EC] border border-[#14452B]/20 space-y-2.5">
                <p className="font-bold text-[#14452B]">New Grower / Customer</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <input
                    type="text"
                    placeholder="Full Name *"
                    value={newCustomer.fullName}
                    onChange={(e) => setNewCustomer({ ...newCustomer, fullName: e.target.value })}
                    className="px-3 py-2 rounded-lg bg-white border border-stone-200"
                  />
                  <input
                    type="tel"
                    placeholder="Mobile *"
                    value={newCustomer.mobile}
                    onChange={(e) => setNewCustomer({ ...newCustomer, mobile: e.target.value })}
                    className="px-3 py-2 rounded-lg bg-white border border-stone-200"
                  />
                  <input
                    type="email"
                    placeholder="Email (optional)"
                    value={newCustomer.email}
                    onChange={(e) => setNewCustomer({ ...newCustomer, email: e.target.value })}
                    className="px-3 py-2 rounded-lg bg-white border border-stone-200"
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={savingCustomer}
                    onClick={handleCreateCustomer}
                    className="px-3.5 py-1.5 rounded-lg bg-[#14452B] text-white font-semibold disabled:opacity-60"
                  >
                    {savingCustomer ? 'Saving...' : 'Save & Select Customer'}
                  </button>
                </div>
              </div>
            )}

            <div>
              <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">Season</label>
              <select
                required
                value={manualForm.seasonId}
                onChange={(e) => setManualForm({ ...manualForm, seasonId: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200"
              >
                {seasons.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                Plant Variety
              </label>
              <select
                required
                value={manualForm.plantVarietyId}
                onChange={(e) => setManualForm({ ...manualForm, plantVarietyId: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200"
              >
                {varieties.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">Quantity</label>
              <input
                type="number"
                min={1}
                required
                value={manualForm.quantity}
                onChange={(e) => setManualForm({ ...manualForm, quantity: Number(e.target.value) })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200"
              />
            </div>

            <div>
              <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">Source</label>
              <select
                value={manualForm.bookingSource}
                onChange={(e) => setManualForm({ ...manualForm, bookingSource: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200"
              >
                <option value="TELEPHONE">Telephone</option>
                <option value="WHATSAPP">WhatsApp</option>
                <option value="FARM_VISIT">Farm Visit</option>
                <option value="ADMIN_MANUAL">Admin Manual</option>
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="block font-bold uppercase tracking-wider text-[#17231C]/70 mb-1">
                Delivery Method
              </label>
              <select
                value={manualForm.deliveryPreference}
                onChange={(e) => setManualForm({ ...manualForm, deliveryPreference: e.target.value })}
                className="w-full px-3 py-2 rounded-xl bg-[#F6F4EC] border border-stone-200"
              >
                <option value="TRANSPORTER_DELIVERY">Transporter Delivery</option>
                <option value="SELF_PICKUP">Nursery Self-Pickup</option>
              </select>
            </div>
          </div>

          {/* Summary immediately above Reserve & Create */}
          <div className="bg-[#F6F4EC] border border-[#14452B]/20 rounded-xl p-3.5 grid grid-cols-2 sm:grid-cols-3 gap-3">
            <div>
              <p className="text-[#17231C]/60">Variety Price</p>
              <p className="font-bold">
                {unitPricePaise > 0n ? `${formatInrFromPaise(unitPricePaise)} / plant` : 'Not set'}
              </p>
            </div>
            <div>
              <p className="text-[#17231C]/60">Current Sellable Stock</p>
              <p className="font-bold">{selectedVariety?.availableQty ?? '—'}</p>
            </div>
            <div>
              <p className="text-[#17231C]/60">Estimated Total</p>
              <p className="font-bold text-[#14452B]">{formatInrFromPaise(estTotalPaise)}</p>
            </div>
            <div>
              <p className="text-[#17231C]/60">10% Required Advance</p>
              <p className="font-bold text-amber-900">{formatInrFromPaise(estAdvancePaise)}</p>
            </div>
            <div>
              <p className="text-[#17231C]/60">24h Hold Expiry (IST)</p>
              <p className="font-semibold">{formatIstDateTime(previewHoldExpiry)}</p>
            </div>
            <div>
              <p className="text-[#17231C]/60">Delivery Method</p>
              <p className="font-semibold">
                {manualForm.deliveryPreference === 'SELF_PICKUP' ? 'Self-Pickup' : 'Transporter'}
              </p>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-stone-200">
            <button
              type="button"
              onClick={() => setShowManual(false)}
              className="px-4 py-2 rounded-xl border border-stone-300 font-semibold"
            >
              Cancel
            </button>
            <button type="submit" className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">
              Reserve &amp; Create
            </button>
          </div>
        </form>
      </Modal>
      {detail && (
        <BookingDocumentModal
          doc={activeDoc}
          onClose={() => setActiveDoc(null)}
          bookingReference={detail.publicReference}
          customerName={detail.customer.fullName}
          customerMobile={detail.customer.mobile}
          customerEmail={detail.customer.email}
          seasonName={detail.season.name}
          deliveryPreference={detail.deliveryPreference}
          requiredAdvancePaise={detail.requiredAdvancePaise}
          subtotalPaise={detail.subtotalPaise}
          deliveryChargePaise={detail.deliveryChargePaise}
          packedWeightKg={detail.packedWeightKg}
          items={detail.items.map((it) => ({
            varietyName: it.varietyNameSnapshot,
            quantity: it.quantity,
            unitPricePaise: it.unitPricePaise,
            lineTotalPaise: it.lineTotalPaise,
          }))}
          verifiedPayments={detail.payments
            .filter((p) => p.status === 'VERIFIED' && BigInt(p.currentlyCreditedPaise || '0') > 0n)
            .map((p) => ({
              publicReference: p.publicReference,
              paymentMethod: p.paymentMethod,
              transactionReference: p.transactionReference,
              amountPaise: p.currentlyCreditedPaise,
              paymentDate: p.paymentDate,
            }))}
          netVerifiedPaise={detail.netVerifiedPaise}
          outstandingPaise={detail.outstandingPaise}
        />
      )}
    </div>
  );
}
