const STORAGE_KEY = "ohho96-last-driver-phones";

export interface LastDriverPhones {
  0: string;
  1: string;
  2: string;
}

function emptyPhones(): LastDriverPhones {
  return { 0: "", 1: "", 2: "" };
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
    return {
      0: asPhone(record["0"] ?? record.driver0),
      1: asPhone(record["1"] ?? record.driver1),
      2: asPhone(record["2"] ?? record.driver2),
    };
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
