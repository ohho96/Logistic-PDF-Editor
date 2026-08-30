import type { OhhoStoredAsset, OhhoStoredDriver } from "./ohho-format";
import { driverNumbersLookEqual, phonesLookEqual } from "./fill-rows";
import { normalizePhoneNumber } from "./phone-utils";

export const DRIVER_SHARE_KIND = "driver-share";

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function cloneDriver(driver: OhhoStoredDriver): OhhoStoredDriver {
  return {
    ...driver,
    assets: driver.assets.map((asset) => ({ ...asset })),
  };
}

function preferText(current: string | undefined, incoming: string | undefined): string | undefined {
  const next = incoming?.trim();
  if (!next) {
    return current;
  }
  return next;
}

function assetKey(asset: OhhoStoredAsset): string {
  if (asset.kind === "initials") {
    return `initials:${asset.value}`;
  }
  return `signature:${asset.imageDataUrl}`;
}

export function mergeDriverAssets(
  current: OhhoStoredAsset[],
  incoming: OhhoStoredAsset[],
): OhhoStoredAsset[] {
  const merged = current.map((asset) => ({ ...asset }));
  const seen = new Set(merged.map((asset) => assetKey(asset)));
  for (const asset of incoming) {
    const key = assetKey(asset);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push({ ...asset });
  }
  return merged;
}

export function findMatchingDriverIndex(
  drivers: Array<Pick<OhhoStoredDriver, "phoneNumber" | "driverNumber">>,
  incoming: Pick<OhhoStoredDriver, "phoneNumber" | "driverNumber">,
): number {
  const byPhone = drivers.findIndex((driver) =>
    phonesLookEqual(driver.phoneNumber, incoming.phoneNumber),
  );
  if (byPhone >= 0) {
    return byPhone;
  }
  const incomingNumber = incoming.driverNumber ?? "";
  if (!incomingNumber.trim()) {
    return -1;
  }
  return drivers.findIndex((driver) =>
    driverNumbersLookEqual(driver.driverNumber ?? "", incomingNumber),
  );
}

export function applyIncomingDriver(
  current: OhhoStoredDriver,
  incoming: OhhoStoredDriver,
): OhhoStoredDriver {
  const firstName = preferText(current.firstName, incoming.firstName);
  const lastName = preferText(current.lastName, incoming.lastName);
  return {
    ...current,
    phoneNumber: incoming.phoneNumber.trim() || current.phoneNumber,
    driverNumber: preferText(current.driverNumber, incoming.driverNumber),
    firstName,
    lastName,
    name: preferText(current.name, incoming.name) || current.name,
    truckNumber: preferText(current.truckNumber, incoming.truckNumber),
    truckPlate: preferText(current.truckPlate, incoming.truckPlate),
    partnerNumber: preferText(current.partnerNumber, incoming.partnerNumber),
    assets: mergeDriverAssets(current.assets, incoming.assets),
  };
}

export function storedDriversLookEqual(left: OhhoStoredDriver, right: OhhoStoredDriver): boolean {
  const leftKeys = left.assets.map((asset) => assetKey(asset)).sort();
  const rightKeys = right.assets.map((asset) => assetKey(asset)).sort();
  return (
    phonesLookEqual(left.phoneNumber, right.phoneNumber) &&
    (left.driverNumber ?? "") === (right.driverNumber ?? "") &&
    (left.firstName ?? "") === (right.firstName ?? "") &&
    (left.lastName ?? "") === (right.lastName ?? "") &&
    left.name === right.name &&
    (left.truckNumber ?? "") === (right.truckNumber ?? "") &&
    (left.truckPlate ?? "") === (right.truckPlate ?? "") &&
    (left.partnerNumber ?? "") === (right.partnerNumber ?? "") &&
    leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) => key === rightKeys[index])
  );
}

export function collapseDuplicateDrivers(drivers: OhhoStoredDriver[]): OhhoStoredDriver[] {
  const result: OhhoStoredDriver[] = [];
  for (const driver of drivers) {
    const index = findMatchingDriverIndex(result, driver);
    if (index < 0) {
      result.push(cloneDriver(driver));
      continue;
    }
    const current = result[index];
    if (!current) {
      continue;
    }
    result[index] = applyIncomingDriver(current, driver);
  }
  return result;
}

