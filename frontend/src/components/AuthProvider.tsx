"use client";
import { useEffect, useState, createContext, useContext, useCallback } from "react";
import { LoadingScreen } from "@/components/ui/LoadingScreen";
import { getApiBaseUrl, getBasePath } from "@/lib/utils";

interface User {
  displayName?: string;
  mail?: string;
  userPrincipalName?: string;
  username?: string;
  name?: string;
  display_name?: string;
  real_name?: string;
  realName?: string;
  is_admin?: boolean;
  orgRole?: string;
  orgRoleId?: number | null;
  globalPowers?: string[];
  allowedPages?: string[];
  role?: string;
  photo_url?: string | null;
  bio?: string | null;
  job_title?: string | null;
  [key: string]: any;
}

interface AuthContextType {
  user: User | null;
  loading: boolean;
  loginUrl?: string;
  isDevAuthAllowed?: boolean;
  login?: () => void;
  refreshUser?: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({ user: null, loading: true });

export const useAuth = () => useContext(AuthContext);

export default function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [isDevAuthAllowed, setIsDevAuthAllowed] = useState<boolean>(false);
  const [loginUrl, setLoginUrl] = useState<string>(`${getApiBaseUrl()}/auth/login`);

  const refreshUser = useCallback(async () => {
    try {
      // 1. Check live backend auth configuration
      try {
        const cfgRes = await fetch(`${getApiBaseUrl()}/auth/config`);
        if (cfgRes.ok) {
          const cfg = await cfgRes.json();
          const devAllowed = cfg.allow_test_auth === true;
          setIsDevAuthAllowed(devAllowed);
          setLoginUrl(devAllowed ? `${getBasePath()}/dev-login` : `${getApiBaseUrl()}/auth/login`);
        } else {
          setIsDevAuthAllowed(false);
          setLoginUrl(`${getApiBaseUrl()}/auth/login`);
        }
      } catch {
        setIsDevAuthAllowed(false);
        setLoginUrl(`${getApiBaseUrl()}/auth/login`);
      }

      // 2. Fetch authenticated user profile
      const res = await fetch(`${getApiBaseUrl()}/me`, { credentials: "include" });
      if (!res.ok) throw new Error("Not logged in");
      const data = await res.json();
      if (data) {
        if (!data.username) {
          data.username = data.email || data.preferred_username || data.mail || "";
        }
        data.displayName = data.display_name || data.name || data.displayName;
        data.name = data.displayName;
      }
      setUser(data);
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    refreshUser().finally(() => setLoading(false));
  }, [refreshUser]);

  if (loading) {
    return <LoadingScreen fullPage />;
  }

  return (
    <AuthContext.Provider value={{ user, loading, loginUrl, isDevAuthAllowed, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}
