import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DriverProfile } from "@logistic-pdf/shared-types";
import { createApiClient } from "../lib/api-client";
import { SignaturePadModal } from "./SignaturePadModal";
import { dataUrlToBlob } from "../lib/image-utils";

interface DriverEditModalProps {
  driver: DriverProfile;
  token: string;
  onClose: () => void;
}

export function DriverEditModal({ driver, token, onClose }: DriverEditModalProps) {
  const api = createApiClient(token);
  const queryClient = useQueryClient();
  const [name, setName] = useState(driver.name);
  const [initials, setInitials] = useState(driver.initials ?? "");
  const [signaturePadOpen, setSignaturePadOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const updateMutation = useMutation({
    mutationFn: () => api.updateDriver(driver.phoneNumber, { name, initials }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["drivers"] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Update failed");
    },
  });

  const uploadMutation = useMutation({
    mutationFn: (dataUrl: string) =>
      api.uploadDriverSignature(driver.phoneNumber, dataUrlToBlob(dataUrl)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["drivers"] });
      setSignaturePadOpen(false);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Upload failed");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteDriverSignature(driver.phoneNumber),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["drivers"] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Delete failed");
    },
  });

  const handleSave = async (): Promise<void> => {
    setError(null);
    await updateMutation.mutateAsync();
    onClose();
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
        <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
          <h2 className="text-lg font-semibold">Edit driver</h2>
          <p className="mt-1 text-sm text-gray-500">{driver.phoneNumber}</p>

          {error && (
            <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
          )}

          <div className="mt-4 space-y-3">
            <label className="block">
              <span className="text-sm font-medium">Name</span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>

            <label className="block">
              <span className="text-sm font-medium">Initials</span>
              <input
                type="text"
                value={initials}
                onChange={(e) => setInitials(e.target.value.toUpperCase().slice(0, 4))}
                placeholder="e.g. JD"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 uppercase"
              />
            </label>

            <div>
              <span className="text-sm font-medium">Saved signature</span>
              <div className="mt-2 flex items-center gap-3 rounded-lg border border-gray-200 p-3">
                {driver.signatureUrl ? (
                  <img
                    src={driver.signatureUrl}
                    alt="Saved signature"
                    className="h-12 max-w-[160px] object-contain"
                  />
                ) : (
                  <span className="text-sm text-gray-500">No signature on file</span>
                )}
                <div className="ml-auto flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={() => setSignaturePadOpen(true)}
                    className="rounded bg-logistics-100 px-3 py-1 text-xs font-medium text-logistics-700"
                  >
                    {driver.signatureUrl ? "Replace" : "Capture"}
                  </button>
                  {driver.signatureUrl && (
                    <button
                      type="button"
                      onClick={() => void deleteMutation.mutateAsync()}
                      disabled={deleteMutation.isPending}
                      className="rounded bg-red-50 px-3 py-1 text-xs font-medium text-red-700"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="mt-5 flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 rounded-lg border border-gray-300 py-2 text-gray-700"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={updateMutation.isPending}
              className="flex-1 rounded-lg bg-logistics-500 py-2 text-white disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </div>
      </div>

      <SignaturePadModal
        open={signaturePadOpen}
        signerName={name}
        onConfirm={(dataUrl) => void uploadMutation.mutateAsync(dataUrl)}
        onCancel={() => setSignaturePadOpen(false)}
      />
    </>
  );
}
