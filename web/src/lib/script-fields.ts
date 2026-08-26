import type { DriverProfile, ScriptSlot, ScriptSlotKind } from "@logistic-pdf/shared-types";
import { splitDriverName } from "./driver-name";
import { sanitizeFileName } from "./ohho-format";
import { DEFAULT_SIGN_FONT_ID, isSignKind, type ScriptFontId } from "./script-fonts";

export interface ScriptFieldTool {
  kind: ScriptSlotKind;
  label: string;
  activeClass: string;
  idleClass: string;
}

export const SCRIPT_FIELD_TOOLS: ScriptFieldTool[] = [
  {
    kind: "signature",
    label: "Signature",
    activeClass: "bg-blue-600 text-white",
    idleClass: "bg-blue-50 text-blue-700",
  },
  {
    kind: "initials",
    label: "Initials",
    activeClass: "bg-amber-600 text-white",
    idleClass: "bg-amber-50 text-amber-800",
  },
  {
    kind: "name",
    label: "Name",
    activeClass: "bg-emerald-600 text-white",
    idleClass: "bg-emerald-50 text-emerald-800",
  },
  {
    kind: "firstName",
    label: "First name",
    activeClass: "bg-lime-600 text-white",
    idleClass: "bg-lime-50 text-lime-800",
  },
  {
    kind: "lastName",
    label: "Last name",
    activeClass: "bg-green-700 text-white",
    idleClass: "bg-green-50 text-green-800",
  },
  {
    kind: "date",
    label: "Date",
    activeClass: "bg-violet-600 text-white",
    idleClass: "bg-violet-50 text-violet-800",
  },
  {
    kind: "reference",
    label: "Reference",
    activeClass: "bg-indigo-600 text-white",
    idleClass: "bg-indigo-50 text-indigo-800",
  },
  {
    kind: "phone",
    label: "Phone",
    activeClass: "bg-cyan-600 text-white",
    idleClass: "bg-cyan-50 text-cyan-800",
  },
  {
    kind: "driverNumber",
    label: "Driver #",
    activeClass: "bg-sky-600 text-white",
    idleClass: "bg-sky-50 text-sky-800",
  },
  {
    kind: "truckNumber",
    label: "Truck #",
    activeClass: "bg-orange-600 text-white",
    idleClass: "bg-orange-50 text-orange-800",
  },
  {
    kind: "truckPlate",
    label: "Plate",
    activeClass: "bg-rose-600 text-white",
    idleClass: "bg-rose-50 text-rose-800",
  },
  {
    kind: "partnerNumber",
    label: "Partner #",
    activeClass: "bg-teal-600 text-white",
    idleClass: "bg-teal-50 text-teal-800",
  },
  {
    kind: "text",
    label: "Other",
    activeClass: "bg-gray-700 text-white",
    idleClass: "bg-gray-100 text-gray-700",
  },
  {
    kind: "prefill",
    label: "Pre-filled",
    activeClass: "bg-slate-700 text-white",
    idleClass: "bg-slate-100 text-slate-800",
  },
];

const KEYWORD_KIND_ORDER: ScriptSlotKind[] = [
  "reference",
  "name",
  "firstName",
  "lastName",
  "driverNumber",
  "phone",
  "truckNumber",
  "truckPlate",
  "partnerNumber",
  "text",
];

const DRIVER_OWNED_KINDS: ScriptSlotKind[] = [
  "signature",
  "initials",
  "name",
  "firstName",
  "lastName",
  "phone",
  "driverNumber",
];

export type ScriptDriverPrefill = Pick<
  DriverProfile,
  | "name"
  | "firstName"
  | "lastName"
  | "phoneNumber"
  | "driverNumber"
  | "truckNumber"
  | "truckPlate"
  | "partnerNumber"
  | "initials"
>;

export function isDriverOwnedKind(kind: ScriptSlotKind): boolean {
  return DRIVER_OWNED_KINDS.includes(kind);
}

