import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { createApiClient } from "../lib/api-client";

interface InviteDriverModalProps {
  documentId: string;
  documentTitle: string;
  token: string;
  onClose: () => void;
}

export function InviteDriverModal({
  documentId,
  documentTitle,
  token,
  onClose,
}: InviteDriverModalProps) {
  const [phoneNumber, setPhoneNumber] = useState("");
  const [driverName, setDriverName] = useState("");
  const [signUrl, setSignUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const api = createApiClient(token);

  const registerMutation = useMutation({
    mutationFn: () => api.registerDriver(phoneNumber, driverName),
  });

  const inviteMutation = useMutation({
    mutationFn: () => api.inviteDriver(documentId, phoneNumber),
    onSuccess: (data) => {
      setSignUrl(data.signUrl);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Invite failed");
    },
  });

  const handleInvite = async () => {
    setError(null);

    if (!phoneNumber) {
      setError("Phone number is required");
      return;
    }

    try {
      if (driverName) {
        await registerMutation.mutateAsync();
      }
      await inviteMutation.mutateAsync();
    } catch (err) {
      const message = err instanceof Error ? err.message : "Failed to send invite";
      if (message.includes("already registered") && !driverName) {
        await inviteMutation.mutateAsync();
        return;
      }
      setError(message);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-semibold">Send to driver</h2>
        <p className="mt-1 text-sm text-gray-600">{documentTitle}</p>

        {signUrl ? (
          <div className="mt-4 space-y-3">
            <p className="text-sm text-green-700">
              Signing link sent via SMS to {phoneNumber}
            </p>
            <div className="rounded-lg bg-gray-50 p-3 text-xs break-all text-gray-700">
              {signUrl}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full rounded-lg bg-logistics-500 py-2 text-white hover:bg-logistics-600"
            >
              Done
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {error && (
              <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
                {error}
              </div>
            )}

            <label className="block">
              <span className="text-sm font-medium">Driver phone number</span>
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="+15555550100"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>

            <label className="block">
              <span className="text-sm font-medium">Driver name (if new)</span>
              <input
                type="text"
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                placeholder="Optional — registers new driver"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 rounded-lg border border-gray-300 py-2 text-gray-700 hover:bg-gray-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleInvite()}
                disabled={inviteMutation.isPending || registerMutation.isPending}
                className="flex-1 rounded-lg bg-logistics-500 py-2 text-white hover:bg-logistics-600 disabled:opacity-50"
              >
                Send link
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
