import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { authApi, getStoredToken, setStoredToken, usersApi } from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [token, setToken] = useState(() => getStoredToken());
  const [isInitializing, setIsInitializing] = useState(Boolean(getStoredToken()));

  const applySession = useCallback((authResponse) => {
    setStoredToken(authResponse.access_token);
    setToken(authResponse.access_token);
    setUser(authResponse.user);
  }, []);

  const clearSession = useCallback(() => {
    setStoredToken(null);
    setToken(null);
    setUser(null);
  }, []);

  useEffect(() => {
    let active = true;

    async function hydrateSession() {
      const existingToken = getStoredToken();
      if (!existingToken) {
        setIsInitializing(false);
        return;
      }

      try {
        const currentUser = await authApi.me();
        if (active) {
          setUser(currentUser);
        }
      } catch {
        if (active) {
          clearSession();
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
      if (getStoredToken()) {
        await authApi.logout();
      }
    } catch {
      // Proceed with local sign-out even if server request fails
    } finally {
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

  const value = useMemo(
    () => ({
      user,
      token,
      isAuthenticated: Boolean(user && token),
      isInitializing,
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
      isInitializing,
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
