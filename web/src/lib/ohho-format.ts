import type { DriverAsset, DriverProfile, DriverRecord } from "@logistic-pdf/shared-types";

export const OHHO_FILE_VERSION = 1;
export const OHHO_APP_FOLDER_NAME = "ohho96";
export const OHHO_DRIVERS_FILENAME = "Driver.ohho96";
export const OHHO_DRIVERS_LEGACY_FILENAME = "drivers.ohho";
export const OHHO_DRIVERS_CSV_FILENAME = "drivers.csv";
export const OHHO_DOC_FOLDER_NAME = "doc";
export const OHHO_SCRIPTS_FOLDER_NAME = "scripts";
export const OHHO_OUT_FOLDER_NAME = "out";
export const OHHO_DOC_CATALOG_FILENAME = "doc.ohho96";

export interface OhhoStoredSignatureAsset {
  id: string;
  kind: "signature";
  label: string;
  imageDataUrl: string;
  createdAt: string;
  createdBy: string;
}

export interface OhhoStoredInitialsAsset {
  id: string;
  kind: "initials";
  label: string;
  value: string;
  createdAt: string;
  createdBy: string;
}

export type OhhoStoredAsset = OhhoStoredSignatureAsset | OhhoStoredInitialsAsset;

export interface OhhoStoredDriver {
  phoneNumber: string;
  userId: string;
  driverNumber?: string;
  firstName?: string;
  lastName?: string;
  name: string;
  truckNumber?: string;
  truckPlate?: string;
  partnerNumber?: string;
  createdAt: string;
  createdBy: string;
  assets: OhhoStoredAsset[];
}

export interface OhhoFillSheetRow {
  id: string;
  values: Record<string, string>;
}

export interface OhhoFillSheet {
  scriptId: string;
  rows: OhhoFillSheetRow[];
}

