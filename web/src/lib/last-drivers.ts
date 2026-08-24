const STORAGE_KEY = "ohho96-last-driver-phones";

export interface LastDriverPhones {
  driver1: string;
  driver2: string;
}

function emptyPhones(): LastDriverPhones {
  return { driver1: "", driver2: "" };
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
      driver1: typeof record.driver1 === "string" ? record.driver1 : "",
      driver2: typeof record.driver2 === "string" ? record.driver2 : "",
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
