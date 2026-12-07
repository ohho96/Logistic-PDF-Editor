import { DRIVER_INDEXES, type DriverIndex } from "./script-fields";

const STORAGE_KEY = "ohho96-last-driver-phones";

export type LastDriverPhones = Record<DriverIndex, string>;

function emptyPhones(): LastDriverPhones {
  return { 0: "", 1: "", 2: "", 3: "", 4: "" };
}

function asPhone(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function loadLastDriverPhones(): LastDriverPhones {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return emptyPhones();
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") {
      return emptyPhones();
    }
    const record = parsed as Record<string, unknown>;
    const phones = emptyPhones();
    for (const index of DRIVER_INDEXES) {
      phones[index] = asPhone(record[String(index)] ?? record[`driver${index}`]);
    }
    return phones;
  } catch {
    return emptyPhones();
  }
}

export function saveLastDriverPhones(phones: LastDriverPhones): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(phones));
  } catch (error) {
    console.warn("Could not remember last drivers", error);
  }
}
