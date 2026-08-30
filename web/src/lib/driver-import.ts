import type { OhhoStoredDriver } from "./ohho-format";
import { joinDriverName, splitDriverName } from "./driver-name";
import {
  applyIncomingDriver,
  collapseDuplicateDrivers,
  findMatchingDriverIndex,
  storedDriversLookEqual,
} from "./driver-merge";
import { parseSpreadsheetText } from "./fill-rows";
import { normalizePhoneNumber } from "./phone-utils";

export const DRIVER_SPREADSHEET_ACCEPT =
  ".csv,.tsv,.txt,.xlsx,.xls,.xlsm,text/csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

export const DRIVER_IMPORT_TEMPLATE_CSV_FILENAME = "drivers-import-template.csv";
export const DRIVER_IMPORT_TEMPLATE_XLSX_FILENAME = "drivers-import-template.xlsx";

export const DRIVER_IMPORT_TEMPLATE_HEADERS = [
  "Phone Number",
  "Driver Number",
  "First Name",
  "Last Name",
  "Truck Number",
  "Truck Plate",
  "Partner Number",
] as const;

export const DRIVER_IMPORT_TEMPLATE_SAMPLE_ROW = [
  "5555550100",
  "44",
  "Ann",
  "Driver",
  "101",
  "ABC1234",
  "",
] as const;

export type DriverImportField =
  | "phoneNumber"
  | "driverNumber"
  | "firstName"
  | "lastName"
  | "name"
  | "truckNumber"
  | "truckPlate"
  | "partnerNumber";

const HEADER_ALIASES: Record<string, DriverImportField> = {
  phonenumber: "phoneNumber",
  "phone number": "phoneNumber",
  phone: "phoneNumber",
  mobile: "phoneNumber",
  cell: "phoneNumber",
  cellphone: "phoneNumber",
  "cell phone": "phoneNumber",
  drivernumber: "driverNumber",
  "driver number": "driverNumber",
  "driver #": "driverNumber",
  "driver no": "driverNumber",
  unitnumber: "driverNumber",
  "unit number": "driverNumber",
  "unit #": "driverNumber",
  firstname: "firstName",
  "first name": "firstName",
  first: "firstName",
  lastname: "lastName",
  "last name": "lastName",
  last: "lastName",
  name: "name",
  "driver name": "name",
  "full name": "name",
  trucknumber: "truckNumber",
  "truck number": "truckNumber",
  "truck #": "truckNumber",
  truck: "truckNumber",
  truckplate: "truckPlate",
  "truck plate": "truckPlate",
  plate: "truckPlate",
  "license plate": "truckPlate",
  "plate #": "truckPlate",
  partnernumber: "partnerNumber",
  "partner number": "partnerNumber",
  "partner #": "partnerNumber",
  partner: "partnerNumber",
};

const POSITIONAL_FIELDS: DriverImportField[] = [
  "phoneNumber",
  "driverNumber",
  "firstName",
  "lastName",
  "truckNumber",
  "truckPlate",
  "partnerNumber",
];

export interface DriverImportRow {
  phoneNumber: string;
  driverNumber: string;
  firstName: string;
  lastName: string;
  name: string;
  truckNumber?: string | null;
  truckPlate?: string | null;
  partnerNumber?: string | null;
}

export interface DriverImportSkippedRow {
  row: number;
  reason: string;
}

export interface DriverImportParseResult {
  rows: DriverImportRow[];
  skipped: DriverImportSkippedRow[];
}

export interface DriverImportSummary {
  added: number;
  updated: number;
  unchanged: number;
  skipped: DriverImportSkippedRow[];
}

type HeaderMapping = Partial<Record<DriverImportField, number>>;

type ExcelModule = typeof import("xlsx");

function cellString(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return "";
    }
    if (Number.isInteger(value)) {
      return String(value);
    }
    return String(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  return "";
}

function canonicalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[_./-]+/g, " ")
    .replace(/#/g, " #")
    .replace(/\s+/g, " ")
    .trim();
}

