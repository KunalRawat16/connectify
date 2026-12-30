import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  TOKEN_STORAGE_KEY,
  authApi,
  getStoredToken,
  getTokenExpiresAtMs,
  isTokenExpired,
  onUnauthorized,
  setStoredToken,
  usersApi,
} from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(() => {
    const stored = getStoredToken();
    return stored && !isTokenExpired(stored) ? stored : null;
  });
  const [sessionNotice, setSessionNotice] = useState('');
  const [isInitializing, setIsInitializing] = useState(() => {
    const stored = getStoredToken();
    return Boolean(stored && !isTokenExpired(stored));
  });

  const applySession = useCallback((authResponse) => {
    setStoredToken(authResponse.access_token);
    setToken(authResponse.access_token);
    setUser(authResponse.user);
    setSessionNotice('');
  }, []);

  const clearSession = useCallback((notice = '') => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
    if (notice) {
      setSessionNotice(notice);
    }
  }, []);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice('');
  }, []);

  const hydrateFromToken = useCallback(
    async (candidateToken) => {
      if (!candidateToken) {
        clearSession();
        return;
      }
      if (isTokenExpired(candidateToken)) {
        clearSession('Your session has expired. Please sign in again.');
        return;
      }
      const currentUser = await authApi.me();
      setToken(candidateToken);
      setUser(currentUser);
      setSessionNotice('');
    },
    [clearSession],
  );

  useEffect(() => {
    let active = true;

    async function hydrateSession() {
      const existingToken = getStoredToken();
      if (!existingToken) {
        if (active) setIsInitializing(false);
        return;
      }
      if (isTokenExpired(existingToken)) {
        if (active) {
          clearSession('Your session has expired. Please sign in again.');
          setIsInitializing(false);
        }
        return;
      }

      try {
        const currentUser = await authApi.me();
        if (active) {
          setToken(existingToken);
          setUser(currentUser);
        }
      } catch {
        if (active) {
          clearSession('Your session has expired. Please sign in again.');
        }
      } finally {
        if (active) {
          setIsInitializing(false);
        }
      }
    }

    hydrateSession();
    return () => {
      active = false;
    };
  }, [clearSession]);

  // Clear local session immediately whenever any protected API or WebSocket returns 401/1008
  useEffect(() => {
    return onUnauthorized((reason) => {
      clearSession(reason || 'Your session has expired. Please sign in again.');
    });
  }, [clearSession]);

  // Proactively expire the active client session when the JWT `exp` timestamp is reached
  useEffect(() => {
    if (!token) return undefined;
    const expiresAtMs = getTokenExpiresAtMs(token);
    if (!expiresAtMs) return undefined;

    const remainingMs = expiresAtMs - Date.now();
    if (remainingMs <= 0) {
      clearSession('Your session has expired. Please sign in again.');
      return undefined;
    }

    // Clamp timeout delay below Node/browser 32-bit signed max (~24.8 days)
    const maxTimeoutMs = 2_147_483_647;
    const timer = setTimeout(() => {
      if (isTokenExpired(token)) {
        clearSession('Your session has expired. Please sign in again.');
      }
    }, Math.min(remainingMs, maxTimeoutMs));

    return () => clearTimeout(timer);
  }, [token, clearSession]);

  // Synchronize sign-out or account switches across open browser tabs
  useEffect(() => {
    const handleStorage = (event) => {
      if (event.key !== TOKEN_STORAGE_KEY) return;
      const nextToken = event.newValue;
      if (!nextToken) {
        clearSession();
        return;
      }
      hydrateFromToken(nextToken).catch(() => {
        clearSession('Your session has expired. Please sign in again.');
      });
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, [clearSession, hydrateFromToken]);

  const register = useCallback(
    async (payload) => {
      const response = await authApi.register(payload);
      applySession(response);
      return response.user;
    },
    [applySession],
  );

  const login = useCallback(
    async (payload) => {
      const response = await authApi.login(payload);
      applySession(response);
      return response.user;
    },
    [applySession],
  );

  const loginWithGoogle = useCallback(
    async (credential) => {
      const response = await authApi.googleLogin(credential);
      applySession(response);
      return response.user;
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    try {
      const activeToken = getStoredToken();
      if (activeToken && !isTokenExpired(activeToken)) {
        await authApi.logout();
      }
    } catch {
      // Proceed with local sign-out even if server request fails
    } finally {
      setSessionNotice('');
      clearSession();
    }
  }, [clearSession]);

  const updateProfile = useCallback(async (payload) => {
    const updatedUser = await usersApi.updateMe(payload);
    setUser(updatedUser);
    return updatedUser;
  }, []);

  const refreshProfile = useCallback(async () => {
    const currentUser = await usersApi.getMe();
    setUser(currentUser);
    return currentUser;
  }, []);

  const isAuthenticated = Boolean(user && token && !isTokenExpired(token));

  const value = useMemo(
    () => ({
      user,
      token,
      isAuthenticated,
      isInitializing,
      sessionNotice,
      clearSessionNotice,
      register,
      login,
      loginWithGoogle,
      logout,
      updateProfile,
      refreshProfile,
    }),
    [
      user,
      token,
      isAuthenticated,
      isInitializing,
      sessionNotice,
      clearSessionNotice,
      register,
      login,
      loginWithGoogle,
      logout,
      updateProfile,
      refreshProfile,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider.');
  }
  return ctx;
}
