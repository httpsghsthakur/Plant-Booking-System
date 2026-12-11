import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { apiFetch, formatInrFromPaise, formatIstDate, formatIstDateTime } from '../../lib/api';
import { Modal } from '../../components/Modal';

type QueueKey =
  | 'URGENT'
  | 'PAYMENTS_TO_REVIEW'
  | 'BALANCES_TO_REQUEST'
  | 'PLANT_PREP'
  | 'READY_FOR_HANDOVER'
  | 'EXCEPTIONS';

interface WorkTask {
  taskId: string;
  queue: Exclude<QueueKey, 'URGENT'>;
  isUrgent: boolean;
  bookingId: string;
  publicReference: string;
  customerName: string;
  customerLang: string;
  varietySummary: string;
  totalQuantity: number;
  totalPaise: string;
  requiredAdvancePaise: string;
  netVerifiedPaise: string;
  outstandingPaise: string;
  bookingStatus: string;
  paymentStatus: string;
  fulfilmentStatus: string;
  operationalHoldReason?: string | null;
  deliveryPreference: string;
  seasonId: string;
  seasonName: string;
  locationName: string;
  dueAt: string;
  defaultOwner: string;
  assignedStaffId?: string | null;
  assignedToMe: boolean;
  readinessLabel: string;
  assignedLotQty: number;
  blockerReason?: string | null;
  primaryAction: { code: string; label: string };
  pendingPayment?: {
    id: string;
    publicReference: string;
    paymentMethod: string;
    claimedAmountPaise: string;
    transactionReference: string;
    status: string;
    createdAt: string;
  } | null;
  lastBalanceRequestedAt?: string | null;
}

interface TodaysWorkResponse {
  lastUpdatedAt: string;
  permissions: {
    canVerifyPayment: boolean;
    canViewPayment: boolean;
    canReversePayment: boolean;
    canManageInventory: boolean;
    canDispatch: boolean;
    canViewBookings: boolean;
  };
  counts: {
    urgent: number;
    paymentsToReview: number;
    balancesToRequest: number;
    plantPrep: number;
    readyForHandover: number;
    exceptions: number;
  };
  tasks: WorkTask[];
  upcomingSchedule: Array<{
    bookingId: string;
    publicReference: string;
    customerName: string;
    varietySummary: string;
    deliveryPreference: string;
    scheduledAt: string;
  }>;
}

const FILTER_STORAGE_KEY = 'kgn_todays_work_filters_v1';

function loadSavedFilters() {
  try {
    const raw = sessionStorage.getItem(FILTER_STORAGE_KEY);
    if (raw) return JSON.parse(raw) as { queue?: QueueKey; seasonId?: string; locationId?: string; scope?: 'ALL' | 'MINE' };
  } catch {
    // ignore
  }
  return {};
}

