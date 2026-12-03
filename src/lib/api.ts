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

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getSupabaseAccessToken();
  const res = await fetch(`${API_BASE}/api/v1${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init?.headers ?? {}),
    },
  });

  const json = (await res.json()) as ApiResponse<T>;
  if (!res.ok || !json.ok) {
    throw new Error(json.error?.message ?? `Request failed (${res.status})`);
  }
  return json.data as T;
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