export function mergeStoredDrivers(
  existing: OhhoStoredDriver[],
  incoming: OhhoStoredDriver[],
  createdBy: string,
  now: string,
  createId: () => string,
): { drivers: OhhoStoredDriver[]; added: number; updated: number; unchanged: number } {
  const drivers = collapseDuplicateDrivers(existing);
  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const source of collapseDuplicateDrivers(incoming)) {
    const index = findMatchingDriverIndex(drivers, source);
    if (index < 0) {
      drivers.push({
        ...cloneDriver(source),
        userId: source.userId || createId(),
        createdAt: source.createdAt || now,
        createdBy: source.createdBy || createdBy,
      });
      added += 1;
      continue;
    }
    const current = drivers[index];
    if (!current) {
      continue;
    }
    const next = applyIncomingDriver(current, source);
    if (storedDriversLookEqual(current, next)) {
      unchanged += 1;
      continue;
    }
    drivers[index] = next;
    updated += 1;
  }

  return {
    drivers: collapseDuplicateDrivers(drivers),
    added,
    updated,
    unchanged,
  };
}

function parseStoredAsset(value: unknown): OhhoStoredAsset | null {
  const record = asRecord(value);
  if (!record || typeof record.id !== "string" || typeof record.label !== "string") {
    return null;
  }
  if (typeof record.createdAt !== "string" || typeof record.createdBy !== "string") {
    return null;
  }
  if (record.kind === "initials" && typeof record.value === "string") {
    return {
      id: record.id,
      kind: "initials",
      label: record.label,
      value: record.value,
      createdAt: record.createdAt,
      createdBy: record.createdBy,
    };
  }
  if (record.kind === "signature" && typeof record.imageDataUrl === "string") {
    return {
      id: record.id,
      kind: "signature",
      label: record.label,
      imageDataUrl: record.imageDataUrl,
      createdAt: record.createdAt,
      createdBy: record.createdBy,
    };
  }
  return null;
}

function parseStoredDriver(value: unknown): OhhoStoredDriver | null {
  const record = asRecord(value);
  if (!record || typeof record.phoneNumber !== "string") {
    return null;
  }
  let phoneNumber: string;
  try {
    phoneNumber = normalizePhoneNumber(record.phoneNumber);
  } catch {
    return null;
  }
  const assets = Array.isArray(record.assets)
    ? record.assets.flatMap((item) => {
        const asset = parseStoredAsset(item);
        return asset ? [asset] : [];
      })
    : [];
  return {
    phoneNumber,
    userId: typeof record.userId === "string" && record.userId ? record.userId : phoneNumber,
    driverNumber: typeof record.driverNumber === "string" ? record.driverNumber : undefined,
    firstName: typeof record.firstName === "string" ? record.firstName : undefined,
    lastName: typeof record.lastName === "string" ? record.lastName : undefined,
    name: typeof record.name === "string" && record.name ? record.name : phoneNumber,
    truckNumber: typeof record.truckNumber === "string" ? record.truckNumber : undefined,
    truckPlate: typeof record.truckPlate === "string" ? record.truckPlate : undefined,
    partnerNumber: typeof record.partnerNumber === "string" ? record.partnerNumber : undefined,
    createdAt: typeof record.createdAt === "string" ? record.createdAt : new Date().toISOString(),
    createdBy: typeof record.createdBy === "string" ? record.createdBy : "",
    assets,
  };
}

export function parseSharedDriverFile(raw: string): OhhoStoredDriver[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("This file is not a shared driver file");
  }
  const record = asRecord(parsed);
  if (!record) {
    throw new Error("This file is not a shared driver file");
  }
  if (record.kind === "script" || record.kind === "script-share") {
    throw new Error("This is a script file. Import it on Scripts.");
  }
  if (!Array.isArray(record.drivers)) {
    throw new Error("This file has no drivers");
  }
  const drivers = record.drivers.flatMap((item) => {
    const driver = parseStoredDriver(item);
    return driver ? [driver] : [];
  });
  if (drivers.length === 0) {
    throw new Error("This file has no drivers");
  }
  return drivers;
}

export function serializeDriverShare(drivers: OhhoStoredDriver[]): string {
  return JSON.stringify(
    {
      version: 1,
      kind: DRIVER_SHARE_KIND,
      drivers,
    },
    null,
    2,
  );
}