function fieldForHeader(value: string): DriverImportField | null {
  const canonical = canonicalizeHeader(value);
  if (!canonical) {
    return null;
  }
  return HEADER_ALIASES[canonical] ?? HEADER_ALIASES[canonical.replace(/\s+/g, "")] ?? null;
}

function isEmptyRow(cells: string[]): boolean {
  return cells.every((cell) => cell.trim().length === 0);
}

function mapHeaders(headerRow: string[]): HeaderMapping | null {
  const mapping: HeaderMapping = {};
  let mapped = 0;
  headerRow.forEach((header, index) => {
    const field = fieldForHeader(header);
    if (!field || mapping[field] !== undefined) {
      return;
    }
    mapping[field] = index;
    mapped += 1;
  });
  if (mapped === 0) {
    return null;
  }
  return mapping;
}

function positionalMapping(columnCount: number): HeaderMapping {
  const mapping: HeaderMapping = {};
  POSITIONAL_FIELDS.forEach((field, index) => {
    if (index < columnCount) {
      mapping[field] = index;
    }
  });
  return mapping;
}

function mappedValue(cells: string[], mapping: HeaderMapping, field: DriverImportField): string {
  const index = mapping[field];
  if (index === undefined) {
    return "";
  }
  return (cells[index] ?? "").trim();
}

function mappedOptional(
  cells: string[],
  mapping: HeaderMapping,
  field: DriverImportField,
): string | null | undefined {
  if (mapping[field] === undefined) {
    return undefined;
  }
  const value = mappedValue(cells, mapping, field);
  return value.length > 0 ? value : null;
}


function optionalStored(value: string | null | undefined): string | undefined {
  if (value === undefined || value === null || value.trim() === "") {
    return undefined;
  }
  return value.trim();
}

function excelFromModule(mod: ExcelModule | { default: ExcelModule }): ExcelModule {
  if ("read" in mod && typeof mod.read === "function") {
    return mod;
  }
  if ("default" in mod) {
    return mod.default;
  }
  throw new Error("Could not read that Excel file");
}

function isExcelSpreadsheetName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".xlsx") || lower.endsWith(".xls") || lower.endsWith(".xlsm");
}

function isDriverFileName(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.endsWith(".ohho") || lower.endsWith(".ohho96");
}

async function gridFromExcel(buffer: ArrayBuffer): Promise<string[][]> {
  let excel: ExcelModule;
  try {
    excel = excelFromModule(await import("xlsx"));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load Excel support";
    throw new Error(message);
  }

  let workbook: ReturnType<ExcelModule["read"]>;
  try {
    workbook = excel.read(buffer, { type: "array", raw: false });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read that Excel file";
    throw new Error(message);
  }

  const preferred =
    workbook.SheetNames.find((sheetName) => sheetName.trim().toLowerCase() === "drivers") ??
    workbook.SheetNames[0];
  if (!preferred) {
    throw new Error("That Excel file has no sheets");
  }
  const sheet = workbook.Sheets[preferred];
  if (!sheet) {
    throw new Error("That Excel file has no sheets");
  }

  const rows = excel.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    raw: false,
    defval: "",
    blankrows: false,
  });

  return rows.map((row) => {
    if (!Array.isArray(row)) {
      return [];
    }
    return row.map((cell) => cellString(cell));
  });
}

export async function gridFromDriverSpreadsheet(file: File): Promise<string[][]> {
  if (isDriverFileName(file.name)) {
    throw new Error("Use Import .ohho for a Driver.ohho96 file. This import is for Excel or CSV.");
  }

  if (isExcelSpreadsheetName(file.name)) {
    try {
      const grid = await gridFromExcel(await file.arrayBuffer());
      if (grid.length === 0) {
        throw new Error("That spreadsheet is empty");
      }
      return grid;
    } catch (error) {
      if (error instanceof Error) {
        throw error;
      }
      throw new Error("Could not read that Excel file");
    }
  }

  let text: string;
  try {
    text = await file.text();
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read that file";
    throw new Error(message);
  }
  if (text.trim().length === 0) {
    throw new Error("That spreadsheet is empty");
  }
  return parseSpreadsheetText(text);
}

