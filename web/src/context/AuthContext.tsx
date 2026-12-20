import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { adminApi, setCsrfToken } from '../lib/api';
import type { AdminUser, AuthLimits } from '../lib/types';

interface AuthContextValue {
  loading: boolean;
  authenticated: boolean;
  user: AdminUser | null;
  limits: AuthLimits;
  /** True when the server has OSS configured and the OSS source option should be shown. */
  ossEnabled: boolean;
  /** True when OSS has a custom download domain configured, so APKs may also be uploaded to OSS. */
  ossApkEnabled: boolean;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const DEFAULT_LIMITS: AuthLimits = { maxUploadMb: 2048, maxImageMb: 8 };

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [limits, setLimits] = useState<AuthLimits>(DEFAULT_LIMITS);
  const [ossEnabled, setOssEnabled] = useState(false);
  const [ossApkEnabled, setOssApkEnabled] = useState(false);

  useEffect(() => {
    let active = true;
    adminApi
      .session()
      .then((data) => {
        if (!active) return;
        if (data.authenticated && data.user) {
          setUser(data.user);
          setCsrfToken(data.csrfToken);
          if (data.limits) setLimits(data.limits);
          setOssEnabled(Boolean(data.oss?.enabled));
          setOssApkEnabled(Boolean(data.oss?.enabled && data.oss?.apkEnabled));
        } else {
          setUser(null);
          setCsrfToken('');
          setOssEnabled(false);
          setOssApkEnabled(false);
        }
      })
      .catch(() => {
        if (active) {
          setUser(null);
          setCsrfToken('');
          setOssEnabled(false);
          setOssApkEnabled(false);
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      setUser(null);
      setCsrfToken('');
      setOssEnabled(false);
      setOssApkEnabled(false);
    };
    window.addEventListener('softdock:unauthorized', onUnauthorized);
    return () => window.removeEventListener('softdock:unauthorized', onUnauthorized);
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const data = await adminApi.login(username, password);
    setCsrfToken(data.csrfToken);
    setUser(data.user);
    // Refresh limits from the session probe; non-critical.
    try {
      const session = await adminApi.session();
      if (session.limits) setLimits(session.limits);
      setOssEnabled(Boolean(session.oss?.enabled));
      setOssApkEnabled(Boolean(session.oss?.enabled && session.oss?.apkEnabled));
    } catch {
      /* ignore */
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      await adminApi.logout();
    } catch {
      /* clearing local state is what matters for the user */
    } finally {
      setUser(null);
      setCsrfToken('');
      setOssEnabled(false);
      setOssApkEnabled(false);
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      loading,
      authenticated: Boolean(user),
      user,
      limits,
      ossEnabled,
      ossApkEnabled,
      login,
      logout,
    }),
    [loading, user, limits, ossEnabled, ossApkEnabled, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used within AuthProvider');
  return context;
}
