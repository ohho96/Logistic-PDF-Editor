import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { LoginPage } from "../pages/LoginPage";
import { beginAppLogin, isAuthEnabled, logoutApp, restoreAuthSession } from "../lib/app-auth";

interface AuthContextValue {
  enabled: boolean;
  user: string | null;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function useAppAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error("useAppAuth must be used inside AuthGate");
  }
  return value;
}

export function AuthGate({ children }: { children: ReactNode }) {
  const enabled = isAuthEnabled();
  const [user, setUser] = useState<string | null>(null);
  const [ready, setReady] = useState(!enabled);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    void restoreAuthSession()
      .then((sessionUser) => {
        if (cancelled) {
          return;
        }
        setUser(sessionUser);
        setReady(true);
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        setError(err instanceof Error ? err.message : "Could not restore sign-in");
        setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled || !ready || user || error) {
      return;
    }
    setPending(true);
    void beginAppLogin().catch((err: unknown) => {
      setPending(false);
      setError(err instanceof Error ? err.message : "Could not start sign-in");
    });
  }, [enabled, error, ready, user]);

  const value = useMemo((): AuthContextValue => {
    return {
      enabled,
      user,
      logout: () => {
        setUser(null);
        void logoutApp();
      },
    };
  }, [enabled, user]);

  if (!enabled) {
    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
  }

  if (!ready) {
    return (
      <AuthContext.Provider value={value}>
        <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4 text-sm text-gray-600">
          Checking sign-in...
        </div>
      </AuthContext.Provider>
    );
  }

  if (!user) {
    return (
      <AuthContext.Provider value={value}>
        <LoginPage
          error={error}
          pending={pending}
          onContinue={() => {
            setError(null);
            setPending(true);
            void beginAppLogin().catch((err: unknown) => {
              setPending(false);
              setError(err instanceof Error ? err.message : "Could not start sign-in");
            });
          }}
        />
      </AuthContext.Provider>
    );
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