export function parseDriverImportGrid(grid: string[][]): DriverImportParseResult {
  const headerIndex = grid.findIndex((row) => !isEmptyRow(row));
  if (headerIndex < 0) {
    throw new Error("That spreadsheet is empty");
  }

  const headerRow = grid[headerIndex] ?? [];
  const mapping = mapHeaders(headerRow);
  const fields = mapping ?? positionalMapping(headerRow.length);
  const dataStart = mapping ? headerIndex + 1 : headerIndex;

  const rows: DriverImportRow[] = [];
  const skipped: DriverImportSkippedRow[] = [];
  const byPhone = new Map<string, number>();
  const byNumber = new Map<string, number>();

  for (let index = dataStart; index < grid.length; index += 1) {
    const cells = grid[index] ?? [];
    if (isEmptyRow(cells)) {
      continue;
    }

    const spreadsheetRow = index + 1;
    const parsed = rowFromCells(cells, fields);
    if ("reason" in parsed) {
      skipped.push({ row: spreadsheetRow, reason: parsed.reason });
      continue;
    }

    const numberKey = parsed.row.driverNumber.trim().toLowerCase();
    const existingIndex =
      byPhone.get(parsed.row.phoneNumber) ??
      (numberKey ? byNumber.get(numberKey) : undefined);
    if (existingIndex !== undefined) {
      const previous = rows[existingIndex];
      if (previous) {
        byPhone.delete(previous.phoneNumber);
        byNumber.delete(previous.driverNumber.trim().toLowerCase());
      }
      rows[existingIndex] = parsed.row;
      byPhone.set(parsed.row.phoneNumber, existingIndex);
      if (numberKey) {
        byNumber.set(numberKey, existingIndex);
      }
      continue;
    }
    byPhone.set(parsed.row.phoneNumber, rows.length);
    if (numberKey) {
      byNumber.set(numberKey, rows.length);
    }
    rows.push(parsed.row);
  }

  return { rows, skipped };
}

function rowFromCells(
  cells: string[],
  mapping: HeaderMapping,
): { row: DriverImportRow } | { reason: string } {
  const rawPhone = mappedValue(cells, mapping, "phoneNumber");
  if (!rawPhone) {
    return { reason: "missing phone number" };
  }

  let phoneNumber: string;
  try {
    phoneNumber = normalizePhoneNumber(rawPhone);
  } catch (error) {
    const message = error instanceof Error ? error.message : "invalid phone number";
    return { reason: message };
  }

  const driverNumber = mappedValue(cells, mapping, "driverNumber");
  if (!driverNumber) {
    return { reason: "missing driver number" };
  }

  let firstName = mappedValue(cells, mapping, "firstName");
  let lastName = mappedValue(cells, mapping, "lastName");
  const name = mappedValue(cells, mapping, "name");
  if (!firstName && !lastName && name) {
    const split = splitDriverName(name);
    firstName = split.firstName;
    lastName = split.lastName;
  }

  const displayName = joinDriverName(firstName, lastName, name);
  if (!displayName) {
    return { reason: "missing name" };
  }

  return {
    row: {
      phoneNumber,
      driverNumber,
      firstName,
      lastName,
      name: displayName,
      truckNumber: mappedOptional(cells, mapping, "truckNumber"),
      truckPlate: mappedOptional(cells, mapping, "truckPlate"),
      partnerNumber: mappedOptional(cells, mapping, "partnerNumber"),
    },
  };
}

