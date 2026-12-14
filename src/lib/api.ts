import { copy } from '../i18n/copy';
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

const PUBLIC_PATH = /^\/(?:plants|seasons|company|policies|i18n)(?:[/?]|$)/;

const getCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<unknown>>();
const CACHE_TTL_MS = 45_000;
const STALE_MS = 5_000;
let sessionGeneration = 0;
let sessionAbortController = new AbortController();

function isPublicCacheable(path: string): boolean {
  return PUBLIC_PATH.test(path);
}

// Keep public data in this tab only. Private reads may share a pending request,
// but their results are never cached.
export function publicSnapshot<T>(path: string): T | undefined {
  if (!isPublicCacheable(path)) return;
  const entry = getCache.get('pub:' + path);
  if (entry && Date.now() - entry.ts < CACHE_TTL_MS) return entry.data as T;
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
    inFlight.clear();
    return;
  }
  for (const key of inFlight.keys()) {
    if (key.includes(prefix)) inFlight.delete(key);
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
      redirect: 'error',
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

  const hi = document.documentElement.lang === 'hi';
  if (res.status === 401 && /^\/(admin|bookings|account|payments)\//.test(path + '/'))
    window.dispatchEvent(new Event('session-expired'));
  if (res.status === 403)
    throw new Error(hi ? 'इस कार्य की अनुमति नहीं है।' : 'You do not have permission for this action.');
  const json = (await res.json().catch(() => {
    throw new Error(
      hi
        ? `सेवा उपलब्ध नहीं है (HTTP ${res.status})। पुनः प्रयास करें।`
        : `Backend API unavailable (HTTP ${res.status}, non-JSON response). Ensure /api/v1 is routed to the backend server.`,
    );
  })) as ApiResponse<T>;
  if (genAtStart !== undefined && genAtStart !== sessionGeneration) {
    throw new Error('Session changed');
  }
  if (!res.ok || !json.ok) {
    if (path.startsWith('/auth/otp/')) {
      const messages: Record<string, string> = {
        INVALID_OTP: copy(
          'Invalid or expired code. Check your latest email.',
          'कोड गलत है या समाप्त हो गया है। नवीनतम ईमेल देखें।',
        ),
        INVALID_CHALLENGE: copy(
          'Go back and start again for a new code.',
          'नए कोड के लिए पीछे जाकर फिर से शुरू करें।',
        ),
        OTP_COOLDOWN: copy(
          'Wait 60 seconds before requesting another code.',
          'नया कोड माँगने से पहले 60 सेकंड रुकें।',
        ),
        ACCOUNT_TEMP_LOCKED: copy('Try again in 15 minutes.', '15 मिनट बाद पुनः प्रयास करें।'),
        RATE_LIMITED: copy(
          'Too many requests. Wait 15 minutes before trying again.',
          'बहुत अधिक अनुरोध। 15 मिनट बाद पुनः प्रयास करें।',
        ),
        OTP_DELIVERY_FAILED: copy(
          'Email delivery failed. Try again later.',
          'ईमेल नहीं भेजा जा सका। बाद में पुनः प्रयास करें।',
        ),
        AWAITING_CONFIGURATION: copy(
          'Email verification is not configured. Contact support.',
          'ईमेल सत्यापन उपलब्ध नहीं है। सहायता से संपर्क करें।',
        ),
        UNAUTHORIZED: copy('Invalid email or password.', 'ईमेल या पासवर्ड गलत है।'),
        WEAK_PASSWORD: copy(
          'Use 8–128 characters with uppercase, lowercase and a digit.',
          '8–128 अक्षर, बड़े और छोटे अंग्रेज़ी अक्षर और एक अंक रखें।',
        ),
        INVALID_EMAIL: copy('Enter a valid email address.', 'मान्य ईमेल पता दर्ज करें।'),
        INVALID_PROFILE: copy('Check your name and mobile number.', 'अपना नाम और मोबाइल नंबर जाँचें।'),
      };
      throw new Error(
        messages[json.error?.code ?? ''] ??
          copy('Verification unavailable. Please retry.', 'सत्यापन उपलब्ध नहीं है। पुनः प्रयास करें।'),
      );
    }
    throw new Error(json.error?.message ?? `Request failed (${res.status})`);
  }
  // The Express catalogue exposes a season ID. Rust also returns its status inline.
  if (path === '/plants' || path.startsWith('/plants/')) {
    const records = Array.isArray(json.data) ? json.data : [json.data];
    if (records.some((p) => p?.currentSeasonId && !('currentSeasonStatus' in p))) {
      const seasons = await apiFetch<Array<{ id: string; status: string }>>('/seasons', {
        cache: init?.cache,
      });
      for (const p of records)
        if (p && !('currentSeasonStatus' in p))
          p.currentSeasonStatus = seasons.find((s) => s.id === p.currentSeasonId)?.status ?? null;
    }
  }
  return json.data as T;
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  if (method !== 'GET') {
    const result = await rawFetch<T>(path, init);
    getCache.clear();
    inFlight.clear();
    return result;
  }

  const gen = sessionGeneration;
  const cacheable = isPublicCacheable(path) && init?.cache !== 'no-store';
  // A caller-provided signal or headers must never affect another consumer.
  if (init?.signal || init?.headers || init?.cache === 'no-store') return rawFetch<T>(path, init, gen);
  const cacheKey = (cacheable ? 'pub:' : 'private:') + path;
  const cached = cacheable ? getCache.get(cacheKey) : undefined;
  const age = cached ? Date.now() - cached.ts : Infinity;
  if (cached && age < STALE_MS) return cached.data as T;

  let req = inFlight.get(cacheKey) as Promise<T> | undefined;
  if (!req) {
    req = rawFetch<T>(path, init, gen)
      .then((data) => {
        // A mutation or session change may have invalidated this request.
        if (cacheable && sessionGeneration === gen && inFlight.get(cacheKey) === req) {
          getCache.set(cacheKey, { data, ts: Date.now() });
        }
        return data;
      })
      .finally(() => {
        if (inFlight.get(cacheKey) === req) inFlight.delete(cacheKey);
      });
    inFlight.set(cacheKey, req);
  }
  if (cached && age < CACHE_TTL_MS) return req.catch(() => cached.data as T);
  return req;
}

export function prefetchApi(path: string) {
  if (!isPublicCacheable(path)) return;
  const cacheKey = `pub:${path}`;
  if (Date.now() - (getCache.get(cacheKey)?.ts ?? 0) >= STALE_MS && !inFlight.has(cacheKey)) {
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
  const formatted = rupees.toLocaleString('en-IN');
  const suffix = rem === 0n ? '' : `.${rem.toString().padStart(2, '0')}`;
  return `${negative ? '-' : ''}₹${formatted}${suffix}`;
}

export function formatIstDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toLocaleString(document.documentElement.lang === 'hi' ? 'hi-IN' : 'en-IN', {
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
  return d.toLocaleDateString(document.documentElement.lang === 'hi' ? 'hi-IN' : 'en-IN', {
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
    return {
      label: copy('Payment reversed / needs review', 'भुगतान वापस लिया गया / समीक्षा आवश्यक'),
      tone: 'red',
    };
  }
  if (operationalHoldReason === 'PAYMENT_REVERSED_AFTER_HANDOVER') {
    return {
      label: copy('Payment reversed after handover', 'सुपुर्दगी के बाद भुगतान वापस लिया गया'),
      tone: 'red',
    };
  }
  switch (bookingStatus) {
    case 'CONFIRMED':
      return { label: copy('Confirmed', 'पुष्टि हुई'), tone: 'emerald' };
    case 'AWAITING_ADVANCE':
      return { label: copy('Awaiting advance', 'अग्रिम बाकी'), tone: 'amber' };
    case 'ADVANCE_UNDER_REVIEW':
      return { label: copy('Payment under review', 'भुगतान की जाँच जारी'), tone: 'amber' };
    case 'EXPIRED':
      return { label: copy('Hold expired', 'आरक्षण समाप्त'), tone: 'red' };
    case 'CANCELLATION_REQUESTED':
      return { label: copy('Cancellation requested', 'रद्द करने का अनुरोध'), tone: 'amber' };
    case 'CANCELLED':
      return { label: copy('Cancelled', 'रद्द'), tone: 'stone' };
    case 'COMPLETED':
      return { label: copy('Completed', 'पूरा हुआ'), tone: 'emerald' };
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
    return copy('Plant amount paid · delivery quote pending', 'पौधों की राशि मिली · परिवहन शुल्क तय होना बाकी');
  }
  switch (paymentStatus) {
    case 'UNPAID':
      return copy('Unpaid', 'भुगतान बाकी');
    case 'ADVANCE_PARTIALLY_PAID':
      return copy('Advance partially verified', 'आंशिक अग्रिम सत्यापित');
    case 'ADVANCE_PAID':
      return copy('Advance verified (balance due)', 'अग्रिम सत्यापित (शेष देय)');
    case 'PARTIALLY_PAID':
      return copy('Partially paid (balance due)', 'आंशिक भुगतान (शेष देय)');
    case 'FULLY_PAID':
      return copy('Paid in full', 'पूरा भुगतान');
    case 'OVERPAID':
      return copy('Overpaid (excess held)', 'अतिरिक्त राशि जमा');
    default:
      return paymentStatus;
  }
}

export function getFulfilmentStatusDisplay(fulfilmentStatus: string): string {
  switch (fulfilmentStatus) {
    case 'NOT_STARTED':
      return copy('Not started', 'शुरू नहीं हुआ');
    case 'PREPARING':
      return copy('Preparing / QC pending', 'तैयारी / गुणवत्ता जाँच बाकी');
    case 'READY':
      return copy('Plants QC ready', 'पौधे जाँच के बाद तैयार');
    case 'PARTIALLY_DISPATCHED':
      return copy('Partially dispatched', 'आंशिक प्रेषण');
    case 'DISPATCHED':
      return copy('Dispatched', 'भेजा गया');
    case 'DELIVERED':
      return copy('Delivered', 'पहुँचाया गया');
    case 'COLLECTED':
      return copy('Collected (Self-pickup)', 'स्वयं लिया');
    case 'COMPLETED':
      return copy('Handover completed', 'सुपुर्दगी पूरी');
    default:
      return fulfilmentStatus;
  }
}
