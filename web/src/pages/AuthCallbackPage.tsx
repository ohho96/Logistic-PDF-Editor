import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { completeAppLogin } from "../lib/app-auth";

export function AuthCallbackPage() {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void completeAppLogin(window.location.search)
      .then(() => {
        if (cancelled) {
          return;
        }
        navigate("/", { replace: true });
      })
      .catch((err: unknown) => {
        if (cancelled) {
          return;
        }
        setError(err instanceof Error ? err.message : "Could not finish sign-in");
      });
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
        <div className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h1 className="text-2xl font-bold text-logistics-700">Could not sign in</h1>
          <p className="mt-3 text-sm text-red-700">{error}</p>
          <button
            type="button"
            onClick={() => navigate("/", { replace: true })}
            className="mt-5 w-full rounded-lg bg-logistics-500 py-2 text-sm font-medium text-white"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4 text-sm text-gray-600">
      Finishing sign-in...
    </div>
  );
}
