interface LoginPageProps {
  error: string | null;
  pending: boolean;
  onContinue: () => void;
}

export function LoginPage({ error, pending, onContinue }: LoginPageProps) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-md rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold text-logistics-700">Log in</h1>
        <p className="mt-2 text-sm text-gray-600">
          Sign in with your ohho96 account. Files still stay on this computer in Documents/ohho96.
        </p>

        {error && (
          <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}

        <button
          type="button"
          onClick={onContinue}
          disabled={pending}
          className="mt-5 w-full rounded-lg bg-logistics-500 py-2 text-sm font-medium text-white disabled:opacity-50"
        >
          {pending ? "Redirecting to sign in..." : "Continue to sign in"}
        </button>
      </div>
    </div>
  );
}
