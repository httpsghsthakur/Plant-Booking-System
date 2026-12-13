import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, bumpSessionGeneration, invalidateApiCache } from '../lib/api';
import { supabaseSignOut } from '../lib/supabase';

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

const USER_CACHE_KEY = 'kgn_user_cache';

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);

  const refreshSession = useCallback(async (initial = false) => {
    try {
      if (!initial) bumpSessionGeneration();
      invalidateApiCache('/auth/session');
      const data = await apiFetch<{ authenticated: boolean; user: SessionUser | null }>('/auth/session');
      const nextUser = data.authenticated ? data.user : null;
      setUser(nextUser);
      try {
        if (nextUser) {
          sessionStorage.setItem(USER_CACHE_KEY, JSON.stringify(nextUser));
        } else {
          sessionStorage.removeItem(USER_CACHE_KEY);
        }
      } catch {
        // Ignore storage errors
      }
      return nextUser;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      sessionStorage.removeItem(USER_CACHE_KEY);
    } catch {
      // Ignore
    }
    bumpSessionGeneration();
    await supabaseSignOut();
    await apiFetch('/auth/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
  }, []);

  useEffect(() => {
    void refreshSession(true);
    const expire = () => {
      setUser(null);
      bumpSessionGeneration();
      sessionStorage.removeItem(USER_CACHE_KEY);
    };
    window.addEventListener('session-expired', expire);
    return () => window.removeEventListener('session-expired', expire);
  }, [refreshSession]);

  return (
    <AuthContext.Provider value={{ user, loading, refreshSession, logout }}>{children}</AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