export interface OhhoDriverFile {
  version: number;
  updatedAt: string;
  drivers: OhhoStoredDriver[];
  fillScriptId: string;
  fills: OhhoFillSheet[];
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function parseStringRecord(value: unknown): Record<string, string> {
  const record = asRecord(value);
  if (!record) {
    return {};
  }
  const values: Record<string, string> = {};
  for (const [key, item] of Object.entries(record)) {
    if (typeof item === "string") {
      values[key] = item;
    }
  }
  return values;
}

function parseFillSheetRow(value: unknown): OhhoFillSheetRow | null {
  const record = asRecord(value);
  if (!record || typeof record.id !== "string" || record.id.length === 0) {
    return null;
  }
  return {
    id: record.id,
    values: parseStringRecord(record.values),
  };
}

function parseFillSheet(value: unknown): OhhoFillSheet | null {
  const record = asRecord(value);
  if (!record || typeof record.scriptId !== "string" || record.scriptId.length === 0) {
    return null;
  }
  const rows = Array.isArray(record.rows)
    ? record.rows.flatMap((item) => {
        const row = parseFillSheetRow(item);
        return row ? [row] : [];
      })
    : [];
  return {
    scriptId: record.scriptId,
    rows,
  };
}

export function parseFillSheets(value: unknown): OhhoFillSheet[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((item) => {
    const sheet = parseFillSheet(item);
    return sheet ? [sheet] : [];
  });
}

export function createEmptyOhhoFile(): OhhoDriverFile {
  return {
    version: OHHO_FILE_VERSION,
    updatedAt: new Date().toISOString(),
    drivers: [],
    fillScriptId: "",
    fills: [],
  };
}

export function parseOhhoFile(raw: string): OhhoDriverFile {
  const parsed: unknown = JSON.parse(raw);
  const record = asRecord(parsed);
  if (!record || !Array.isArray(record.drivers)) {
    throw new Error("Invalid .ohho file format");
  }
  return {
    version: typeof record.version === "number" ? record.version : OHHO_FILE_VERSION,
    updatedAt: typeof record.updatedAt === "string" ? record.updatedAt : new Date().toISOString(),
    drivers: record.drivers as OhhoStoredDriver[],
    fillScriptId: typeof record.fillScriptId === "string" ? record.fillScriptId : "",
    fills: parseFillSheets(record.fills),
  };
}

export function serializeOhhoFile(file: OhhoDriverFile): string {
  return JSON.stringify(
    {
      ...file,
      version: OHHO_FILE_VERSION,
      updatedAt: new Date().toISOString(),
    },
    null,
    2,
  );
}

function buildDriverName(driver: OhhoStoredDriver): string {
  const fromParts = `${driver.firstName ?? ""} ${driver.lastName ?? ""}`.trim();
  return fromParts || driver.name;
}

export function storedDriverToRecord(driver: OhhoStoredDriver): DriverRecord {
  const assets: DriverAsset[] = driver.assets.map((asset) => {
    if (asset.kind === "initials") {
      return {
        id: asset.id,
        kind: "initials",
        label: asset.label,
        value: asset.value,
        createdAt: asset.createdAt,
        createdBy: asset.createdBy,
      };
    }
    return {
      id: asset.id,
      kind: "signature",
      label: asset.label,
      createdAt: asset.createdAt,
      createdBy: asset.createdBy,
    };
  });

  const initialsAsset = assets.find((asset) => asset.kind === "initials");

  return {
    phoneNumber: driver.phoneNumber,
    userId: driver.userId,
    driverNumber: driver.driverNumber,
    firstName: driver.firstName,
    lastName: driver.lastName,
    name: buildDriverName(driver),
    truckNumber: driver.truckNumber,
    truckPlate: driver.truckPlate,
    partnerNumber: driver.partnerNumber,
    initials: initialsAsset?.value,
    assets,
    createdAt: driver.createdAt,
    createdBy: driver.createdBy,
  };
}

export function driversToCsv(drivers: OhhoStoredDriver[]): string {
  const header = [
    "phoneNumber",
    "driverNumber",
    "firstName",
    "lastName",
    "name",
    "truckNumber",
    "truckPlate",
    "partnerNumber",
    "initialsCount",
    "signatureCount",
  ];
  const rows = drivers.map((driver) => {
    const initialsCount = driver.assets.filter((asset) => asset.kind === "initials").length;
    const signatureCount = driver.assets.filter((asset) => asset.kind === "signature").length;
    return [
      driver.phoneNumber,
      driver.driverNumber ?? "",
      driver.firstName ?? "",
      driver.lastName ?? "",
      buildDriverName(driver),
      driver.truckNumber ?? "",
      driver.truckPlate ?? "",
      driver.partnerNumber ?? "",
      String(initialsCount),
      String(signatureCount),
    ]
      .map((value) => `"${String(value).replaceAll('"', '""')}"`)
      .join(",");
  });
  return [header.join(","), ...rows].join("\n");
}

export type SignatureUrlResolver = (assetId: string, imageDataUrl: string) => string | undefined;

export function storedDriverToProfile(
  driver: OhhoStoredDriver,
  resolveSignatureUrl: SignatureUrlResolver,
): DriverProfile {
  const record = storedDriverToRecord(driver);
  const assets: DriverAsset[] = record.assets?.map((asset) => {
    if (asset.kind !== "signature") {
      return asset;
    }
    const stored = driver.assets.find(
      (candidate): candidate is OhhoStoredSignatureAsset =>
        candidate.id === asset.id && candidate.kind === "signature",
    );
    const signatureUrl = stored
      ? resolveSignatureUrl(stored.id, stored.imageDataUrl)
      : undefined;
    return { ...asset, signatureUrl };
  }) ?? [];

  const primarySignature = assets.find((asset) => asset.kind === "signature");
  return {
    ...record,
    assets,
    signatureUrl: primarySignature?.signatureUrl,
  };
}

export async function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read blob"));
    reader.readAsDataURL(blob);
  });
}

