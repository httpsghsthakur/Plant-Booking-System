import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch, bumpSessionGeneration, invalidateApiCache } from '../lib/api';
import { setSupabaseAccessToken, supabaseSignOut } from '../lib/supabase';

export interface SessionUser {
  userId: string;
  email: string;
  fullName: string;
  isStaff: boolean;
  roles: string[];
  permissions: string[];
  customerId: string | null;
  preferredLang: string;
}

interface AuthContextValue {
  user: SessionUser | null;
  loading: boolean;
  refreshSession: () => Promise<SessionUser | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  loading: true,
  refreshSession: async () => null,
  logout: async () => {},
});

const SIGN_OUT = 'kgn:logout';

function clearLocalSession() {
  bumpSessionGeneration();
  setSupabaseAccessToken(null);
  try {
    sessionStorage.removeItem('kgn_user_cache');
    for (const key of Object.keys(sessionStorage)) {
      if (key.startsWith('kgn:selection:')) sessionStorage.removeItem(key);
    }
  } catch { /* Storage may be blocked. */ }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const revision = useRef(0);
  const refreshSession = useCallback(async (initial = false) => {
    const current = ++revision.current;
    try {
      if (!initial) bumpSessionGeneration();
      invalidateApiCache('/auth/session');
      const data = await apiFetch<{ authenticated: boolean; user: SessionUser | null }>('/auth/session');
      const nextUser = data.authenticated ? data.user : null;
      if (revision.current !== current) return null;
      setUser(nextUser);
      return nextUser;
    } catch {
      if (revision.current === current) setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const expire = useCallback(() => {
    revision.current++;
    clearLocalSession();
    setUser(null);
    setLoading(false);
  }, []);

  const logout = useCallback(async () => {
    const providerLogout = supabaseSignOut();
    expire();
    try {
      localStorage.setItem(SIGN_OUT, String(Date.now()));
    } catch { /* Storage may be blocked. */ }
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {
      window.alert(document.documentElement.lang === 'hi'
        ? 'सर्वर पर लॉगआउट की पुष्टि नहीं हुई। फिर से लॉगआउट करें या इस साइट का डेटा साफ़ करें।'
        : 'Server sign-out could not be confirmed. Retry sign-out or clear site data on this device.');
    }
    await providerLogout;
  }, [expire]);

  useEffect(() => {
    try { sessionStorage.removeItem('kgn_user_cache'); } catch { /* Optional storage */ }
    void refreshSession(true);
    const sync = (event: StorageEvent) => {
      if (event.key === SIGN_OUT && event.newValue) expire();
    };
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener('storage', sync);
    window.addEventListener('pageshow', restore);
    window.addEventListener('session-expired', expire);
    return () => {
      window.removeEventListener('storage', sync);
      window.removeEventListener('pageshow', restore);
      window.removeEventListener('session-expired', expire);
    };
  }, [refreshSession, expire]);

  return (
    <AuthContext.Provider value={{ user, loading, refreshSession, logout }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
