import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import type { DriverProfile } from "@logistic-pdf/shared-types";
import { useLocalDrivers } from "../context/LocalDriverContext";
import {
  getDriverInitialsAssets,
  getDriverSignatureAssets,
} from "../lib/driver-assets";
import { SignInputModal, type SignInputKind, type SignInputResult } from "./SignInputModal";
import { dataUrlToBlob } from "../lib/image-utils";
import { LOCAL_ACTOR } from "../lib/local-actor";

interface DriverAssetsEditorProps {
  driver: DriverProfile;
  signerName: string;
  onUpdated?: (profile: DriverProfile) => void;
}

export function DriverAssetsEditor({
  driver,
  signerName,
  onUpdated,
}: DriverAssetsEditorProps) {
  const { store } = useLocalDrivers();
  const [initialsValue, setInitialsValue] = useState("");
  const [initialsLabel, setInitialsLabel] = useState("");
  const [signatureLabel, setSignatureLabel] = useState("");
  const [signInputOpen, setSignInputOpen] = useState(false);
  const [signInputKind, setSignInputKind] = useState<SignInputKind>("signature");
  const [error, setError] = useState<string | null>(null);

  const initialsAssets = getDriverInitialsAssets(driver);
  const signatureAssets = getDriverSignatureAssets(driver);
  const defaultInitials =
    driver.initials ??
    signerName
      .split(/\s+/)
      .map((part) => part[0]?.toUpperCase() ?? "")
      .join("")
      .slice(0, 6);

  const handleSuccess = (profile: DriverProfile): void => {
    setError(null);
    onUpdated?.(profile);
  };

  const addInitialsMutation = useMutation({
    mutationFn: async (value: string) => {
      if (!value.trim()) {
        throw new Error("Initials are required");
      }
      return store.addDriverInitials(
        driver.phoneNumber,
        value.trim(),
        initialsLabel.trim() || undefined,
        LOCAL_ACTOR,
      );
    },
    onSuccess: (profile) => {
      setInitialsValue("");
      setInitialsLabel("");
      handleSuccess(profile);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to add initials");
    },
  });

  const addSignatureMutation = useMutation({
    mutationFn: (dataUrl: string) => {
      const blob = dataUrlToBlob(dataUrl);
      return store.uploadDriverSignature(
        driver.phoneNumber,
        blob,
        signatureLabel.trim() || undefined,
        LOCAL_ACTOR,
      );
    },
    onSuccess: (profile) => {
      setSignatureLabel("");
      setSignInputOpen(false);
      handleSuccess(profile);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to add signature");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (assetId: string) => store.deleteDriverAsset(driver.phoneNumber, assetId),
    onSuccess: handleSuccess,
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to remove asset");
    },
  });

  const openSignInput = (kind: SignInputKind): void => {
    setSignInputKind(kind);
    setSignInputOpen(true);
  };

  const handleSignInputConfirm = (result: SignInputResult): void => {
    if (signInputKind === "initials") {
      const value =
        result.inputMethod === "cursive" && result.cursiveText
          ? result.cursiveText.toUpperCase()
          : defaultInitials;
      void addInitialsMutation.mutateAsync(value);
      setSignInputOpen(false);
      return;
    }

    void addSignatureMutation.mutateAsync(result.imageDataUrl);
  };

  return (
    <>
      <div className="space-y-4">
        {error && (
          <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}

        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          Choose mouse, Apple Pencil, or cursive font when adding signatures. Initials can be typed
          quickly or created with the same style options.
        </p>

        <div>
          <span className="text-sm font-medium">Initials</span>
          <div className="mt-2 space-y-2">
            {initialsAssets.length === 0 ? (
              <p className="text-sm text-gray-500">No initials saved yet.</p>
            ) : (
              initialsAssets.map((asset) => (
                <div
                  key={asset.id}
                  className="flex items-center justify-between rounded-lg border border-gray-200 px-3 py-2"
                >
                  <div>
                    <span className="font-semibold tracking-wide">{asset.value ?? asset.label}</span>
                    {asset.label && asset.label !== asset.value && (
                      <span className="ml-2 text-xs text-gray-500">{asset.label}</span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteMutation.mutateAsync(asset.id)}
                    disabled={deleteMutation.isPending}
                    className="rounded bg-red-50 px-2 py-1 text-xs font-medium text-red-700"
                  >
                    Remove
                  </button>
                </div>
              ))
            )}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <input
              type="text"
              value={initialsValue}
              onChange={(e) => setInitialsValue(e.target.value.toUpperCase().slice(0, 6))}
              placeholder="e.g. SO"
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm uppercase"
            />
            <input
              type="text"
              value={initialsLabel}
              onChange={(e) => setInitialsLabel(e.target.value)}
              placeholder="Label (optional)"
              className="rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void addInitialsMutation.mutateAsync(initialsValue)}
              disabled={addInitialsMutation.isPending || !initialsValue.trim()}
              className="rounded bg-logistics-100 px-3 py-1.5 text-xs font-medium text-logistics-700 disabled:opacity-50"
            >
              Add initials (text)
            </button>
            <button
              type="button"
              onClick={() => openSignInput("initials")}
              className="rounded bg-amber-100 px-3 py-1.5 text-xs font-medium text-amber-900"
            >
              Add initials (draw / cursive)
            </button>
          </div>
        </div>

        <div>
          <span className="text-sm font-medium">Signatures</span>
          <div className="mt-2 space-y-2">
            {signatureAssets.length === 0 ? (
              <p className="text-sm text-gray-500">No signatures saved yet.</p>
            ) : (
              signatureAssets.map((asset) => (
                <div
                  key={asset.id}
                  className="flex items-center gap-3 rounded-lg border border-gray-200 px-3 py-2"
                >
                  {asset.signatureUrl ? (
                    <img
                      src={asset.signatureUrl}
                      alt={asset.label}
                      className="h-10 max-w-[140px] object-contain"
                    />
                  ) : null}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{asset.label}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void deleteMutation.mutateAsync(asset.id)}
                    disabled={deleteMutation.isPending}
                    className="rounded bg-red-50 px-2 py-1 text-xs font-medium text-red-700"
                  >
                    Remove
                  </button>
                </div>
              ))
            )}
          </div>
          <input
            type="text"
            value={signatureLabel}
            onChange={(e) => setSignatureLabel(e.target.value)}
            placeholder="Signature label (optional)"
            className="mt-3 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={() => openSignInput("signature")}
            disabled={addSignatureMutation.isPending}
            className="mt-2 rounded bg-logistics-100 px-3 py-1.5 text-xs font-medium text-logistics-700"
          >
            Add signature
          </button>
        </div>
      </div>

      <SignInputModal
        open={signInputOpen}
        kind={signInputKind}
        signerName={signerName}
        defaultCursiveText={signInputKind === "initials" ? defaultInitials : signerName}
        onConfirm={handleSignInputConfirm}
        onCancel={() => setSignInputOpen(false)}
      />
    </>
  );
}
