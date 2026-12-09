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
  const signal = init?.signal ?? sessionAbortController.signal;
  const res = await fetch(`${API_BASE}/api/v1${path}`, {
    ...init,
    signal,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });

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
  const cacheKey = publicOnly ? `pub:${path}` : `s${gen}:${path}`;

  // Protected routes are only cached within the active sessionGeneration and never across sessions.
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
  const cacheKey = isPublicCacheable(path) ? `pub:${path}` : `s${sessionGeneration}:${path}`;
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
