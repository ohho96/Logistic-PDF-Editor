import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { DriverProfile } from "@logistic-pdf/shared-types";
import { useLocalDrivers } from "../context/LocalDriverContext";
import { driverNameParts, joinDriverName } from "../lib/driver-name";
import { LOCAL_ACTOR } from "../lib/local-actor";
import { normalizePhoneNumber } from "../lib/phone-utils";
import { DriverAssetsEditor } from "./DriverAssetsEditor";

interface DriverFormModalProps {
  mode: "add" | "edit";
  driver?: DriverProfile;
  onClose: () => void;
  onSaved?: () => void;
}

function nameStateFromDriver(driver?: DriverProfile): { firstName: string; lastName: string } {
  if (!driver) {
    return { firstName: "", lastName: "" };
  }
  const names = driverNameParts(driver);
  return { firstName: names.firstName, lastName: names.lastName };
}

function RequiredLabel({ children }: { children: string }) {
  return (
    <span className="text-sm font-medium">
      {children} <span className="text-red-500">*</span>
    </span>
  );
}

export function DriverFormModal({
  mode,
  driver,
  onClose,
  onSaved,
}: DriverFormModalProps) {
  const { store } = useLocalDrivers();
  const queryClient = useQueryClient();
  const [phase, setPhase] = useState<"add" | "edit">(mode);
  const isAdd = phase === "add";
  const initialNames = nameStateFromDriver(driver);

  const [phoneNumber, setPhoneNumber] = useState(driver?.phoneNumber ?? "");
  const [driverNumber, setDriverNumber] = useState(driver?.driverNumber ?? "");
  const [firstName, setFirstName] = useState(initialNames.firstName);
  const [lastName, setLastName] = useState(initialNames.lastName);
  const [truckNumber, setTruckNumber] = useState(driver?.truckNumber ?? "");
  const [truckPlate, setTruckPlate] = useState(driver?.truckPlate ?? "");
  const [partnerNumber, setPartnerNumber] = useState(driver?.partnerNumber ?? "");
  const [editedDriver, setEditedDriver] = useState<DriverProfile | undefined>(driver);
  const [addedNotice, setAddedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const invalidateDrivers = (): void => {
    void queryClient.invalidateQueries({ queryKey: ["local-driver-profiles"] });
    void queryClient.invalidateQueries({ queryKey: ["local-drivers"] });
  };

  const applyProfile = (profile: DriverProfile): void => {
    const names = driverNameParts(profile);
    setPhoneNumber(profile.phoneNumber);
    setDriverNumber(profile.driverNumber ?? "");
    setFirstName(names.firstName);
    setLastName(names.lastName);
    setTruckNumber(profile.truckNumber ?? "");
    setTruckPlate(profile.truckPlate ?? "");
    setPartnerNumber(profile.partnerNumber ?? "");
  };

  const validateFields = (): { firstName: string; lastName: string; normalizedPhone: string } => {
    if (isAdd && !phoneNumber.trim()) {
      throw new Error("Phone number is required");
    }
    if (!driverNumber.trim()) {
      throw new Error("Driver number is required");
    }
    if (!firstName.trim()) {
      throw new Error("First name is required");
    }
    if (!lastName.trim()) {
      throw new Error("Last name is required");
    }

    let normalizedPhone = phoneNumber.trim();
    if (isAdd) {
      normalizedPhone = normalizePhoneNumber(phoneNumber);
    }

    return {
      firstName: firstName.trim(),
      lastName: lastName.trim(),
      normalizedPhone,
    };
  };

  const saveMutation = useMutation({
    mutationFn: async () => {
      const { firstName: nextFirst, lastName: nextLast, normalizedPhone } = validateFields();
      const truckPayload = {
        truckNumber: truckNumber.trim() || undefined,
        truckPlate: truckPlate.trim() || undefined,
        partnerNumber: partnerNumber.trim() || undefined,
      };

      if (isAdd) {
        const registered = await store.registerDriver(
          {
            phoneNumber: normalizedPhone,
            driverNumber: driverNumber.trim(),
            name: joinDriverName(nextFirst, nextLast),
            firstName: nextFirst,
            lastName: nextLast,
            ...truckPayload,
          },
          LOCAL_ACTOR,
        );
        return store.getDriver(registered.phoneNumber);
      }

      return store.updateDriver(editedDriver?.phoneNumber ?? driver!.phoneNumber, {
        driverNumber: driverNumber.trim(),
        firstName: nextFirst,
        lastName: nextLast,
        ...truckPayload,
      });
    },
    onSuccess: (profile) => {
      invalidateDrivers();
      onSaved?.();

      if (isAdd) {
        setPhase("edit");
        setEditedDriver(profile);
        applyProfile(profile);
        setAddedNotice("Driver added. Use the buttons below to save initials and signatures.");
        setError(null);
        return;
      }

      onClose();
    },
    onError: (err) => {
      const message = err instanceof Error ? err.message : "Save failed";
      if (message === "invalid phone number format") {
        setError("Enter a valid 10-digit US phone number");
        return;
      }
      setError(message);
    },
  });

  const displayName = joinDriverName(firstName, lastName, "Driver");
  const canSave =
    driverNumber.trim().length > 0 &&
    firstName.trim().length > 0 &&
    lastName.trim().length > 0 &&
    (!isAdd || phoneNumber.trim().length > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-semibold">{isAdd ? "Add driver" : "Edit driver"}</h2>
        <p className="mt-1 text-sm text-gray-500">
          {isAdd ? "Save this driver in Driver.ohho96" : editedDriver?.phoneNumber}
        </p>

        {addedNotice && (
          <div className="mt-3 rounded-lg bg-green-50 px-3 py-2 text-sm text-green-800">
            {addedNotice}
          </div>
        )}

        {error && (
          <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}

        <div className="mt-4 space-y-3">
          {isAdd ? (
            <label className="block">
              <RequiredLabel>Phone number</RequiredLabel>
              <input
                type="tel"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                placeholder="+15555550100"
                required
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
          ) : null}

          <label className="block">
            <RequiredLabel>Driver number</RequiredLabel>
            <input
              type="text"
              value={driverNumber}
              onChange={(e) => setDriverNumber(e.target.value)}
              required
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
            />
          </label>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <RequiredLabel>First name</RequiredLabel>
              <input
                type="text"
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            <label className="block">
              <RequiredLabel>Last name</RequiredLabel>
              <input
                type="text"
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                required
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <label className="block">
              <span className="text-sm font-medium">Truck number</span>
              <input
                type="text"
                value={truckNumber}
                onChange={(e) => setTruckNumber(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium">Truck plate</span>
              <input
                type="text"
                value={truckPlate}
                onChange={(e) => setTruckPlate(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
            <label className="block">
              <span className="text-sm font-medium">Partner #</span>
              <input
                type="text"
                value={partnerNumber}
                onChange={(e) => setPartnerNumber(e.target.value)}
                placeholder="Optional"
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              />
            </label>
          </div>

          {!isAdd && editedDriver && (
            <DriverAssetsEditor
              driver={editedDriver}
              signerName={displayName}
              onUpdated={(profile) => {
                setEditedDriver(profile);
                invalidateDrivers();
                onSaved?.();
              }}
            />
          )}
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
            onClick={() => void saveMutation.mutateAsync()}
            disabled={!canSave || saveMutation.isPending}
            className="flex-1 rounded-lg bg-logistics-500 py-2 text-white disabled:opacity-50"
          >
            {saveMutation.isPending
              ? "Saving..."
              : isAdd
                ? "Add driver"
                : "Save profile changes"}
          </button>
        </div>
      </div>
    </div>
  );
}
