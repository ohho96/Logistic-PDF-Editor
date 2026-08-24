import { useEffect, useMemo, useRef, useState } from "react";
import type { DriverRecord, ScriptSlot, SigningScript } from "@logistic-pdf/shared-types";
import { useLocalDrivers } from "../context/LocalDriverContext";
import {
  defaultGroupFonts,
  defaultGroupValues,
  expandGroupFonts,
  expandGroupValues,
  generatedFileName,
  groupDisplayName,
  groupSlotsForFill,
  groupSlotsForInput,
  scriptFieldLabel,
  scriptMaxDrivers,
  slotsForDriverCount,
} from "../lib/script-fields";
import {
  SCRIPT_FONTS,
  DEFAULT_SIGN_FONT_ID,
  getScriptFont,
  isScriptFontId,
  isSignKind,
  type ScriptFontId,
} from "../lib/script-fonts";
import { loadLastDriverPhones, saveLastDriverPhones } from "../lib/last-drivers";
import { saveFilledCopy } from "../lib/local-output-store";
import { OHHO_APP_FOLDER_NAME } from "../lib/ohho-format";
import { downloadGeneratedFile, generateSignedDocument } from "../lib/script-generate";

interface ScriptGenerateModalProps {
  script: SigningScript;
  drivers: DriverRecord[];
  onClose: () => void;
  onGenerated: (fileName: string) => void;
}

function sortedSlots(slots: ScriptSlot[]): ScriptSlot[] {
  return [...slots].sort((left, right) => {
    if (left.page !== right.page) {
      return left.page - right.page;
    }
    if (left.y !== right.y) {
      return left.y - right.y;
    }
    return left.x - right.x;
  });
}

function driverLabel(index: 1 | 2 | undefined): string {
  if (index === 1 || index === 2) {
    return `Driver ${index}`;
  }
  return "Shared";
}

