import type { DriverRecord, ScriptSlot, ScriptSlotKind, SigningScript } from "@logistic-pdf/shared-types";
import type { OhhoFillSheet, OhhoFillSheetRow } from "./ohho-format";
import {
  defaultGroupFonts,
  defaultGroupValues,
  defaultSlotValue,
  expandGroupFonts,
  expandGroupValues,
  formatScriptDate,
  groupDisplayName,
  groupSlotsForFill,
  groupSlotsForInput,
  groupTypesOnFill,
  placementLabel,
  scriptFieldLabel,
  DRIVER_INDEXES,
  type DriverIndex,
  type ScriptDriverPrefill,
  type ScriptSlotPerson,
} from "./script-fields";
import type { ScriptFontId } from "./script-fonts";

export interface FillColumn {
  key: string;
  title: string;
  kind: ScriptSlotKind;
  driverIndex: ScriptSlotPerson;
  /** Typed on Fill even though it belongs to a driver: no Drivers-list lookup. */
  typeOnFill?: boolean;
}

export interface BuiltFillDocument {
  slots: ScriptSlot[];
  values: Record<string, string>;
  fonts: Record<string, ScriptFontId>;
}

const DRIVER_LOOKUP_KINDS: ScriptSlotKind[] = [
  "name",
  "firstName",
  "lastName",
  "phone",
  "driverNumber",
  "truckNumber",
  "truckPlate",
  "partnerNumber",
  "signature",
  "initials",
];

export function columnsForScript(script: SigningScript): FillColumn[] {
  const groups = groupSlotsForFill(script.slots ?? []);
  const columns = groups.map((group) => ({
    key: group.key,
    title: groupDisplayName(group, groups),
    kind: group.kind,
    driverIndex: group.driverIndex,
    typeOnFill: groupTypesOnFill(group),
  }));
  return withDriverNumberColumns(columns);
}

/** Driver columns that take part in the Drivers-list lookup. */
function columnBelongsToDriver(column: FillColumn, driverIndex: DriverIndex): boolean {
  return column.driverIndex === driverIndex && column.typeOnFill !== true;
}

function withDriverNumberColumns(columns: FillColumn[]): FillColumn[] {
  const next = [...columns];
  for (const driverIndex of DRIVER_INDEXES) {
    const hasLookup = next.some(
      (column) => column.kind === "driverNumber" && column.driverIndex === driverIndex,
    );
    const hasDriverFields = next.some(
      (column) =>
        DRIVER_LOOKUP_KINDS.includes(column.kind) && columnBelongsToDriver(column, driverIndex),
    );
    if (hasLookup || !hasDriverFields) {
      continue;
    }
    const insertAt = next.findIndex((column) => column.driverIndex === driverIndex);
    const column: FillColumn = {
      key: `driverNumber::${driverIndex}::`,
      title: placementLabel("driverNumber", driverIndex),
      kind: "driverNumber",
      driverIndex,
    };
    next.splice(insertAt < 0 ? next.length : insertAt, 0, column);
  }
  return next;
}

export function createFillSheetRow(columns: FillColumn[]): OhhoFillSheetRow {
  const values: Record<string, string> = {};
  for (const column of columns) {
    values[column.key] = column.kind === "date" ? formatScriptDate() : "";
  }
  return {
    id: crypto.randomUUID(),
    values,
  };
}

export function removeFillSheetRow(
  rows: OhhoFillSheetRow[],
  rowId: string,
  columns: FillColumn[],
): OhhoFillSheetRow[] {
  const next = rows.filter((row) => row.id !== rowId);
  if (next.length > 0) {
    return next;
  }
  return [createFillSheetRow(columns)];
}

export function sheetForScript(
  sheets: OhhoFillSheet[],
  scriptId: string,
  columns: FillColumn[],
): OhhoFillSheetRow[] {
  const existing = sheets.find((sheet) => sheet.scriptId === scriptId);
  if (existing && existing.rows.length > 0) {
    return existing.rows.map((row) => ({
      id: row.id,
      values: { ...row.values },
    }));
  }
  return [createFillSheetRow(columns)];
}

export function upsertFillSheet(
  sheets: OhhoFillSheet[],
  scriptId: string,
  rows: OhhoFillSheetRow[],
): OhhoFillSheet[] {
  const next: OhhoFillSheet = {
    scriptId,
    rows: rows.map((row) => ({ id: row.id, values: { ...row.values } })),
  };
  const index = sheets.findIndex((sheet) => sheet.scriptId === scriptId);
  if (index < 0) {
    return [...sheets, next];
  }
  return sheets.map((sheet, sheetIndex) => (sheetIndex === index ? next : sheet));
}