export function AdminTodaysWorkPage() {
  const saved = useMemo(loadSavedFilters, []);
  const [queue, setQueue] = useState<QueueKey>(saved.queue ?? 'URGENT');
  const [seasonId, setSeasonId] = useState<string>(saved.seasonId ?? '');
  const [locationId, setLocationId] = useState<string>(saved.locationId ?? '');
  const [scope, setScope] = useState<'ALL' | 'MINE'>(saved.scope ?? 'ALL');
  const [search, setSearch] = useState('');

  const [data, setData] = useState<TodaysWorkResponse | null>(null);
  const [seasons, setSeasons] = useState<Array<{ id: string; name: string }>>([]);
  const [locations, setLocations] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedTask, setSelectedTask] = useState<WorkTask | null>(null);
  const [moreOpenId, setMoreOpenId] = useState<string | null>(null);
  const [balancePreviewTask, setBalancePreviewTask] = useState<WorkTask | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);
  const [toast, setToast] = useState('');
  const [err, setErr] = useState('');
  const [retryFn, setRetryFn] = useState<(() => void) | null>(null);

  useEffect(() => {
    try {
      sessionStorage.setItem(FILTER_STORAGE_KEY, JSON.stringify({ queue, seasonId, locationId, scope }));
    } catch {
      // ignore
    }
  }, [queue, seasonId, locationId, scope]);

  const loadWork = () => {
    setLoading(true);
    setErr('');
    setRetryFn(null);
    const params = new URLSearchParams();
    if (seasonId) params.set('seasonId', seasonId);
    if (locationId) params.set('locationId', locationId);
    params.set('scope', scope);
    if (search.trim()) params.set('q', search.trim());

    apiFetch<TodaysWorkResponse>(`/admin/todays-work?${params.toString()}`)
      .then((res) => {
        setData(res);
        if (selectedTask) {
          const updated = res.tasks.find((t) => t.taskId === selectedTask.taskId) ?? null;
          setSelectedTask(updated);
        }
      })
      .catch((e) => {
        setErr(e instanceof Error ? e.message : 'Connection failed while loading Today’s Work.');
        setRetryFn(() => loadWork);
      })
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    apiFetch<Array<{ id: string; name: string }>>('/admin/seasons').then(setSeasons).catch(() => {});
    apiFetch<Array<{ id: string; name: string }>>('/admin/inventory/locations').then(setLocations).catch(() => {});
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(loadWork, search ? 180 : 0);
    return () => window.clearTimeout(timer);
  }, [seasonId, locationId, scope, search]);

  const visibleTasks = useMemo(() => {
    if (!data) return [];
    if (queue === 'URGENT') return data.tasks.filter((t) => t.isUrgent);
    return data.tasks.filter((t) => t.queue === queue);
  }, [data, queue]);

  const handleAssignToMe = async (task: WorkTask) => {
    setBusyTaskId(task.taskId);
    setErr('');
    setToast('');
    try {
      await apiFetch(`/admin/todays-work/${task.bookingId}/assign-to-me`, { method: 'POST' });
      setToast(`Assigned ${task.publicReference} to you.`);
      loadWork();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to assign task.');
      setRetryFn(() => () => handleAssignToMe(task));
    } finally {
      setBusyTaskId(null);
    }
  };

  const confirmRequestBalance = async () => {
    if (!balancePreviewTask) return;
    const task = balancePreviewTask;
    setBusyTaskId(task.taskId);
    setErr('');
    setToast('');
    try {
      await apiFetch(`/admin/todays-work/${task.bookingId}/request-balance`, { method: 'POST' });
      setBalancePreviewTask(null);
      setToast(`Balance request recorded for ${task.publicReference}.`);
      loadWork();
    } catch (e) {
      setBalancePreviewTask(null);
      setErr(e instanceof Error ? e.message : 'Failed to send balance request.');
      setRetryFn(() => () => setBalancePreviewTask(task));
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleMarkReady = async (task: WorkTask) => {
    setBusyTaskId(task.taskId);
    setErr('');
    setToast('');
    try {
      await apiFetch(`/admin/dispatch/${task.bookingId}/ready`, { method: 'POST' });
      setToast(`Marked plants ready for ${task.publicReference}.`);
      loadWork();
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Could not mark plants ready.');
      setRetryFn(() => () => handleMarkReady(task));
    } finally {
      setBusyTaskId(null);
    }
  };

  const renderPrimaryAction = (task: WorkTask, fullWidth = false) => {
    const baseCls = `px-3.5 py-2 rounded-lg text-xs font-bold transition-colors ${fullWidth ? 'w-full text-center' : ''}`;
    const busy = busyTaskId === task.taskId;

    if (task.primaryAction.code === 'REVIEW_PROOF') {
      if (!data?.permissions.canVerifyPayment) {
        return (
          <span className="text-[11px] font-semibold text-amber-800 px-2.5 py-1 rounded bg-amber-50 border border-amber-200">
            Payment review needed
          </span>
        );
      }
      return (
        <Link to="/admin/payments/verification" className={`${baseCls} bg-[#14452B] text-white hover:bg-[#0F3822] inline-block`}>
          Review proof
        </Link>
      );
    }

    if (task.primaryAction.code === 'REQUEST_BALANCE') {
      if (task.lastBalanceRequestedAt) {
        return (
          <span className="text-[11px] font-semibold text-emerald-800 px-2.5 py-1.5 rounded bg-emerald-50 border border-emerald-200">
            Requested on {formatIstDate(task.lastBalanceRequestedAt)}
          </span>
        );
      }
      return (
        <button
          type="button"
          disabled={busy}
          onClick={(e) => {
            e.stopPropagation();
            setBalancePreviewTask(task);
          }}
          className={`${baseCls} bg-[#14452B] text-white hover:bg-[#0F3822] disabled:opacity-50`}
        >
          {task.primaryAction.label}
        </button>
      );
    }

    if (task.primaryAction.code === 'SET_DELIVERY_CHARGE') {
      return (
        <Link
          to={`/admin/bookings?q=${encodeURIComponent(task.publicReference)}`}
          className={`${baseCls} bg-amber-600 text-white hover:bg-amber-700 inline-block`}
        >
          Set delivery charge
        </Link>
      );
    }

    if (task.primaryAction.code === 'ASSIGN_LOT') {
      return (
        <Link to="/admin/dispatch?filter=QC_PENDING" className={`${baseCls} bg-[#14452B] text-white hover:bg-[#0F3822] inline-block`}>
          Assign lot
        </Link>
      );
    }

    if (task.primaryAction.code === 'MARK_READY') {
      return (
        <button
          type="button"
          disabled={busy || !data?.permissions.canDispatch}
          onClick={(e) => {
            e.stopPropagation();
            handleMarkReady(task);
          }}
          className={`${baseCls} bg-[#14452B] text-white hover:bg-[#0F3822] disabled:opacity-50`}
        >
          Mark plants ready
        </button>
      );
    }

    if (task.primaryAction.code === 'RECORD_HANDOVER') {
      return (
        <Link to="/admin/dispatch?filter=READY" className={`${baseCls} bg-[#14452B] text-white hover:bg-[#0F3822] inline-block`}>
          {task.primaryAction.label}
        </Link>
      );
    }

    return (
      <Link to="/admin/bookings?status=BLOCKED" className={`${baseCls} bg-red-700 text-white hover:bg-red-800 inline-block`}>
        Review exception
      </Link>
    );
  };

  const tabs: Array<{ key: QueueKey; label: string; count: number }> = [
    { key: 'URGENT', label: 'Urgent', count: data?.counts.urgent ?? 0 },
    { key: 'PAYMENTS_TO_REVIEW', label: 'Payments to review', count: data?.counts.paymentsToReview ?? 0 },
    { key: 'BALANCES_TO_REQUEST', label: 'Balances to request', count: data?.counts.balancesToRequest ?? 0 },
    { key: 'PLANT_PREP', label: 'Plant prep', count: data?.counts.plantPrep ?? 0 },
    { key: 'READY_FOR_HANDOVER', label: 'Ready for handover', count: data?.counts.readyForHandover ?? 0 },
    { key: 'EXCEPTIONS', label: 'Exceptions', count: data?.counts.exceptions ?? 0 },
  ];

  return (
    <div className="space-y-5">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold text-[#17231C]">Today’s Work</h1>
            <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 text-[11px] font-semibold">
              Staging Queue
            </span>
          </div>
          <p className="text-xs text-[#17231C]/65">
            Last updated: {data ? formatIstDateTime(data.lastUpdatedAt) : 'Loading...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-[#17231C]/45" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search booking or customer..."
              className="pl-9 pr-3 py-2 rounded-lg bg-white border border-stone-200 text-xs w-56 sm:w-64"
            />
          </div>
          <Link
            to="/admin/bookings?new=1"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#14452B] text-white text-xs font-semibold hover:bg-[#0F3822]"
          >
            <Plus className="w-3.5 h-3.5" /> New booking
          </Link>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 text-xs">
        <select
          aria-label="Season filter"
          value={seasonId}
          onChange={(e) => setSeasonId(e.target.value)}
          className="px-3 py-1.5 rounded-lg bg-white border border-stone-200 font-semibold"
        >
          <option value="">All Seasons</option>
          {seasons.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </select>

        <select
          aria-label="Nursery location filter"
          value={locationId}
          onChange={(e) => setLocationId(e.target.value)}
          className="px-3 py-1.5 rounded-lg bg-white border border-stone-200 font-semibold"
        >
          <option value="">All Nursery Locations</option>
          {locations.map((l) => (
            <option key={l.id} value={l.id}>{l.name}</option>
          ))}
        </select>

        <div className="inline-flex rounded-lg border border-stone-200 bg-white p-0.5">
          <button
            type="button"
            onClick={() => setScope('ALL')}
            className={`px-3 py-1 rounded-md font-semibold ${scope === 'ALL' ? 'bg-[#14452B] text-white' : 'text-[#17231C]/75'}`}
          >
            All work
          </button>
          <button
            type="button"
            onClick={() => setScope('MINE')}
            className={`px-3 py-1 rounded-md font-semibold ${scope === 'MINE' ? 'bg-[#14452B] text-white' : 'text-[#17231C]/75'}`}
          >
            My work
          </button>
        </div>

        <button
          type="button"
          onClick={loadWork}
          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-stone-200 bg-white font-semibold hover:bg-stone-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {/* Queue Tabs */}
      <div className="flex flex-wrap gap-2 text-xs">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => setQueue(t.key)}
            className={`px-3.5 py-1.5 rounded-full font-semibold border transition-colors ${
              queue === t.key
                ? 'bg-[#14452B] text-white border-[#14452B]'
                : 'bg-white text-[#17231C]/80 border-stone-200 hover:bg-stone-50'
            }`}
          >
            {t.label} ({t.count})
          </button>
        ))}
      </div>

      {toast && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {err && (
        <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs font-semibold flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {err}
          </span>
          {retryFn && (
            <button type="button" onClick={retryFn} className="px-3 py-1 rounded-lg bg-red-700 text-white font-bold">
              Retry
            </button>
          )}
        </div>
      )}

      {/* Main Split: Work List + Right-Side Details Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className={`${selectedTask ? 'lg:col-span-7' : 'lg:col-span-12'} space-y-3`}>
          {loading && !data ? (
            <div className="bg-white rounded-xl border border-stone-200 p-8 text-center text-xs text-[#17231C]/60">
              Loading today’s work...
            </div>
          ) : visibleTasks.length === 0 ? (
            <div className="bg-white rounded-xl border border-stone-200 p-8 text-center text-xs text-[#17231C]/65">
              No open tasks in <strong>{tabs.find((t) => t.key === queue)?.label}</strong> for the selected filters.
            </div>
          ) : (
            visibleTasks.map((task) => {
              const duePaise = BigInt(task.outstandingPaise);
              const summaryLine = `${duePaise === 0n ? 'Paid in full' : `${formatInrFromPaise(duePaise)} due`} · ${task.readinessLabel}`;
              const isSelected = selectedTask?.taskId === task.taskId;
              return (
                <div
                  key={task.taskId}
                  onClick={() => setSelectedTask(task)}
                  className={`bg-white rounded-xl border p-4 transition-colors cursor-pointer flex flex-wrap items-center justify-between gap-3 ${
                    isSelected ? 'border-[#14452B] ring-1 ring-[#14452B]/20' : 'border-stone-200 hover:border-[#14452B]/40'
                  }`}
                >
                  <div className="space-y-1 text-xs min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-sm text-[#14452B]">{task.publicReference}</span>
                      <span className="font-semibold text-[#17231C]">{task.customerName}</span>
                      <span className="px-2 py-0.5 rounded bg-[#F6F4EC] text-[#17231C]/75 font-semibold">
                        Owner: {task.assignedToMe ? 'You' : task.defaultOwner}
                      </span>
                      {task.isUrgent && (
                        <span className="px-2 py-0.5 rounded bg-amber-100 text-amber-900 font-bold">Urgent</span>
                      )}
                    </div>
                    <p className="text-[#17231C]/80">
                      {task.varietySummary} · <strong>{summaryLine}</strong>
                    </p>
                    <p className="text-[11px] text-[#17231C]/60">
                      {task.locationName} · Due: {formatIstDateTime(task.dueAt)}
                    </p>
                    {task.blockerReason && (
                      <p className="text-[11px] text-amber-900 font-medium">{task.blockerReason}</p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 relative">
                    {renderPrimaryAction(task)}
                    <button
                      type="button"
                      aria-label="More actions"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMoreOpenId(moreOpenId === task.taskId ? null : task.taskId);
                      }}
                      className="p-2 rounded-lg border border-stone-200 hover:bg-stone-50"
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                    {moreOpenId === task.taskId && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-0 top-10 z-20 w-44 bg-white rounded-xl border border-stone-200 shadow-lg py-1 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setMoreOpenId(null);
                            handleAssignToMe(task);
                          }}
                          className="w-full text-left px-3 py-2 hover:bg-stone-50 flex items-center gap-1.5 font-medium"
                        >
                          <UserCheck className="w-3.5 h-3.5" /> Assign to me
                        </button>
                        <Link
                          to={`/admin/bookings?q=${encodeURIComponent(task.publicReference)}`}
                          className="block px-3 py-2 hover:bg-stone-50 font-medium"
                        >
                          Open in Bookings
                        </Link>
                        <Link to="/admin/dispatch" className="block px-3 py-2 hover:bg-stone-50 font-medium">
                          Open in Dispatch
                        </Link>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}

          {/* Small Upcoming Pickups & Dispatches list */}
          {data && data.upcomingSchedule.length > 0 && (
            <div className="bg-white rounded-xl border border-stone-200 p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <h2 className="font-bold text-[#14452B] flex items-center gap-1.5">
                  <Calendar className="w-4 h-4" /> Upcoming Pickups &amp; Dispatches
                </h2>
                <Link to="/admin/dispatch" className="font-semibold text-[#14452B] hover:underline">
                  Open full schedule →
                </Link>
              </div>
              <div className="divide-y divide-stone-100">
                {data.upcomingSchedule.map((item) => (
                  <div key={item.bookingId} className="py-2 flex flex-wrap justify-between gap-2">
                    <span>
                      <strong>{item.publicReference}</strong> · {item.customerName} ({item.varietySummary})
                    </span>
                    <span className="text-[#17231C]/65">
                      {item.deliveryPreference === 'SELF_PICKUP' ? 'Self-Pickup' : 'Transporter'} · {formatIstDate(item.scheduledAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right-side Details Panel (Desktop) / Full-Screen Sheet (Mobile) */}
        {selectedTask && (
          <div className="fixed inset-0 z-40 lg:static lg:z-auto lg:col-span-5 bg-white lg:rounded-2xl lg:border lg:border-stone-200 flex flex-col max-h-screen lg:max-h-[82vh] shadow-xl lg:shadow-xs">
            <div className="flex items-center justify-between p-4 border-b border-stone-200">
              <div>
                <h2 className="font-bold text-base text-[#14452B]">{selectedTask.publicReference}</h2>
                <p className="text-xs text-[#17231C]/65">
                  {selectedTask.customerName} • {selectedTask.seasonName}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedTask(null)} className="p-1.5 rounded-lg hover:bg-stone-100">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto flex-1 text-xs">
              <div className="bg-[#F6F4EC] p-3.5 rounded-xl space-y-1.5">
                <p className="font-bold text-[#14452B]">Order Summary</p>
                <p>{selectedTask.varietySummary}</p>
                <p>Location: {selectedTask.locationName}</p>
                <p>Delivery: {selectedTask.deliveryPreference === 'SELF_PICKUP' ? 'Nursery Self-Pickup' : 'Transporter Delivery'}</p>
              </div>

              <div className="bg-[#F6F4EC] p-3.5 rounded-xl space-y-1.5">
                <p className="font-bold text-[#14452B]">Money Received &amp; Due</p>
                <div className="flex justify-between">
                  <span>Order Total</span>
                  <strong>{formatInrFromPaise(selectedTask.totalPaise)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Net Verified Received</span>
                  <strong className="text-emerald-800">{formatInrFromPaise(selectedTask.netVerifiedPaise)}</strong>
                </div>
                <div className="flex justify-between">
                  <span>Remaining Balance</span>
                  <strong className="text-amber-900">{formatInrFromPaise(selectedTask.outstandingPaise)}</strong>
                </div>
              </div>

              <div className="bg-[#F6F4EC] p-3.5 rounded-xl space-y-1">
                <p className="font-bold text-[#14452B]">Lot &amp; QC Readiness</p>
                <p className="font-semibold">{selectedTask.readinessLabel}</p>
                <p className="text-[#17231C]/70">Assigned lot quantity: {selectedTask.assignedLotQty} plants</p>
              </div>

              {selectedTask.pendingPayment && data?.permissions.canViewPayment && (
                <div className="border border-amber-200 bg-amber-50 p-3.5 rounded-xl space-y-1">
                  <p className="font-bold text-amber-950">Unresolved Payment Submission</p>
                  <p>
                    {selectedTask.pendingPayment.publicReference} · Claimed{' '}
                    {formatInrFromPaise(selectedTask.pendingPayment.claimedAmountPaise)} ({selectedTask.pendingPayment.paymentMethod})
                  </p>
                  <p className="font-mono">UTR: {selectedTask.pendingPayment.transactionReference}</p>
                </div>
              )}

              {!data?.permissions.canViewPayment && selectedTask.queue === 'PAYMENTS_TO_REVIEW' && (
                <div className="border border-stone-200 bg-stone-50 p-3 rounded-xl text-[#17231C]/75">
                  Payment verification is blocking this order. Only authorized payment reviewers can view receipts and credit transfers.
                </div>
              )}
            </div>

            {/* Bottom Action Bar (always visible on mobile & desktop) */}
            <div className="p-4 border-t border-stone-200 space-y-2 bg-white">
              {selectedTask.blockerReason && (
                <p className="text-xs font-semibold text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                  {selectedTask.blockerReason}
                </p>
              )}
              {renderPrimaryAction(selectedTask, true)}
            </div>
          </div>
        )}
      </div>

      {/* Request Balance Preview Modal */}
      <Modal
        open={Boolean(balancePreviewTask)}
        onClose={() => setBalancePreviewTask(null)}
        title={balancePreviewTask ? `Request Balance — ${balancePreviewTask.publicReference}` : 'Request Balance'}
      >
        {balancePreviewTask && (
          <div className="space-y-4 text-xs">
            <div className="bg-[#F6F4EC] p-3.5 rounded-xl space-y-1.5">
              <p><strong>Recipient:</strong> {balancePreviewTask.customerName}</p>
              <p><strong>Amount Due:</strong> {formatInrFromPaise(balancePreviewTask.outstandingPaise)}</p>
              <p><strong>Due Before:</strong> {formatIstDateTime(balancePreviewTask.dueAt)}</p>
              <p><strong>Language:</strong> {balancePreviewTask.customerLang === 'hi' ? 'Hindi (hi)' : 'English (en)'}</p>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setBalancePreviewTask(null)} className="px-4 py-2 rounded-xl border border-stone-300 font-semibold">
                Cancel
              </button>
              <button type="button" onClick={confirmRequestBalance} className="px-5 py-2 rounded-xl bg-[#14452B] text-white font-bold">
                Send Balance Request
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
