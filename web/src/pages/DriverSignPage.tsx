import { useState, useEffect, useCallback } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import {
  startPhoneAuth,
  validateInvite,
  verifyPhoneAuth,
} from "../lib/api-client";

type Step = "phone" | "code";

const RESEND_COOLDOWN_SECONDS = 60;

function OtpInput({
  value,
  onChange,
  disabled,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
}) {
  const digits = value.padEnd(6, " ").split("").slice(0, 6);

  return (
    <div className="flex justify-center gap-2">
      {digits.map((digit, index) => (
        <div
          key={index}
          className="flex h-12 w-10 items-center justify-center rounded-lg border-2 border-gray-300 bg-white text-xl font-semibold sm:h-14 sm:w-12 sm:text-2xl"
        >
          {digit.trim()}
        </div>
      ))}
      <input
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, 6))}
        className="absolute h-12 w-full max-w-[280px] opacity-0"
        aria-label="6-digit verification code"
      />
    </div>
  );
}

export function DriverSignPage() {
  const { documentId } = useParams<{ documentId: string }>();
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get("token") ?? undefined;
  const navigate = useNavigate();
  const { loginWithToken } = useAuth();

  const [step, setStep] = useState<Step>("phone");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [code, setCode] = useState("");
  const [session, setSession] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  const {
    data: invite,
    isLoading: inviteLoading,
    isError: inviteInvalid,
  } = useQuery({
    queryKey: ["invite", inviteToken],
    queryFn: () => validateInvite(inviteToken!),
    enabled: Boolean(inviteToken),
    retry: false,
  });

  useEffect(() => {
    if (invite?.phoneNumber) {
      setPhoneNumber(invite.phoneNumber);
    }
  }, [invite?.phoneNumber]);

  useEffect(() => {
    if (resendIn <= 0) {
      return;
    }
    const timer = setInterval(() => {
      setResendIn((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendIn]);

  const handleSendCode = useCallback(async () => {
    setError(null);
    setLoading(true);

    try {
      const phone = invite?.phoneNumber ?? phoneNumber;
      if (!phone) {
        setError("Enter your registered phone number");
        return;
      }

      const result = await startPhoneAuth(phone, documentId, inviteToken);
      setSession(result.session);
      setPhoneNumber(result.phoneNumber);
      setStep("code");
      setCode("");
      setResendIn(RESEND_COOLDOWN_SECONDS);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send code");
    } finally {
      setLoading(false);
    }
  }, [invite?.phoneNumber, phoneNumber, documentId, inviteToken]);

  const handleVerifyCode = async () => {
    setError(null);
    setLoading(true);

    try {
      const result = await verifyPhoneAuth(phoneNumber, code, session);
      loginWithToken({
        token: result.token,
        userId: result.userId,
        role: result.role,
        phoneNumber: result.phoneNumber,
      });

      if (documentId) {
        navigate(`/documents/${documentId}/edit`, { replace: true });
      } else {
        navigate("/documents", { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Verification failed");
    } finally {
      setLoading(false);
    }
  };

  if (inviteToken && inviteLoading) {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-gray-50 p-4">
        <p className="text-gray-500">Validating signing link...</p>
      </div>
    );
  }

  if (inviteToken && inviteInvalid) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center gap-3 bg-gray-50 p-6 text-center">
        <h1 className="text-xl font-semibold text-gray-800">Link expired or invalid</h1>
        <p className="text-sm text-gray-600">
          Ask your dispatcher to send a new signing link.
        </p>
      </div>
    );
  }

  return (
    <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-gray-50 p-4 pb-[env(safe-area-inset-bottom)]">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-lg">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold text-logistics-700">Sign Document</h1>
          {invite && (
            <p className="mt-2 text-base text-gray-700">{invite.documentTitle}</p>
          )}
          <p className="mt-2 text-sm text-gray-500">
            Open in your phone browser — no app download needed
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </div>
        )}

        {step === "phone" ? (
          <div className="space-y-4">
            {invite ? (
              <div className="rounded-xl bg-gray-50 px-4 py-3 text-center text-base text-gray-800">
                {invite.phoneNumber}
              </div>
            ) : (
              <label className="block">
                <span className="text-sm font-medium text-gray-700">Registered phone number</span>
                <input
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+1 (555) 555-0100"
                  className="mt-2 w-full min-h-[48px] rounded-xl border border-gray-300 px-4 text-lg"
                />
              </label>
            )}

            <button
              type="button"
              onClick={() => void handleSendCode()}
              disabled={loading}
              className="w-full min-h-[48px] rounded-xl bg-logistics-500 text-base font-semibold text-white hover:bg-logistics-600 disabled:opacity-50"
            >
              {loading ? "Sending..." : "Text me a 6-digit code"}
            </button>
          </div>
        ) : (
          <div className="space-y-5">
            <p className="text-center text-sm text-gray-600">
              Code sent to <span className="font-medium">{phoneNumber}</span>
            </p>

            <div className="relative flex justify-center">
              <OtpInput value={code} onChange={setCode} disabled={loading} />
            </div>

            <button
              type="button"
              onClick={() => void handleVerifyCode()}
              disabled={loading || code.length !== 6}
              className="w-full min-h-[48px] rounded-xl bg-logistics-500 text-base font-semibold text-white hover:bg-logistics-600 disabled:opacity-50"
            >
              {loading ? "Verifying..." : "Verify & open document"}
            </button>

            <button
              type="button"
              onClick={() => void handleSendCode()}
              disabled={loading || resendIn > 0}
              className="w-full text-sm text-logistics-500 disabled:text-gray-400"
            >
              {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
            </button>

            <button
              type="button"
              onClick={() => {
                setStep("phone");
                setCode("");
                setError(null);
              }}
              className="w-full text-sm text-gray-500 hover:underline"
            >
              Use a different number
            </button>
          </div>
        )}

        {import.meta.env.DEV && (
          <p className="mt-4 text-center text-xs text-gray-400">
            Dev: +15555550100 — OTP in API console
          </p>
        )}
      </div>
    </div>
  );
}