function phoneDigits(value: string): string {
  return value.replace(/\D/g, "").slice(-10);
}

export function phonesLookEqual(left: string, right: string): boolean {
  const a = phoneDigits(left);
  const b = phoneDigits(right);
  return a.length === 10 && a === b;
}

export function toScriptPrefill(driver: DriverRecord): ScriptDriverPrefill {
  return {
    name: driver.name,
    firstName: driver.firstName,
    lastName: driver.lastName,
    phoneNumber: driver.phoneNumber,
    driverNumber: driver.driverNumber,
    truckNumber: driver.truckNumber,
    truckPlate: driver.truckPlate,
    partnerNumber: driver.partnerNumber,
    initials: driver.initials,
  };
}

export function driverMatchingPhone(
  drivers: DriverRecord[],
  phoneNumber: string,
): DriverRecord | undefined {
  if (!phoneNumber.trim()) {
    return undefined;
  }
  return drivers.find((driver) => phonesLookEqual(driver.phoneNumber, phoneNumber));
}

export function driverNumbersLookEqual(left: string, right: string): boolean {
  const a = left.trim().toLowerCase();
  const b = right.trim().toLowerCase();
  if (!a || !b) {
    return false;
  }
  if (a === b) {
    return true;
  }
  const digitsA = a.replace(/\D/g, "");
  const digitsB = b.replace(/\D/g, "");
  return digitsA.length > 0 && digitsA === digitsB;
}

export function driverMatchingNumber(
  drivers: DriverRecord[],
  driverNumber: string,
): DriverRecord | undefined {
  if (!driverNumber.trim()) {
    return undefined;
  }
  return drivers.find((driver) => driverNumbersLookEqual(driver.driverNumber ?? "", driverNumber));
}

function columnForDriver(
  columns: FillColumn[],
  kind: ScriptSlotKind,
  driverIndex: DriverIndex,
): FillColumn | undefined {
  return columns.find((column) => column.kind === kind && columnBelongsToDriver(column, driverIndex));
}

const DRIVER_AUTOFILL_KINDS: ScriptSlotKind[] = [
  "name",
  "firstName",
  "lastName",
  "phone",
  "truckNumber",
  "truckPlate",
  "partnerNumber",
  "signature",
  "initials",
];

export function applyDriverPrefill(
  columns: FillColumn[],
  values: Record<string, string>,
  drivers: DriverRecord[],
): Record<string, string> {
  const next = { ...values };
  for (const driverIndex of DRIVER_INDEXES) {
    const numberColumn = columnForDriver(columns, "driverNumber", driverIndex);
    const phoneColumn = columnForDriver(columns, "phone", driverIndex);
    const byNumber = numberColumn
      ? driverMatchingNumber(drivers, next[numberColumn.key] ?? "")
      : undefined;
    const byPhone = !byNumber && phoneColumn
      ? driverMatchingPhone(drivers, next[phoneColumn.key] ?? "")
      : undefined;
    const driver = byNumber ?? byPhone;
    if (!driver) {
      continue;
    }
    const prefill = toScriptPrefill(driver);
    for (const column of columns) {
      if (!columnBelongsToDriver(column, driverIndex)) {
        continue;
      }
      if (column.kind === "driverNumber") {
        continue;
      }
      const filled = defaultSlotValue(column.kind, prefill);
      if (!filled) {
        continue;
      }
      const current = (next[column.key] ?? "").trim();
      if (byNumber && DRIVER_AUTOFILL_KINDS.includes(column.kind)) {
        next[column.key] = filled;
        continue;
      }
      if (current) {
        continue;
      }
      next[column.key] = filled;
    }
  }
  return next;
}

export function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export function parseSpreadsheetText(text: string): string[][] {
  const raw = text.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = raw.split("\n");
  while (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }
  if (lines.length === 0) {
    return [];
  }
  const hasTab = lines.some((line) => line.includes("\t"));
  if (hasTab) {
    return lines.map((line) => line.split("\t").map((cell) => unquoteCell(cell)));
  }
  const delimiter = chooseCsvDelimiter(lines[0] ?? "");
  return lines.map((line) => splitCsvLine(line, delimiter));
}

function unquoteCell(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/""/g, '"');
  }
  return trimmed;
}

