const SUPABASE_URL =
  (import.meta.env.VITE_SUPABASE_URL as string | undefined) ??
  'https://zpeuogcnxyzpbctsnbff.supabase.co';

const SUPABASE_ANON_KEY =
  (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ??
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpwZXVvZ2NueHl6cGJjdHNuYmZmIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMTk3NTAsImV4cCI6MjExMTg5NTc1MH0.SiAMVCsiUSDBFMYw_rRBoS34OuP7KR9Qm8yd7oigK54';

const TOKEN_KEY = 'kgn_sb_access_token';

export function getSupabaseAccessToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function setSupabaseAccessToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_KEY);
  }
}

export async function supabaseSignUp(params: {
  email: string;
  password: string;
  fullName: string;
  mobile: string;
}) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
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
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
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
    await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
      method: 'POST',
      headers: {
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
    }).catch(() => {});
  }
}

export async function supabaseRecoverPassword(email: string) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/recover`, {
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
