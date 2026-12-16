import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch, getStoredToken, setStoredToken } from '../../services/api';
import { purgePosOfflineStorage } from '../../restaurant/pos/posOfflineDb';
import type { AuthUser, Permission } from '../../types';

interface SendVerificationResult {
  ok: boolean;
  alreadyVerified?: boolean;
  emailStatus?: string;
  previewVerifyToken?: string;
}

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  pendingVerifyToken: string | null;
  login: (identifier: string, password: string) => Promise<AuthUser>;
  pinLogin: (restaurantId: string, userId: string, pin: string) => Promise<AuthUser>;
  posPinSwitch: (userId: string, pin: string) => Promise<AuthUser>;
  switchVenue: (restaurantId: string) => Promise<AuthUser>;
  registerRestaurant: (payload: {
    restaurantName: string;
    city: string;
    ownerName: string;
    email: string;
    phone: string;
    password: string;
    planCode?: string;
  }) => Promise<AuthUser>;
  verifyEmail: (token: string) => Promise<{ ok: boolean; email?: string }>;
  sendVerificationEmail: () => Promise<SendVerificationResult>;
  activateStaffAccount: (payload: {
    token: string;
    newPassword: string;
    pin?: string;
  }) => Promise<AuthUser>;
  activateOwnerAccount: (payload: {
    token: string;
    newPassword: string;
    pin?: string;
    ownerName?: string;
    restaurantName?: string;
    city?: string;
    phone?: string;
  }) => Promise<AuthUser>;
  bootstrapFirstSuperAdmin: (payload: {
    fullName: string;
    email: string;
    phone?: string;
    password: string;
    bootstrapSecret?: string;
    disableDemoSuperAdmin?: boolean;
  }) => Promise<AuthUser>;
  activateSuperAdminByToken: (payload: {
    token: string;
    newPassword: string;
    fullName?: string;
    phone?: string;
  }) => Promise<AuthUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  can: (permission: Permission) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [pendingVerifyToken, setPendingVerifyToken] = useState<string | null>(null);
  const offlinePurgeRequiredRef = useRef<boolean>(false);

  const runOfflinePurge = useCallback(async () => {
    try {
      await purgePosOfflineStorage();
      offlinePurgeRequiredRef.current = false;
    } catch {
      offlinePurgeRequiredRef.current = true;
    }
  }, []);

  const refreshUser = useCallback(async () => {
    if (offlinePurgeRequiredRef.current) {
      await runOfflinePurge();
    }
    const token = getStoredToken();
    if (!token) {
      try {
        const res = await apiFetch<{ user: AuthUser }>('/api/auth/me');
        setUser(res.user);
        if (!res.user.email || res.user.emailVerified) {
          setPendingVerifyToken(null);
        }
      } catch {
        setUser(null);
        setPendingVerifyToken(null);
        await runOfflinePurge();
      } finally {
        setLoading(false);
      }
      return;
    }

    try {
      const res = await apiFetch<{ user: AuthUser }>('/api/auth/me');
      setUser(res.user);
      if (!res.user.email || res.user.emailVerified) {
        setPendingVerifyToken(null);
      }
    } catch {
      setStoredToken(null);
      setUser(null);
      setPendingVerifyToken(null);
      await runOfflinePurge();
    } finally {
      setLoading(false);
    }
  }, [runOfflinePurge]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const login = async (identifier: string, password: string): Promise<AuthUser> => {
    if (offlinePurgeRequiredRef.current) {
      await runOfflinePurge();
    }
    const res = await apiFetch<{ token: string; user: AuthUser }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify({ identifier: identifier.trim(), password }),
      },
    );
    setStoredToken(res.token);
    setUser(res.user);
    if (!res.user.email || res.user.emailVerified) {
      setPendingVerifyToken(null);
    }
    return res.user;
  };

  const pinLogin = async (
    restaurantId: string,
    userId: string,
    pin: string,
  ): Promise<AuthUser> => {
    const res = await apiFetch<{ token: string; user: AuthUser }>(
      '/api/auth/pin-login',
      {
        method: 'POST',
        body: JSON.stringify({ restaurantId, userId, pin }),
      },
    );
    setStoredToken(res.token);
    setUser(res.user);
    return res.user;
  };

  const posPinSwitch = async (userId: string, pin: string): Promise<AuthUser> => {
    const res = await apiFetch<{ token: string; user: AuthUser }>(
      '/api/restaurant/pos/pin-switch',
      {
        method: 'POST',
        body: JSON.stringify({ userId, pin }),
      },
    );
    setStoredToken(res.token);
    setUser(res.user);
    return res.user;
  };

  const switchVenue = async (restaurantId: string): Promise<AuthUser> => {
    const res = await apiFetch<{ user: AuthUser }>('/api/auth/switch-venue', {
      method: 'POST',
      body: JSON.stringify({ restaurantId }),
    });
    setUser(res.user);
    return res.user;
  };

  const registerRestaurant = async (payload: {
    restaurantName: string;
    city: string;
    ownerName: string;
    email: string;
    phone: string;
    password: string;
    planCode?: string;
  }): Promise<AuthUser> => {
    const res = await apiFetch<{
      token: string;
      user: AuthUser;
      emailVerificationRequired?: boolean;
      previewVerifyToken?: string;
    }>('/api/auth/register-restaurant', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setStoredToken(res.token);
    setUser(res.user);
    setPendingVerifyToken(res.previewVerifyToken || null);
    return res.user;
  };

  const verifyEmail = useCallback(
    async (token: string): Promise<{ ok: boolean; email?: string }> => {
      const clean = token.trim();
      const res = await apiFetch<{ ok: boolean; email?: string }>(
        '/api/auth/verify-email',
        {
          method: 'POST',
          body: JSON.stringify({ token: clean }),
        },
      );
      setPendingVerifyToken(null);
      setUser((prev) => (prev ? { ...prev, emailVerified: true } : prev));
      await refreshUser().catch((err) => {
        console.warn('[Auth] Actualisation profil post-vérification impossible:', err);
      });
      return res;
    },
    [refreshUser],
  );

  const sendVerificationEmail =
    useCallback(async (): Promise<SendVerificationResult> => {
      const res = await apiFetch<SendVerificationResult>(
        '/api/auth/send-verification',
        {
          method: 'POST',
        },
      );
      if (res.alreadyVerified) {
        setPendingVerifyToken(null);
        setUser((prev) => (prev ? { ...prev, emailVerified: true } : prev));
      } else if (res.previewVerifyToken) {
        setPendingVerifyToken(res.previewVerifyToken);
      }
      await refreshUser().catch((err) => {
        console.warn('[Auth] Actualisation profil après envoi impossible:', err);
      });
      return res;
    }, [refreshUser]);

  const activateStaffAccount = useCallback(
    async (payload: { token: string; newPassword: string; pin?: string }) => {
      const res = await apiFetch<{ token: string; user: AuthUser }>(
        '/api/auth/staff-invite/activate',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      setStoredToken(res.token);
      setUser(res.user);
      setPendingVerifyToken(null);
      return res.user;
    },
    [],
  );

  const activateOwnerAccount = useCallback(
    async (payload: {
      token: string;
      newPassword: string;
      pin?: string;
      ownerName?: string;
      restaurantName?: string;
      city?: string;
      phone?: string;
    }) => {
      const res = await apiFetch<{ token: string; user: AuthUser }>(
        '/api/auth/owner-activation/activate',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      setStoredToken(res.token);
      setUser(res.user);
      setPendingVerifyToken(null);
      return res.user;
    },
    [],
  );

  const bootstrapFirstSuperAdmin = useCallback(
    async (payload: {
      fullName: string;
      email: string;
      phone?: string;
      password: string;
      bootstrapSecret?: string;
      disableDemoSuperAdmin?: boolean;
    }) => {
      const res = await apiFetch<{ token: string; user: AuthUser }>(
        '/api/auth/superadmin-activation/bootstrap',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      setStoredToken(res.token);
      setUser(res.user);
      setPendingVerifyToken(null);
      return res.user;
    },
    [],
  );

  const activateSuperAdminByToken = useCallback(
    async (payload: {
      token: string;
      newPassword: string;
      fullName?: string;
      phone?: string;
    }) => {
      const res = await apiFetch<{ token: string; user: AuthUser }>(
        '/api/auth/superadmin-activation/activate-token',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        },
      );
      setStoredToken(res.token);
      setUser(res.user);
      setPendingVerifyToken(null);
      return res.user;
    },
    [],
  );

  const logout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Ignore error if already expired
    } finally {
      setStoredToken(null);
      setUser(null);
      setPendingVerifyToken(null);
      await runOfflinePurge();
    }
  };

  const can = useCallback(
    (permission: Permission) => {
      if (!user) return false;
      if (user.permissions.includes('superadmin:all')) return true;
      return user.permissions.includes(permission);
    },
    [user],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        pendingVerifyToken,
        login,
        pinLogin,
        posPinSwitch,
        switchVenue,
        registerRestaurant,
        verifyEmail,
        sendVerificationEmail,
        activateStaffAccount,
        activateOwnerAccount,
        bootstrapFirstSuperAdmin,
        activateSuperAdminByToken,
        logout,
        refreshUser,
        can,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
}