export function mergeImportedDrivers(
  existing: OhhoStoredDriver[],
  rows: DriverImportRow[],
  createdBy: string,
  now: string,
  createId: () => string,
): { drivers: OhhoStoredDriver[]; added: number; updated: number; unchanged: number } {
  const drivers = collapseDuplicateDrivers(existing);
  let added = 0;
  let updated = 0;
  let unchanged = 0;

  for (const row of rows) {
    const incoming: OhhoStoredDriver = {
      phoneNumber: row.phoneNumber,
      userId: createId(),
      driverNumber: row.driverNumber,
      firstName: row.firstName,
      lastName: row.lastName,
      name: row.name || row.phoneNumber,
      truckNumber: optionalStored(row.truckNumber),
      truckPlate: optionalStored(row.truckPlate),
      partnerNumber: optionalStored(row.partnerNumber),
      createdAt: now,
      createdBy,
      assets: [],
    };
    const matchIndex = findMatchingDriverIndex(drivers, incoming);
    if (matchIndex >= 0) {
      const current = drivers[matchIndex];
      if (!current) {
        continue;
      }
      const next = applyIncomingDriver(current, incoming);
      if (storedDriversLookEqual(current, next)) {
        unchanged += 1;
        continue;
      }
      drivers[matchIndex] = next;
      updated += 1;
      continue;
    }

    drivers.push(incoming);
    added += 1;
  }

  return {
    drivers: collapseDuplicateDrivers(drivers),
    added,
    updated,
    unchanged,
  };
}

function driverImportTemplateGrid(): string[][] {
  const headers = [...DRIVER_IMPORT_TEMPLATE_HEADERS];
  const sample = [...DRIVER_IMPORT_TEMPLATE_SAMPLE_ROW];
  const blank = DRIVER_IMPORT_TEMPLATE_HEADERS.map(() => "");
  return [headers, sample, blank, blank];
}

function csvEscape(value: string): string {
  if (!/[",\n\r]/.test(value)) {
    return value;
  }
  return `"${value.replaceAll('"', '""')}"`;
}

function bytesFromExcelWrite(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) {
    return value;
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value);
  }
  if (Array.isArray(value) && value.every((item) => typeof item === "number")) {
    return Uint8Array.from(value);
  }
  throw new Error("Could not build the Excel template");
}

export function driverImportTemplateCsv(): string {
  return driverImportTemplateGrid()
    .map((row) => row.map((cell) => csvEscape(cell)).join(","))
    .join("\n");
}

function arrayBufferFromBytes(bytes: Uint8Array): ArrayBuffer {
  const copy = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  if (copy instanceof ArrayBuffer) {
    return copy;
  }
  const fallback = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(fallback).set(bytes);
  return fallback;
}

export async function driverImportTemplateXlsx(): Promise<ArrayBuffer> {
  let excel: ExcelModule;
  try {
    excel = excelFromModule(await import("xlsx"));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load Excel support";
    throw new Error(message);
  }

  try {
    const workbook = excel.utils.book_new();
    const sheet = excel.utils.aoa_to_sheet(driverImportTemplateGrid());
    excel.utils.book_append_sheet(workbook, sheet, "Drivers");
    return arrayBufferFromBytes(
      bytesFromExcelWrite(excel.write(workbook, { type: "array", bookType: "xlsx" })),
    );
  } catch (error) {
    if (error instanceof Error) {
      throw error;
    }
    throw new Error("Could not build the Excel template");
  }
}

export function formatDriverImportSummary(summary: DriverImportSummary): string {
  const parts: string[] = [];
  if (summary.added > 0) {
    parts.push(`added ${summary.added}`);
  }
  if (summary.updated > 0) {
    parts.push(`updated ${summary.updated}`);
  }
  if (summary.unchanged > 0) {
    parts.push(`already had ${summary.unchanged}`);
  }
  const imported =
    parts.length > 0 ? `Saved to Driver.ohho96 (${parts.join(", ")})` : "No drivers were imported";
  if (summary.skipped.length === 0) {
    return `${imported}.`;
  }
  const details = summary.skipped
    .slice(0, 5)
    .map((item) => `row ${item.row}: ${item.reason}`)
    .join("; ");
  const extra = summary.skipped.length > 5 ? ` (+${summary.skipped.length - 5} more)` : "";
  return `${imported}. Skipped ${summary.skipped.length}: ${details}${extra}.`;
}