export const OHHO_ALLOWED_DOC_EXTENSIONS = ["pdf", "jpg", "jpeg"] as const;

export type OhhoDocExtension = (typeof OHHO_ALLOWED_DOC_EXTENSIONS)[number];

export interface OhhoStoredDocument {
  id: string;
  name: string;
  description?: string;
  fileName: string;
  contentType: string;
  createdAt: string;
  createdBy: string;
  sourceDocumentId?: string;
  scriptId?: string;
}

export interface OhhoDocCatalog {
  version: number;
  updatedAt: string;
  items: OhhoStoredDocument[];
}

export interface OhhoStoredScript {
  version: number;
  kind: "script";
  scriptId: string;
  name: string;
  documentId: string;
  slots: import("@logistic-pdf/shared-types").ScriptSlot[];
  createdAt: string;
  createdBy: string;
}

export function createEmptyDocCatalog(): OhhoDocCatalog {
  return {
    version: OHHO_FILE_VERSION,
    updatedAt: new Date().toISOString(),
    items: [],
  };
}

export function parseDocCatalog(raw: string): OhhoDocCatalog {
  const parsed = JSON.parse(raw) as OhhoDocCatalog;
  if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.items)) {
    throw new Error("Invalid doc catalog format");
  }
  return {
    version: parsed.version ?? OHHO_FILE_VERSION,
    updatedAt: parsed.updatedAt ?? new Date().toISOString(),
    items: parsed.items.map((item) => ({
      ...item,
      sourceDocumentId: item.sourceDocumentId,
      scriptId: item.scriptId,
    })),
  };
}

export function serializeDocCatalog(catalog: OhhoDocCatalog): string {
  return JSON.stringify(
    {
      ...catalog,
      version: OHHO_FILE_VERSION,
      updatedAt: new Date().toISOString(),
    },
    null,
    2,
  );
}

export function parseStoredScript(raw: string): OhhoStoredScript {
  const parsed = JSON.parse(raw) as OhhoStoredScript;
  if (!parsed || typeof parsed !== "object" || parsed.kind !== "script" || !parsed.scriptId) {
    throw new Error("Invalid script file format");
  }
  return {
    version: parsed.version ?? OHHO_FILE_VERSION,
    kind: "script",
    scriptId: parsed.scriptId,
    name: parsed.name,
    documentId: parsed.documentId,
    slots: Array.isArray(parsed.slots) ? parsed.slots : [],
    createdAt: parsed.createdAt ?? new Date().toISOString(),
    createdBy: parsed.createdBy ?? "",
  };
}

export function serializeStoredScript(script: OhhoStoredScript): string {
  return JSON.stringify(
    {
      ...script,
      version: OHHO_FILE_VERSION,
      kind: "script",
    },
    null,
    2,
  );
}

export function extensionOfFileName(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  if (dot === -1) {
    return "";
  }
  return fileName.slice(dot + 1).toLowerCase();
}

export function isAllowedDocumentFile(fileName: string, contentType?: string): boolean {
  const extension = extensionOfFileName(fileName);
  if (OHHO_ALLOWED_DOC_EXTENSIONS.includes(extension as OhhoDocExtension)) {
    return true;
  }
  const type = contentType?.toLowerCase() ?? "";
  return type === "application/pdf" || type === "image/jpeg" || type === "image/jpg";
}

export function contentTypeForFileName(fileName: string): string {
  const extension = extensionOfFileName(fileName);
  if (extension === "pdf") {
    return "application/pdf";
  }
  if (extension === "jpg" || extension === "jpeg") {
    return "image/jpeg";
  }
  return "application/octet-stream";
}

export function sanitizeFileName(fileName: string): string {
  const trimmed = fileName.trim() || "file";
  const sanitized = trimmed.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  return sanitized || "file";
}