export function ScriptGenerateModal({
  script,
  drivers,
  onClose,
  onGenerated,
}: ScriptGenerateModalProps) {
  const { docs } = useLocalDrivers();
  const allSlots = useMemo(() => sortedSlots(script.slots ?? []), [script.slots]);
  const maxDrivers = scriptMaxDrivers(allSlots);
  const [driverCount, setDriverCount] = useState(() => Math.max(1, maxDrivers || 1));
  const activeSlots = useMemo(
    () => slotsForDriverCount(allSlots, driverCount),
    [allSlots, driverCount],
  );
  const allGroups = useMemo(() => groupSlotsForInput(activeSlots), [activeSlots]);
  const groups = useMemo(() => groupSlotsForFill(activeSlots), [activeSlots]);
  const [values, setValues] = useState<Record<string, string>>(() => defaultGroupValues(groups));
  const [fonts, setFonts] = useState<Record<string, ScriptFontId>>(() => defaultGroupFonts(groups));
  const lastPhones = loadLastDriverPhones();
  const [driver1Phone, setDriver1Phone] = useState(lastPhones.driver1);
  const [driver2Phone, setDriver2Phone] = useState(lastPhones.driver2);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const appliedLastDrivers = useRef(false);

  useEffect(() => {
    setValues((current) => {
      const defaults = defaultGroupValues(groups);
      const next: Record<string, string> = {};
      for (const group of groups) {
        next[group.key] = current[group.key] ?? defaults[group.key] ?? "";
      }
      return next;
    });
    setFonts((current) => {
      const defaults = defaultGroupFonts(groups);
      const next: Record<string, ScriptFontId> = {};
      for (const group of groups) {
        if (!isSignKind(group.kind)) {
          continue;
        }
        next[group.key] = current[group.key] ?? defaults[group.key] ?? DEFAULT_SIGN_FONT_ID;
      }
      return next;
    });
  }, [groups]);

  const fileNamePreview = useMemo(() => {
    const sample = docs.getDocument(script.initialDocumentId);
    const extension = sample?.fileName.split(".").pop() ?? "pdf";
    return generatedFileName(
      script.name,
      activeSlots,
      expandGroupValues(allGroups, { ...defaultGroupValues(allGroups), ...values }),
      extension,
    );
  }, [activeSlots, allGroups, docs, script.initialDocumentId, script.name, values]);

  const fillFromDriver = (which: 1 | 2, phoneNumber: string): void => {
    if (which === 1) {
      setDriver1Phone(phoneNumber);
    } else {
      setDriver2Phone(phoneNumber);
    }
    if (!phoneNumber) {
      return;
    }
    const driver = drivers.find((item) => item.phoneNumber === phoneNumber);
    if (!driver) {
      setError("Driver not found");
      return;
    }
    const matching = groups.filter((group) =>
      which === 2 ? group.driverIndex === 2 : group.driverIndex !== 2,
    );
    setValues((current) => ({
      ...current,
      ...defaultGroupValues(matching, which === 1 ? driver : undefined, which === 2 ? driver : undefined),
    }));
    setError(null);
  };

  useEffect(() => {
    if (appliedLastDrivers.current || groups.length === 0 || drivers.length === 0) {
      return;
    }
    const last = loadLastDriverPhones();
    if (last.driver1 && drivers.some((item) => item.phoneNumber === last.driver1)) {
      fillFromDriver(1, last.driver1);
    }
    if (last.driver2 && drivers.some((item) => item.phoneNumber === last.driver2)) {
      fillFromDriver(2, last.driver2);
    }
    appliedLastDrivers.current = true;
  }, [drivers, groups]);

  const generate = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      const file = await docs.getDocumentFile(script.initialDocumentId);
      const generated = await generateSignedDocument({
        file,
        scriptName: script.name,
        slots: activeSlots,
        values: expandGroupValues(allGroups, { ...defaultGroupValues(allGroups), ...values }),
        fonts: expandGroupFonts(allGroups, fonts),
      });
      saveLastDriverPhones({ driver1: driver1Phone, driver2: driver2Phone });
      downloadGeneratedFile(generated.blob, generated.fileName);
      try {
        await saveFilledCopy(generated.fileName, generated.blob);
      } catch (saveError: unknown) {
        console.error("Could not save a copy to out/", saveError);
      }
      onGenerated(generated.fileName);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to generate file");
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
        <h2 className="text-lg font-semibold">Generate file — {script.name}</h2>
        <p className="mt-1 text-sm text-gray-500">
          Type load/container values in Reference rows. A stamped copy downloads and is also saved
          in{" "}
          <code className="rounded bg-gray-100 px-1">Documents/{OHHO_APP_FOLDER_NAME}/out</code>.
          The original in doc/ is not changed.
        </p>

        {error && (
          <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}

        {maxDrivers > 0 && (
          <fieldset className="mt-4">
            <legend className="text-sm font-medium">How many drivers?</legend>
            <div className="mt-2 flex gap-3">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="driver-count"
                  checked={driverCount === 1}
                  onChange={() => setDriverCount(1)}
                />
                1 driver
              </label>
              {maxDrivers >= 2 && (
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="driver-count"
                    checked={driverCount === 2}
                    onChange={() => setDriverCount(2)}
                  />
                  2 drivers
                </label>
              )}
            </div>
            {driverCount === 1 && maxDrivers >= 2 && (
              <p className="mt-1 text-xs text-gray-500">Driver 2 fields will be left blank.</p>
            )}
          </fieldset>
        )}

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <label className="block">
            <span className="text-sm font-medium">Fill from driver 1 (optional)</span>
            <select
              value={driver1Phone}
              onChange={(e) => fillFromDriver(1, e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
            >
              <option value="">Type values below, or pick a driver</option>
              {drivers.map((driver) => (
                <option key={driver.phoneNumber} value={driver.phoneNumber}>
                  {driver.name} ({driver.phoneNumber})
                </option>
              ))}
            </select>
          </label>
          {driverCount >= 2 && (
            <label className="block">
              <span className="text-sm font-medium">Fill from driver 2 (optional)</span>
              <select
                value={driver2Phone}
                onChange={(e) => fillFromDriver(2, e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2"
              >
                <option value="">Type values below, or pick a driver</option>
                {drivers.map((driver) => (
                  <option key={driver.phoneNumber} value={driver.phoneNumber}>
                    {driver.name} ({driver.phoneNumber})
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        <div className="mt-4 overflow-x-auto rounded-lg border border-gray-200">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-gray-50 text-xs uppercase text-gray-500">
              <tr>
                <th className="px-3 py-2 font-medium">Field</th>
                <th className="px-3 py-2 font-medium">Type</th>
                <th className="px-3 py-2 font-medium">Boxes</th>
                <th className="px-3 py-2 font-medium">Driver</th>
                <th className="px-3 py-2 font-medium">Value</th>
                <th className="px-3 py-2 font-medium">Sign font</th>
              </tr>
            </thead>
            <tbody>
              {groups.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-3 py-4 text-sm text-gray-500">
                    {activeSlots.length === 0
                      ? "This script has no fields yet."
                      : "All fields are pre-filled on the script. Generate stamps those values."}
                  </td>
                </tr>
              )}
              {groups.map((group) => {
                const sign = isSignKind(group.kind);
                const font = getScriptFont(fonts[group.key] ?? "dancing-script");
                return (
                  <tr key={group.key} className="border-t border-gray-100">
                    <td className="px-3 py-2 text-gray-700">{groupDisplayName(group, groups)}</td>
                    <td className="px-3 py-2 text-gray-500">{scriptFieldLabel(group.kind)}</td>
                    <td className="px-3 py-2 text-gray-500">{group.slots.length}</td>
                    <td className="px-3 py-2 text-gray-500">{driverLabel(group.driverIndex)}</td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={values[group.key] ?? ""}
                        onChange={(e) =>
                          setValues((current) => ({ ...current, [group.key]: e.target.value }))
                        }
                        placeholder={
                          group.kind === "reference"
                            ? "Container, Load #, …"
                            : sign
                              ? "Type name or initials"
                              : "Enter value"
                        }
                        className="w-full rounded border border-gray-300 px-2 py-1.5"
                        style={
                          sign
                            ? {
                                fontFamily: font.css,
                                fontWeight: font.weight,
                                color: "#000000",
                              }
                            : undefined
                        }
                      />
                    </td>
                    <td className="px-3 py-2">
                      {sign ? (
                        <select
                          value={fonts[group.key] ?? "dancing-script"}
                          onChange={(e) => {
                            const next = e.target.value;
                            if (!isScriptFontId(next)) {
                              return;
                            }
                            setFonts((current) => ({
                              ...current,
                              [group.key]: next,
                            }));
                          }}
                          className="w-full rounded border border-gray-300 px-2 py-1.5"
                        >
                          {SCRIPT_FONTS.map((option) => (
                            <option key={option.id} value={option.id}>
                              {option.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-xs text-gray-400">Printed</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <p className="mt-3 text-xs text-gray-500">
          Download name: <code className="rounded bg-gray-100 px-1">{fileNamePreview}</code>
        </p>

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
            onClick={() => void generate()}
            disabled={pending || activeSlots.length === 0}
            className="flex-1 rounded-lg bg-logistics-500 py-2 text-white disabled:opacity-50"
          >
            {pending ? "Generating..." : "Generate file"}
          </button>
        </div>
      </div>
    </div>
  );
}
