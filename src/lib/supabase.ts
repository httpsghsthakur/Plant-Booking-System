function publicSetting(name: string) {
  return typeof document === 'undefined' ? undefined : document.querySelector<HTMLMetaElement>(`meta[name="kgn-supabase-${name}"]`)?.content;
}
const SUPABASE_URL = (publicSetting('url') ?? import.meta.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/+$/, '');
const SUPABASE_ANON_KEY = (publicSetting('key') ?? import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim();
const TOKEN_KEY = 'kgn_sb_access_token';

function configured(): boolean {
  try {
    const url = new URL(SUPABASE_URL);
    return url.protocol === 'https:' && url.origin === SUPABASE_URL &&
      Boolean(SUPABASE_ANON_KEY) && !SUPABASE_ANON_KEY.startsWith('sb_secret_');
  } catch {
    return false;
  }
}

function providerFetch(path: string, init: RequestInit) {
  if (!configured()) {
    const error = new Error(document.documentElement.lang === 'hi'
      ? 'प्रमाणीकरण सेवा अभी उपलब्ध नहीं है।'
      : 'Authentication service is not configured.');
    return Promise.reject(Object.assign(error, { code: 'AWAITING_CONFIGURATION' }));
  }
  return fetch(SUPABASE_URL + '/auth/v1/' + path, { ...init, redirect: 'error' });
}

// Retire old persistent tokens. Provider sessions are scoped to the current tab.
try {
  localStorage.removeItem(TOKEN_KEY);
} catch { /* Storage may be blocked. */ }

export function getSupabaseAccessToken(): string | null {
  try {
    return configured() ? sessionStorage.getItem(TOKEN_KEY) : null;
  } catch {
    return null;
  }
}

export function setSupabaseAccessToken(token: string | null): void {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else {
    try {
      sessionStorage.removeItem(TOKEN_KEY);
    } catch { /* Storage may be blocked. */ }
  }
}

export async function supabaseSignUp(params: {
  email: string;
  password: string;
  fullName: string;
  mobile: string;
}) {
  const res = await providerFetch('signup', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({
      email: params.email.trim().toLowerCase(),
      password: params.password,
      data: {
        full_name: params.fullName.trim(),
        mobile: params.mobile.trim(),
      },
    }),
  });

  const data = (await res.json()) as {
    access_token?: string;
    user?: { id: string; email?: string };
    msg?: string;
    error_description?: string;
  };

  if (!res.ok) {
    throw new Error(data.msg ?? data.error_description ?? 'Supabase registration failed.');
  }

  if (data.access_token) {
    setSupabaseAccessToken(data.access_token);
  }

  return {
    hasSession: Boolean(data.access_token),
    email: data.user?.email ?? params.email,
  };
}

export async function supabaseSignIn(email: string, password: string) {
  const res = await providerFetch('token?grant_type=password', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      password,
    }),
  });

  const data = (await res.json()) as {
    access_token?: string;
    msg?: string;
    error_description?: string;
  };

  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description ?? data.msg ?? 'Invalid email or password.');
  }

  setSupabaseAccessToken(data.access_token);
  return data.access_token;
}

export async function supabaseSignOut() {
  const token = getSupabaseAccessToken();
  setSupabaseAccessToken(null);
  if (token) {
    await providerFetch('logout', {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
    }).catch(() => {});
  }
}

export async function supabaseRecoverPassword(email: string) {
  const res = await providerFetch('recover', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: SUPABASE_ANON_KEY,
    },
    body: JSON.stringify({ email: email.trim().toLowerCase() }),
  });
  if (!res.ok) {
    throw new Error('Password recovery service is temporarily unavailable.');
  }
}