export function defaultDriverForKind(kind: ScriptSlotKind): 0 | 1 | 2 {
  return isDriverOwnedKind(kind) ? 1 : 0;
}

export function scriptFieldLabel(kind: ScriptSlotKind): string {
  return SCRIPT_FIELD_TOOLS.find((tool) => tool.kind === kind)?.label ?? kind;
}

export function slotReference(slot: ScriptSlot): string {
  return slot.ref?.trim() ?? "";
}

export function slotPrefill(slot: ScriptSlot): string {
  return slot.prefill?.trim() ?? "";
}

export function groupPrefill(group: ScriptInputGroup): string {
  for (const slot of group.slots) {
    const value = slotPrefill(slot);
    if (value) {
      return value;
    }
  }
  return "";
}

export function groupIsPrefill(group: ScriptInputGroup): boolean {
  return group.kind === "prefill" || groupPrefill(group).length > 0;
}

export function groupSlotsForFill(slots: ScriptSlot[]): ScriptInputGroup[] {
  return groupSlotsForInput(slots).filter((group) => !groupIsPrefill(group));
}

export function slotDisplayLabel(slot: ScriptSlot): string {
  if (slot.kind === "prefill") {
    return slotPrefill(slot) || "Pre-filled";
  }
  const value = slotPrefill(slot);
  if (value) {
    return `${placementLabel(slot.kind, slot.driverIndex)}: ${value}`;
  }
  return placementLabel(slot.kind, slot.driverIndex);
}

export function placementLabel(
  kind: ScriptSlotKind,
  driverIndex: 1 | 2 | undefined,
): string {
  const kindLabel = scriptFieldLabel(kind);
  if (driverIndex === 1 || driverIndex === 2) {
    return `Driver ${driverIndex} ${kindLabel}`;
  }
  return kindLabel;
}

export function slotGroupKey(slot: ScriptSlot): string {
  return `${slot.kind}::${slot.driverIndex ?? 0}::${slotReference(slot)}`;
}

export function scriptMaxDrivers(slots: ScriptSlot[]): number {
  let max = 0;
  for (const slot of slots) {
    if (slot.driverIndex === 1 || slot.driverIndex === 2) {
      max = Math.max(max, slot.driverIndex);
    }
  }
  return max;
}

export function slotsForDriverCount(slots: ScriptSlot[], driverCount: number): ScriptSlot[] {
  return slots.filter((slot) => !slot.driverIndex || slot.driverIndex <= driverCount);
}

export interface ScriptInputGroup {
  key: string;
  ref: string;
  kind: ScriptSlotKind;
  driverIndex?: 1 | 2;
  slots: ScriptSlot[];
}

export function groupSlotsForInput(slots: ScriptSlot[]): ScriptInputGroup[] {
  const groups = new Map<string, ScriptInputGroup>();
  for (const slot of slots) {
    const key = slotGroupKey(slot);
    const existing = groups.get(key);
    if (existing) {
      existing.slots.push(slot);
      continue;
    }
    groups.set(key, {
      key,
      ref: slotReference(slot),
      kind: slot.kind,
      driverIndex: slot.driverIndex,
      slots: [slot],
    });
  }
  return [...groups.values()];
}

export function groupDisplayName(group: ScriptInputGroup, groups: ScriptInputGroup[]): string {
  const first = group.slots[0];
  const base = first ? slotDisplayLabel(first) : group.ref || scriptFieldLabel(group.kind);
  const peers = groups.filter(
    (item) => item.kind === group.kind && (item.driverIndex ?? 0) === (group.driverIndex ?? 0),
  );
  if (peers.length <= 1) {
    return base;
  }
  return `${base} ${peers.indexOf(group) + 1}`;
}

export function expandGroupValues(
  groups: ScriptInputGroup[],
  groupValues: Record<string, string>,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const group of groups) {
    const value = groupValues[group.key] ?? "";
    for (const slot of group.slots) {
      values[slot.id] = value;
    }
  }
  return values;
}

