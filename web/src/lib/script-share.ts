import type { ScriptSlot, ScriptSlotKind } from "@logistic-pdf/shared-types";

const SLOT_KINDS: ScriptSlotKind[] = [
  "signature",
  "initials",
  "name",
  "firstName",
  "lastName",
  "date",
  "reference",
  "location",
  "phone",
  "driverNumber",
  "truckNumber",
  "truckPlate",
  "partnerNumber",
  "text",
  "prefill",
];
import { dataUrlToBlob } from "./image-utils";
import { parseScriptPerson } from "./script-fields";
import { sanitizeFileName } from "./ohho-format";

export const SCRIPT_SHARE_KIND = "script-share";
export const SCRIPT_SHARE_EXTENSION = ".script.ohho96";
export const SCRIPT_SHARE_ACCEPT = ".script.ohho96,.ohho96,application/json";

export interface ScriptShareTemplate {
  name: string;
  fileName: string;
  contentType: string;
  dataUrl: string;
}

export interface ScriptSharePack {
  version: number;
  kind: typeof SCRIPT_SHARE_KIND;
  name: string;
  slots: ScriptSlot[];
  template: ScriptShareTemplate;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function isSlotKind(value: string): value is ScriptSlotKind {
  return (SLOT_KINDS as readonly string[]).includes(value);
}

function parseDriverIndex(value: unknown): ScriptSlot["driverIndex"] {
  if (value === undefined || value === null) {
    return undefined;
  }
  return parseScriptPerson(value);
}

function parseSlot(value: unknown): ScriptSlot | null {
  const record = asRecord(value);
  if (!record || typeof record.id !== "string" || record.id.length === 0) {
    return null;
  }
  if (typeof record.kind !== "string" || !isSlotKind(record.kind)) {
    return null;
  }
  if (typeof record.page !== "number") {
    return null;
  }
  if (
    typeof record.x !== "number" ||
    typeof record.y !== "number" ||
    typeof record.width !== "number" ||
    typeof record.height !== "number"
  ) {
    return null;
  }
  const slot: ScriptSlot = {
    id: record.id,
    kind: record.kind,
    page: record.page,
    x: record.x,
    y: record.y,
    width: record.width,
    height: record.height,
  };
  if (typeof record.label === "string") {
    slot.label = record.label;
  }
  if (typeof record.ref === "string") {
    slot.ref = record.ref;
  }
  if (typeof record.prefill === "string") {
    slot.prefill = record.prefill;
  }
  const driverIndex = parseDriverIndex(record.driverIndex);
  if (driverIndex !== undefined) {
    slot.driverIndex = driverIndex;
  }
  if (record.typeOnFill === true) {
    slot.typeOnFill = true;
  }
  return slot;
}

export function shareFileName(scriptName: string): string {
  return `${sanitizeFileName(scriptName) || "script"}${SCRIPT_SHARE_EXTENSION}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let index = 0; index < bytes.length; index += chunkSize) {
    const chunk = bytes.subarray(index, index + chunkSize);
    for (let offset = 0; offset < chunk.length; offset += 1) {
      binary += String.fromCharCode(chunk[offset] ?? 0);
    }
  }
  return btoa(binary);
}

export async function fileToDataUrl(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const contentType = file.type || "application/octet-stream";
  return `data:${contentType};base64,${bytesToBase64(bytes)}`;
}

export function serializeScriptShare(pack: ScriptSharePack): string {
  return JSON.stringify(
    {
      version: 1,
      kind: SCRIPT_SHARE_KIND,
      name: pack.name,
      slots: pack.slots,
      template: pack.template,
    },
    null,
    2,
  );
}

export function parseScriptShare(raw: string): ScriptSharePack {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("This file is not a shared script");
  }
  const record = asRecord(parsed);
  if (!record) {
    throw new Error("This file is not a shared script");
  }
  if (record.kind === "script") {
    throw new Error(
      "This is a local script file. Use Share on Scripts so the file includes the template.",
    );
  }
  if (record.kind !== SCRIPT_SHARE_KIND) {
    throw new Error("This file is not a shared script");
  }
  if (typeof record.name !== "string" || record.name.trim().length === 0) {
    throw new Error("Shared script is missing a name");
  }
  const slots = Array.isArray(record.slots)
    ? record.slots.flatMap((item) => {
        const slot = parseSlot(item);
        return slot ? [slot] : [];
      })
    : [];
  if (slots.length === 0) {
    throw new Error("Shared script has no fields");
  }
  const template = asRecord(record.template);
  if (
    !template ||
    typeof template.name !== "string" ||
    typeof template.fileName !== "string" ||
    typeof template.contentType !== "string" ||
    typeof template.dataUrl !== "string" ||
    !template.dataUrl.startsWith("data:")
  ) {
    throw new Error("Shared script is missing the template file");
  }
  return {
    version: typeof record.version === "number" ? record.version : 1,
    kind: SCRIPT_SHARE_KIND,
    name: record.name.trim(),
    slots,
    template: {
      name: template.name.trim() || record.name.trim(),
      fileName: template.fileName,
      contentType: template.contentType,
      dataUrl: template.dataUrl,
    },
  };
}

export function templateFileFromShare(pack: ScriptSharePack): File {
  const blob = dataUrlToBlob(pack.template.dataUrl);
  return new File([blob], pack.template.fileName, {
    type: pack.template.contentType || blob.type,
  });
}

export async function buildScriptShare(options: {
  name: string;
  slots: ScriptSlot[];
  templateName: string;
  templateFile: File;
}): Promise<ScriptSharePack> {
  if (!options.name.trim()) {
    throw new Error("Script name is required");
  }
  if (options.slots.length === 0) {
    throw new Error("Mark at least one field before sharing");
  }
  return {
    version: 1,
    kind: SCRIPT_SHARE_KIND,
    name: options.name.trim(),
    slots: options.slots,
    template: {
      name: options.templateName.trim() || options.name.trim(),
      fileName: options.templateFile.name,
      contentType: options.templateFile.type || "application/octet-stream",
      dataUrl: await fileToDataUrl(options.templateFile),
    },
  };
}

export function scriptShareBlob(pack: ScriptSharePack): Blob {
  return new Blob([serializeScriptShare(pack)], { type: "application/json" });
}
