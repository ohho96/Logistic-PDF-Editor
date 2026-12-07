import type { DriverProfile, ScriptSlot, ScriptSlotKind } from "@logistic-pdf/shared-types";
import { signInitials, signNameParts, splitDriverName } from "./driver-name";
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
    kind: "location",
    label: "Location",
    activeClass: "bg-teal-600 text-white",
    idleClass: "bg-teal-50 text-teal-800",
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

const SCRIPT_FIELD_LABELS: Record<ScriptSlotKind, string> = {
  signature: "Signature",
  initials: "Initials",
  name: "Name",
  firstName: "First name",
  lastName: "Last name",
  date: "Date",
  reference: "Reference",
  location: "Location",
  phone: "Phone",
  driverNumber: "Driver #",
  truckNumber: "Truck #",
  truckPlate: "Plate",
  partnerNumber: "Partner #",
  text: "Other",
  prefill: "Pre-filled",
};

const KEYWORD_KIND_ORDER: ScriptSlotKind[] = [
  "reference",
  "location",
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

/** Drivers on one load, looked up from the Drivers list (stored 0–4). */
export type DriverIndex = 0 | 1 | 2 | 3 | 4;
export const DRIVER_INDEXES: DriverIndex[] = [0, 1, 2, 3, 4];

/** Another party typed on Fill: Shipper, Consignee, or any custom name. */
export type PartyPerson = `party:${string}`;
export type ScriptSlotPerson = DriverIndex | "office" | PartyPerson;

/** Parties offered in the pickers; any other name can be added. */
export const PARTY_PRESETS = [
  "Shipper",
  "Consignee",
  "Receiver",
  "Dispatcher",
  "Other 1",
  "Other 2",
  "Other 3",
] as const;

export const SCRIPT_PEOPLE: ScriptSlotPerson[] = [
  ...DRIVER_INDEXES,
  "office",
  ...PARTY_PRESETS.map((name) => partyPerson(name)),
];

export function isDriverPerson(person: ScriptSlotPerson): person is DriverIndex {
  return typeof person === "number";
}

export function isPartyPerson(person: ScriptSlotPerson): person is PartyPerson {
  return typeof person === "string" && person.startsWith("party:");
}

/** A named party; the name is tidied the same way the desktop app does. */
export function partyPerson(name: string): ScriptSlotPerson {
  const tidy = name.replaceAll("::", ":").split(/\s+/).filter(Boolean).join(" ");
  if (!tidy || tidy.toLowerCase() === "office") {
    return "office";
  }
  return `party:${tidy}`;
}

export function partyName(person: PartyPerson): string {
  return person.slice("party:".length);
}

export function defaultPersonForKind(kind: ScriptSlotKind): ScriptSlotPerson {
  return isDriverOwnedKind(kind) ? 0 : "office";
}

export function parseScriptPerson(raw: unknown): ScriptSlotPerson {
  if (typeof raw === "number" && (DRIVER_INDEXES as number[]).includes(raw)) {
    return raw as DriverIndex;
  }
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (/^[0-4]$/.test(trimmed)) {
      return Number(trimmed) as DriverIndex;
    }
    if (trimmed.startsWith("party:")) {
      return partyPerson(trimmed.slice("party:".length));
    }
  }
  return "office";
}

export function slotPerson(slot: Pick<ScriptSlot, "driverIndex">): ScriptSlotPerson {
  return parseScriptPerson(slot.driverIndex);
}

export function personLabel(person: ScriptSlotPerson): string {
  if (person === "office") {
    return "Office";
  }
  if (isPartyPerson(person)) {
    return partyName(person);
  }
  return `Driver ${person}`;
}

export function personOptionLabel(person: ScriptSlotPerson): string {
  if (person === "office") {
    return "Office (dispatcher / CSR)";
  }
  if (isPartyPerson(person)) {
    return `${partyName(person)} (type on Fill)`;
  }
  return `${personLabel(person)} (from Drivers list)`;
}

/** Driver boxes in this group are typed on Fill, not filled from the Drivers list. */
export function groupTypesOnFill(group: Pick<ScriptInputGroup, "slots">): boolean {
  return group.slots.some((slot) => slot.typeOnFill === true);
}

export function personSelectValue(person: ScriptSlotPerson): string {
  return String(person);
}

export function scriptFieldLabel(kind: ScriptSlotKind): string {
  return SCRIPT_FIELD_LABELS[kind] ?? kind;
}

export function scriptInputPlaceholder(kind: ScriptSlotKind): string {
  if (kind === "reference") {
    return "Container, Load #, …";
  }
  if (kind === "location") {
    return "City, yard, address, …";
  }
  if (kind === "text") {
    return "Enter value";
  }
  if (isSignKind(kind)) {
    return "Type name or initials";
  }
  return "Enter value";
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
    return `${placementLabel(slot.kind, slotPerson(slot))}: ${value}`;
  }
  return placementLabel(slot.kind, slotPerson(slot));
}

export function placementLabel(
  kind: ScriptSlotKind,
  person: ScriptSlotPerson,
): string {
  const kindLabel = scriptFieldLabel(kind);
  if (person === "office") {
    return `Office ${kindLabel}`;
  }
  if (isPartyPerson(person)) {
    return `${partyName(person)} ${kindLabel}`;
  }
  return `Driver ${person} ${kindLabel}`;
}

export function slotGroupKey(slot: ScriptSlot): string {
  return `${slot.kind}::${slotPerson(slot)}::${slotReference(slot)}`;
}

export function scriptDriverIndexes(slots: ScriptSlot[]): DriverIndex[] {
  const used = new Set<DriverIndex>();
  for (const slot of slots) {
    const person = slotPerson(slot);
    if (isDriverPerson(person)) {
      used.add(person);
    }
  }
  return DRIVER_INDEXES.filter((index) => used.has(index));
}

export function scriptMaxDrivers(slots: ScriptSlot[]): number {
  return scriptDriverIndexes(slots).length;
}

export function slotsForDriverCount(slots: ScriptSlot[], driverCount: number): ScriptSlot[] {
  const allowed = new Set(scriptDriverIndexes(slots).slice(0, driverCount));
  return slots.filter((slot) => {
    const person = slotPerson(slot);
    return !isDriverPerson(person) || allowed.has(person);
  });
}

export interface ScriptInputGroup {
  key: string;
  ref: string;
  kind: ScriptSlotKind;
  driverIndex: ScriptSlotPerson;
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
      driverIndex: slotPerson(slot),
      slots: [slot],
    });
  }
  return [...groups.values()];
}

export function groupDisplayName(group: ScriptInputGroup, groups: ScriptInputGroup[]): string {
  const first = group.slots[0];
  const base = first ? slotDisplayLabel(first) : group.ref || scriptFieldLabel(group.kind);
  const peers = groups.filter(
    (item) => item.kind === group.kind && item.driverIndex === group.driverIndex,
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
  if (kind === "name") {
    return driver.name;
  }
  if (kind === "signature") {
    return signNameParts(driver).name;
  }
  if (kind === "firstName") {
    return driver.firstName?.trim() || splitDriverName(driver.name).firstName;
  }
  if (kind === "lastName") {
    return driver.lastName?.trim() || splitDriverName(driver.name).lastName;
  }
  if (kind === "initials") {
    return signInitials(driver);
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
  drivers: Partial<Record<DriverIndex, ScriptDriverPrefill>> = {},
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const group of groups) {
    const person = group.driverIndex;
    const driver = isDriverPerson(person) && !groupTypesOnFill(group) ? drivers[person] : undefined;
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