export function expandGroupFonts(
  groups: ScriptInputGroup[],
  groupFonts: Record<string, ScriptFontId>,
): Record<string, ScriptFontId> {
  const fonts: Record<string, ScriptFontId> = {};
  for (const group of groups) {
    const font = groupFonts[group.key];
    if (!font) {
      continue;
    }
    for (const slot of group.slots) {
      fonts[slot.id] = font;
    }
  }
  return fonts;
}

export function formatScriptDate(at = new Date()): string {
  const month = String(at.getMonth() + 1).padStart(2, "0");
  const day = String(at.getDate()).padStart(2, "0");
  return `${month}/${day}/${at.getFullYear()}`;
}

export function initialsFromName(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export function defaultSlotValue(kind: ScriptSlotKind, driver?: ScriptDriverPrefill): string {
  if (kind === "date") {
    return formatScriptDate();
  }
  if (!driver) {
    return "";
  }
  if (kind === "name" || kind === "signature") {
    return driver.name;
  }
  if (kind === "firstName") {
    return driver.firstName?.trim() || splitDriverName(driver.name).firstName;
  }
  if (kind === "lastName") {
    return driver.lastName?.trim() || splitDriverName(driver.name).lastName;
  }
  if (kind === "initials") {
    return driver.initials?.trim() || initialsFromName(driver.name);
  }
  if (kind === "phone") {
    return driver.phoneNumber;
  }
  if (kind === "driverNumber") {
    return driver.driverNumber ?? "";
  }
  if (kind === "truckNumber") {
    return driver.truckNumber ?? "";
  }
  if (kind === "truckPlate") {
    return driver.truckPlate ?? "";
  }
  if (kind === "partnerNumber") {
    return driver.partnerNumber ?? "";
  }
  return "";
}

export function defaultSlotValues(
  slots: ScriptSlot[],
  driver?: ScriptDriverPrefill,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const slot of slots) {
    values[slot.id] = slotPrefill(slot) || defaultSlotValue(slot.kind, driver);
  }
  return values;
}

export function defaultGroupValues(
  groups: ScriptInputGroup[],
  driver1?: ScriptDriverPrefill,
  driver2?: ScriptDriverPrefill,
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const group of groups) {
    const driver = group.driverIndex === 2 ? driver2 : driver1;
    values[group.key] = groupPrefill(group) || defaultSlotValue(group.kind, driver);
  }
  return values;
}

export function defaultGroupFonts(groups: ScriptInputGroup[]): Record<string, ScriptFontId> {
  const fonts: Record<string, ScriptFontId> = {};
  for (const group of groups) {
    if (isSignKind(group.kind)) {
      fonts[group.key] = DEFAULT_SIGN_FONT_ID;
    }
  }
  return fonts;
}

export function generatedFileName(
  scriptName: string,
  slots: ScriptSlot[],
  values: Record<string, string>,
  extension: string,
): string {
  const byKind = new Map<ScriptSlotKind, string>();
  for (const slot of slots) {
    const value = values[slot.id]?.trim();
    if (!value || isSignKind(slot.kind) || slot.kind === "date" || byKind.has(slot.kind)) {
      continue;
    }
    byKind.set(slot.kind, value);
  }

  const keywords = KEYWORD_KIND_ORDER.map((kind) => byKind.get(kind))
    .filter((value): value is string => Boolean(value))
    .map((value) => sanitizeFileName(value))
    .filter(Boolean)
    .slice(0, 4);

  if (keywords.length === 0) {
    for (const slot of slots) {
      const value = values[slot.id]?.trim();
      if (!value || isSignKind(slot.kind) || slot.kind === "date") {
        continue;
      }
      const part = sanitizeFileName(value);
      if (part) {
        keywords.push(part);
      }
      if (keywords.length >= 3) {
        break;
      }
    }
  }

  const base = [sanitizeFileName(scriptName) || "document", ...keywords].join("-").slice(0, 120);
  const ext = extension.replace(/^\./, "").toLowerCase() || "pdf";
  return `${base}.${ext}`;
}
