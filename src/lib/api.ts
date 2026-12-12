import { getSupabaseAccessToken } from './supabase';

export interface ApiResponse<T> {
  ok: boolean;
  requestId?: string;
  data?: T;
  error?: {
    code: string;
    message: string;
    details?: unknown;
  };
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined) ?? '';

interface CacheEntry {
  data: unknown;
  ts: number;
}

const PUBLIC_CACHE_PREFIXES = ['/plants', '/seasons', '/company', '/policies/', '/i18n/'];

const getCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();
const CACHE_TTL_MS = 45_000;
const STALE_MS = 5_000;
let sessionGeneration = 0;
let sessionAbortController = new AbortController();

function isPublicCacheable(path: string): boolean {
  return PUBLIC_CACHE_PREFIXES.some((p) => path.startsWith(p));
}

export function bumpSessionGeneration() {
  sessionGeneration += 1;
  sessionAbortController.abort();
  sessionAbortController = new AbortController();
  getCache.clear();
  inFlight.clear();
}

export function invalidateApiCache(prefix?: string) {
  if (!prefix) {
    getCache.clear();
    return;
  }
  for (const key of getCache.keys()) {
    if (key.includes(prefix)) getCache.delete(key);
  }
}

async function rawFetch<T>(path: string, init?: RequestInit, genAtStart?: number): Promise<T> {
  const token = getSupabaseAccessToken();
  const timeoutCtrl = new AbortController();
  const timeoutMs = path.startsWith('/auth/otp/') ? 25_000 : 15_000;
  const timeoutId = window.setTimeout(() => timeoutCtrl.abort('TIMEOUT'), timeoutMs);
  const onSessionAbort = () => timeoutCtrl.abort('SESSION_CHANGED');
  sessionAbortController.signal.addEventListener('abort', onSessionAbort, { once: true });

  const signal = init?.signal ?? timeoutCtrl.signal;
  let res: Response;
  try {
    res = await fetch(`${API_BASE}/api/v1${path}`, {
      ...init,
      signal,
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch (err) {
    if (timeoutCtrl.signal.aborted && timeoutCtrl.signal.reason === 'TIMEOUT') {
      throw new Error('Request timed out. Please check your connection and retry.');
    }
    throw err;
  } finally {
    window.clearTimeout(timeoutId);
    sessionAbortController.signal.removeEventListener('abort', onSessionAbort);
  }

  if (genAtStart !== undefined && genAtStart !== sessionGeneration) {
    throw new Error('Session changed');
  }

  const json = (await res.json()) as ApiResponse<T>;
  if (!res.ok || !json.ok) {
    throw new Error(json.error?.message ?? `Request failed (${res.status})`);
  }
  return json.data as T;
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method !== 'GET') {
    const result = await rawFetch<T>(path, init);
    getCache.clear();
    return result;
  }

  const gen = sessionGeneration;
  const publicOnly = isPublicCacheable(path);
  if (!publicOnly) {
    // Never serve stale cached responses for authenticated/private routes (admin, bookings, payments, account).
    return rawFetch<T>(path, init, gen);
  }

  const cacheKey = `pub:${path}`;

  const now = Date.now();
  const cached = getCache.get(cacheKey);
  if (cached && now - cached.ts < CACHE_TTL_MS) {
    if (now - cached.ts > STALE_MS && !inFlight.has(cacheKey)) {
      const bg = rawFetch<T>(path, init, gen)
        .then((fresh) => {
          if (sessionGeneration === gen) {
            getCache.set(cacheKey, { data: fresh, ts: Date.now() });
          }
          return fresh;
        })
        .catch(() => cached.data as T)
        .finally(() => inFlight.delete(cacheKey));
      inFlight.set(cacheKey, bg);
    }
    return cached.data as T;
  }

  const existing = inFlight.get(cacheKey);
  if (existing) {
    return existing as Promise<T>;
  }

  const req = rawFetch<T>(path, init, gen)
    .then((fresh) => {
      if (sessionGeneration === gen) {
        getCache.set(cacheKey, { data: fresh, ts: Date.now() });
      }
      return fresh;
    })
    .finally(() => inFlight.delete(cacheKey));

  inFlight.set(cacheKey, req);
  return req;
}

export function prefetchApi(path: string) {
  if (!isPublicCacheable(path)) return;
  const cacheKey = `pub:${path}`;
  if (!getCache.has(cacheKey) && !inFlight.has(cacheKey)) {
    void apiFetch(path).catch(() => {});
  }
}

export function formatInrFromPaise(paiseInput: string | number | bigint | null | undefined): string {
  if (paiseInput === null || paiseInput === undefined) return '₹0';
  const paise = typeof paiseInput === 'bigint' ? paiseInput : BigInt(String(paiseInput));
  const negative = paise < 0n;
  const abs = negative ? -paise : paise;
  const rupees = abs / 100n;
  const rem = abs % 100n;
  const formatted = rupees.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const suffix = rem === 0n ? '' : `.${rem.toString().padStart(2, '0')}`;
  return `${negative ? '-' : ''}₹${formatted}${suffix}`;
}

export function formatIstDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  })} IST`;
}

export function formatIstDate(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function getBookingStatusDisplay(
  bookingStatus: string,
  operationalHoldReason?: string | null,
): { label: string; tone: 'emerald' | 'amber' | 'red' | 'stone' } {
  if (operationalHoldReason === 'PAYMENT_REVERSED_REVIEW_REQUIRED') {
    return { label: 'Payment reversed / needs review', tone: 'red' };
  }
  if (operationalHoldReason === 'PAYMENT_REVERSED_AFTER_HANDOVER') {
    return { label: 'Payment reversed after handover', tone: 'red' };
  }
  switch (bookingStatus) {
    case 'CONFIRMED':
      return { label: 'Confirmed', tone: 'emerald' };
    case 'AWAITING_ADVANCE':
      return { label: 'Awaiting advance', tone: 'amber' };
    case 'ADVANCE_UNDER_REVIEW':
      return { label: 'Payment under review', tone: 'amber' };
    case 'EXPIRED':
      return { label: 'Hold expired', tone: 'red' };
    case 'CANCELLATION_REQUESTED':
      return { label: 'Cancellation requested', tone: 'amber' };
    case 'CANCELLED':
      return { label: 'Cancelled', tone: 'stone' };
    case 'COMPLETED':
      return { label: 'Completed', tone: 'emerald' };
    default:
      return { label: bookingStatus, tone: 'stone' };
  }
}

export function getPaymentStatusDisplay(
  paymentStatus: string,
  opts?: {
    deliveryPreference?: string | null;
    deliveryChargeStatus?: string | null;
    deliveryChargePaise?: string | number | null;
  },
): string {
  const deliveryQuotePending =
    opts?.deliveryPreference === 'TRANSPORTER_DELIVERY' &&
    (opts?.deliveryChargeStatus !== 'QUOTED' || opts?.deliveryChargePaise == null);
  if ((paymentStatus === 'FULLY_PAID' || paymentStatus === 'OVERPAID') && deliveryQuotePending) {
    return 'Plant amount paid · delivery quote pending';
  }
  switch (paymentStatus) {
    case 'UNPAID':
      return 'Unpaid';
    case 'ADVANCE_PARTIALLY_PAID':
      return 'Advance partially verified';
    case 'ADVANCE_PAID':
      return 'Advance verified (balance due)';
    case 'PARTIALLY_PAID':
      return 'Partially paid (balance due)';
    case 'FULLY_PAID':
      return 'Paid in full';
    case 'OVERPAID':
      return 'Overpaid (excess held)';
    default:
      return paymentStatus;
  }
}

export function getFulfilmentStatusDisplay(fulfilmentStatus: string): string {
  switch (fulfilmentStatus) {
    case 'NOT_STARTED':
      return 'Not started';
    case 'PREPARING':
      return 'Preparing / QC pending';
    case 'READY':
      return 'Plants QC ready';
    case 'PARTIALLY_DISPATCHED':
      return 'Partially dispatched';
    case 'DISPATCHED':
      return 'Dispatched';
    case 'DELIVERED':
      return 'Delivered';
    case 'COLLECTED':
      return 'Collected (Self-pickup)';
    case 'COMPLETED':
      return 'Handover completed';
    default:
      return fulfilmentStatus;
  }
}