function chooseCsvDelimiter(firstLine: string): "," | ";" {
  let commas = 0;
  let semis = 0;
  let inQuotes = false;
  for (let index = 0; index < firstLine.length; index += 1) {
    const char = firstLine[index];
    if (char === '"') {
      if (inQuotes && firstLine[index + 1] === '"') {
        index += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes) {
      continue;
    }
    if (char === ",") {
      commas += 1;
    } else if (char === ";") {
      semis += 1;
    }
  }
  if (semis > commas) {
    return ";";
  }
  return ",";
}

function splitCsvLine(line: string, delimiter: "," | ";"): string[] {
  const cells: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (inQuotes) {
      if (char === '"' && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        current += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === delimiter) {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

function headerMatchesColumn(cell: string, column: FillColumn): boolean {
  const label = normalizeHeader(cell);
  if (!label) {
    return false;
  }
  if (label === normalizeHeader(column.title)) {
    return true;
  }
  if (column.driverIndex === "office") {
    return label === normalizeHeader(scriptFieldLabel(column.kind));
  }
  return false;
}

export function headerIndexMap(header: string[], columns: FillColumn[]): number[] | null {
  const map: number[] = [];
  let hits = 0;
  let labeled = 0;
  for (const cell of header) {
    const label = normalizeHeader(cell);
    if (!label) {
      map.push(-1);
      continue;
    }
    labeled += 1;
    const index = columns.findIndex((column) => headerMatchesColumn(cell, column));
    map.push(index);
    if (index >= 0) {
      hits += 1;
    }
  }
  if (hits === 0) {
    return null;
  }
  if (hits === labeled || hits >= Math.min(2, columns.length)) {
    return map;
  }
  return null;
}

export function applySpreadsheetPaste(options: {
  columns: FillColumn[];
  rows: OhhoFillSheetRow[];
  text: string;
  startRow: number;
  startCol: number;
  drivers: DriverRecord[];
}): OhhoFillSheetRow[] {
  const grid = parseSpreadsheetText(options.text);
  if (grid.length === 0 || options.columns.length === 0) {
    return options.rows.map((row) => ({ id: row.id, values: { ...row.values } }));
  }
  const headerMap = headerIndexMap(grid[0] ?? [], options.columns);
  const data = headerMap ? grid.slice(1) : grid;
  const startRow = Math.max(0, options.startRow);
  const startCol = headerMap ? 0 : Math.max(0, options.startCol);
  const next = options.rows.map((row) => ({ id: row.id, values: { ...row.values } }));

  data.forEach((line, lineIndex) => {
    const rowIndex = startRow + lineIndex;
    while (next.length <= rowIndex) {
      next.push(createFillSheetRow(options.columns));
    }
    const row = next[rowIndex];
    if (!row) {
      return;
    }
    if (headerMap) {
      line.forEach((cell, cellIndex) => {
        const columnIndex = headerMap[cellIndex] ?? -1;
        const column = options.columns[columnIndex];
        if (!column) {
          return;
        }
        row.values[column.key] = cell;
      });
    } else {
      line.forEach((cell, cellIndex) => {
        const column = options.columns[startCol + cellIndex];
        if (!column) {
          return;
        }
        row.values[column.key] = cell;
      });
    }
    row.values = applyDriverPrefill(options.columns, row.values, options.drivers);
  });

  return next;
}

export function buildFillDocumentFromValues(options: {
  script: SigningScript;
  values: Record<string, string>;
}): BuiltFillDocument {
  const slots = options.script.slots ?? [];
  const groups = groupSlotsForInput(slots);
  const values = defaultGroupValues(groups);
  for (const group of groups) {
    const typed = options.values[group.key]?.trim();
    if (typed) {
      values[group.key] = typed;
    }
  }
  return {
    slots,
    values: expandGroupValues(groups, values),
    fonts: expandGroupFonts(groups, defaultGroupFonts(groups)),
  };
}

export function fillSheetRowError(
  script: SigningScript | undefined,
  columns: FillColumn[],
  values: Record<string, string>,
): string | null {
  if (!script) {
    return "Choose a script";
  }
  if (columns.length === 0) {
    if ((script.slots ?? []).length === 0) {
      return "Script has no fields";
    }
    return null;
  }
  const hasValue = columns.some((column) => (values[column.key] ?? "").trim().length > 0);
  if (!hasValue) {
    return "Enter or paste values";
  }
  return null;
}

export function isSpreadsheetClipboard(text: string): boolean {
  return text.includes("\t") || text.includes("\n");
}
