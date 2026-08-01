import {
  createContext,
  useContext,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import type { UserRole } from "@logistic-pdf/shared-types";
import { fetchDevToken } from "../lib/api-client";

interface AuthState {
  token: string;
  userId: string;
  email: string;
  phoneNumber?: string;
  role: UserRole;
}

interface AuthContextValue extends AuthState {
  login: (userId?: string, role?: UserRole) => Promise<void>;
  loginWithToken: (params: {
    token: string;
    userId: string;
    role: UserRole;
    phoneNumber?: string;
  }) => void;
  logout: () => void;
  isAuthenticated: boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState | null>(() => {
    const stored = localStorage.getItem("auth");
    if (stored) {
      return JSON.parse(stored) as AuthState;
    }
    return null;
  });

  const persistAuth = useCallback((state: AuthState) => {
    localStorage.setItem("auth", JSON.stringify(state));
    setAuth(state);
  }, []);

  const login = useCallback(async (userId = "dev-user-1", role: UserRole = "dispatcher") => {
    const token = await fetchDevToken(userId, role);
    persistAuth({
      token,
      userId,
      email: `${userId}@example.com`,
      role,
    });
  }, [persistAuth]);

  const loginWithToken = useCallback(
    (params: {
      token: string;
      userId: string;
      role: UserRole;
      phoneNumber?: string;
    }) => {
      persistAuth({
        token: params.token,
        userId: params.userId,
        email: "",
        phoneNumber: params.phoneNumber,
        role: params.role,
      });
    },
    [persistAuth],
  );

  const logout = useCallback(() => {
    localStorage.removeItem("auth");
    setAuth(null);
  }, []);

  const value: AuthContextValue = {
    token: auth?.token ?? "",
    userId: auth?.userId ?? "",
    email: auth?.email ?? "",
    phoneNumber: auth?.phoneNumber,
    role: auth?.role ?? "viewer",
    login,
    loginWithToken,
    logout,
    isAuthenticated: auth !== null,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return ctx;
}
