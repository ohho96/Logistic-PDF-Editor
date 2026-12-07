import { describe, expect, it } from "vitest";
import type { DriverRecord, ScriptSlot, SigningScript } from "@logistic-pdf/shared-types";
import { parseOhhoFile } from "./ohho-format";
import {
  applyDriverPrefill,
  applySpreadsheetPaste,
  buildFillDocumentFromValues,
  columnsForScript,
  createFillSheetRow,
  fillSheetRowError,
  parseSpreadsheetText,
  removeFillSheetRow,
} from "./fill-rows";

function slot(
  kind: ScriptSlot["kind"],
  id: string,
  driverIndex?: ScriptSlot["driverIndex"],
): ScriptSlot {
  return { id, kind, page: 1, x: 0, y: 0, width: 80, height: 24, driverIndex };
}

function driver(name: string, phoneNumber: string, truckPlate: string): DriverRecord {
  const spaceIndex = name.indexOf(" ");
  return {
    phoneNumber,
    userId: phoneNumber,
    name,
    firstName: spaceIndex === -1 ? name : name.slice(0, spaceIndex),
    lastName: spaceIndex === -1 ? "" : name.slice(spaceIndex + 1),
    truckPlate,
    truckNumber: "101",
    driverNumber: "44",
    createdAt: "2026-01-01T00:00:00.000Z",
    createdBy: "test",
  };
}

describe("fill sheet", () => {
  const script: SigningScript = {
    scriptId: "script-1",
    name: "BOL",
    initialDocumentId: "doc-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    createdBy: "test",
    slots: [
      slot("name", "n0", 1),
      slot("phone", "p0", 1),
      slot("truckPlate", "plate0", 1),
      slot("date", "d"),
      slot("reference", "r"),
    ],
  };

  const columns = columnsForScript(script);
  const nameKey = columns.find((column) => column.kind === "name")?.key ?? "";
  const phoneKey = columns.find((column) => column.kind === "phone")?.key ?? "";
  const plateKey = columns.find((column) => column.kind === "truckPlate")?.key ?? "";
  const dateKey = columns.find((column) => column.kind === "date")?.key ?? "";
  const referenceKey = columns.find((column) => column.kind === "reference")?.key ?? "";

  it("deletes a fill row and keeps one blank row when the last is removed", () => {
    const first = createFillSheetRow(columns);
    const second = createFillSheetRow(columns);
    expect(removeFillSheetRow([first, second], first.id, columns)).toEqual([second]);
    const lastRemoved = removeFillSheetRow([second], second.id, columns);
    expect(lastRemoved).toHaveLength(1);
    expect(lastRemoved[0]?.id).not.toBe(second.id);
  });

  it("adds location and other as fill columns", () => {
    const extraScript: SigningScript = {
      ...script,
      slots: [slot("location", "l"), slot("text", "t")],
    };
    const cols = columnsForScript(extraScript);
    expect(cols.map((column) => column.title)).toEqual(["Office Location", "Office Other"]);
    const built = buildFillDocumentFromValues({
      script: extraScript,
      values: {
        [cols[0]?.key ?? ""]: "Long Beach",
        [cols[1]?.key ?? ""]: "Gate 3",
      },
    });
    expect(built.values.l).toBe("Long Beach");
    expect(built.values.t).toBe("Gate 3");
  });

  it("labels driver 0 columns separately from office columns", () => {
    const zeroScript: SigningScript = {
      ...script,
      slots: [slot("name", "n0", 0), slot("date", "d")],
    };
    expect(columnsForScript(zeroScript).map((column) => column.title)).toEqual([
      "Driver 0 Driver #",
      "Driver 0 Name",
      "Office Date",
    ]);
  });

  it("creates one column per script input", () => {
    expect(columns.map((column) => column.title)).toEqual([
      "Driver 1 Driver #",
      "Driver 1 Name",
      "Driver 1 Phone",
      "Driver 1 Plate",
      "Office Date",
      "Office Reference",
    ]);
  });

  it("parses Excel tab-separated paste", () => {
    expect(parseSpreadsheetText("Ann\t+15555550100\nBob\t+15555550101\n")).toEqual([
      ["Ann", "+15555550100"],
      ["Bob", "+15555550101"],
    ]);
  });

  it("pastes Google Sheet rows onto matching headers", () => {
    const rows = [createFillSheetRow(columns)];
    const next = applySpreadsheetPaste({
      columns,
      rows,
      text: [
        "Driver 1 Name\tDriver 1 Phone\tReference",
        "Ann Driver\t(555) 555-0100\tLOAD-9",
      ].join("\n"),
      startRow: 0,
      startCol: 0,
      drivers: [driver("Ann Driver", "+15555550100", "ABC1234")],
    });
    expect(next[0]?.values[nameKey]).toBe("Ann Driver");
    expect(next[0]?.values[phoneKey]).toBe("(555) 555-0100");
    expect(next[0]?.values[referenceKey]).toBe("LOAD-9");
    expect(next[0]?.values[plateKey]).toBe("ABC1234");
  });

  it("pastes positional cells from the selected origin", () => {
    const rows = [createFillSheetRow(columns), createFillSheetRow(columns)];
    const next = applySpreadsheetPaste({
      columns,
      rows,
      text: "LOAD-22",
      startRow: 1,
      startCol: columns.findIndex((column) => column.key === referenceKey),
      drivers: [],
    });
    expect(next[1]?.values[referenceKey]).toBe("LOAD-22");
  });

  it("fills first and last name columns from Drivers", () => {
    const splitScript: SigningScript = {
      ...script,
      slots: [slot("firstName", "f0", 1), slot("lastName", "l0", 1)],
    };
    const cols = columnsForScript(splitScript);
    const numberKey = cols.find((column) => column.kind === "driverNumber")?.key ?? "";
    const firstKey = cols.find((column) => column.kind === "firstName")?.key ?? "";
    const lastKey = cols.find((column) => column.kind === "lastName")?.key ?? "";
    const values = applyDriverPrefill(cols, { [numberKey]: "44" }, [
      driver("Ann Driver", "+15555550100", "ABC1234"),
    ]);
    expect(cols.map((column) => column.title)).toEqual([
      "Driver 1 Driver #",
      "Driver 1 First name",
      "Driver 1 Last name",
    ]);
    expect(values[firstKey]).toBe("Ann");
    expect(values[lastKey]).toBe("Driver");
  });

  it("fills blank driver columns from Drivers when a driver number matches", () => {
    const numberKey = columns.find((column) => column.kind === "driverNumber")?.key ?? "";
    const values = applyDriverPrefill(
      columns,
      { [numberKey]: "44" },
      [driver("Ann Driver", "+15555550100", "ABC1234")],
    );
    expect(values[nameKey]).toBe("Ann Driver");
    expect(values[phoneKey]).toBe("+15555550100");
    expect(values[plateKey]).toBe("ABC1234");
  });

  it("overwrites name, phone, and plate from Drivers when a driver number is entered", () => {
    const numberKey = columns.find((column) => column.kind === "driverNumber")?.key ?? "";
    const values = applyDriverPrefill(
      columns,
      {
        [numberKey]: "44",
        [nameKey]: "Old Name",
        [phoneKey]: "000",
        [plateKey]: "OLD",
      },
      [driver("Ann Driver", "+15555550100", "ABC1234")],
    );
    expect(values[nameKey]).toBe("Ann Driver");
    expect(values[phoneKey]).toBe("+15555550100");
    expect(values[plateKey]).toBe("ABC1234");
  });

  it("pastes driver numbers and fills the rest from Drivers", () => {
    const numberKey = columns.find((column) => column.kind === "driverNumber")?.key ?? "";
    const rows = [createFillSheetRow(columns)];
    const next = applySpreadsheetPaste({
      columns,
      rows,
      text: ["Driver 1 Driver #\tReference", "44\tLOAD-9"].join("\n"),
      startRow: 0,
      startCol: 0,
      drivers: [driver("Ann Driver", "+15555550100", "ABC1234")],
    });
    expect(next[0]?.values[numberKey]).toBe("44");
    expect(next[0]?.values[nameKey]).toBe("Ann Driver");
    expect(next[0]?.values[phoneKey]).toBe("+15555550100");
    expect(next[0]?.values[plateKey]).toBe("ABC1234");
    expect(next[0]?.values[referenceKey]).toBe("LOAD-9");
  });

  it("fills blank driver columns from Drivers when a phone matches", () => {
    const values = applyDriverPrefill(
      columns,
      { [phoneKey]: "5555550100" },
      [driver("Ann Driver", "+15555550100", "ABC1234")],
    );
    expect(values[nameKey]).toBe("Ann Driver");
    expect(values[plateKey]).toBe("ABC1234");
  });

  it("stamps typed values onto the script fields", () => {
    const built = buildFillDocumentFromValues({
      script,
      values: {
        [nameKey]: "Ann Driver",
        [dateKey]: "08/23/2026",
        [referenceKey]: "LOAD-9",
      },
    });
    expect(built.values.n0).toBe("Ann Driver");
    expect(built.values.d).toBe("08/23/2026");
    expect(built.values.r).toBe("LOAD-9");
  });

  it("parses semicolon csv from excel locales", () => {
    expect(parseSpreadsheetText("Driver 1 Name;Reference\nAnn Driver;LOAD-9")).toEqual([
      ["Driver 1 Name", "Reference"],
      ["Ann Driver", "LOAD-9"],
    ]);
  });

  it("requires a script and at least one value", () => {
    expect(fillSheetRowError(undefined, columns, {})).toBe("Choose a script");
    expect(fillSheetRowError(script, columns, {})).toBe("Enter or paste values");
  });

  it("omits pre-filled fields from the sheet and still stamps them", () => {
    const prefillScript: SigningScript = {
      ...script,
      slots: [
        {
          id: "co",
          kind: "prefill",
          page: 1,
          x: 0,
          y: 0,
          width: 80,
          height: 20,
          prefill: "ACME",
        },
        slot("reference", "r"),
      ],
    };
    const cols = columnsForScript(prefillScript);
    expect(cols.some((column) => column.kind === "prefill")).toBe(false);
    const referenceCol = cols.find((column) => column.kind === "reference");
    expect(referenceCol).toBeDefined();
    const built = buildFillDocumentFromValues({
      script: prefillScript,
      values: { [referenceCol?.key ?? ""]: "LOAD-1" },
    });
    expect(built.values.co).toBe("ACME");
    expect(built.values.r).toBe("LOAD-1");
  });

  it("allows filling a script that only has pre-filled fields", () => {
    const onlyPrefill: SigningScript = {
      ...script,
      slots: [
        { id: "co", kind: "prefill", page: 1, x: 0, y: 0, width: 80, height: 20, prefill: "X" },
      ],
    };
    expect(columnsForScript(onlyPrefill)).toEqual([]);
    expect(fillSheetRowError(onlyPrefill, [], {})).toBeNull();
    const built = buildFillDocumentFromValues({ script: onlyPrefill, values: {} });
    expect(built.values.co).toBe("X");
  });

  it("keeps fill sheets in the .ohho file", () => {
    const parsed = parseOhhoFile(
      JSON.stringify({
        version: 1,
        updatedAt: "2026-01-01T00:00:00.000Z",
        drivers: [],
        fillScriptId: "script-1",
        fills: [
          {
            scriptId: "script-1",
            rows: [{ id: "row-1", values: { [referenceKey]: "LOAD-9" } }],
          },
        ],
      }),
    );
    expect(parsed.fillScriptId).toBe("script-1");
    expect(parsed.fills[0]?.rows[0]?.values[referenceKey]).toBe("LOAD-9");
  });
});

describe("five drivers, parties and Type on Fill", () => {
  const typedPhone: ScriptSlot = { ...slot("phone", "p4", 4), typeOnFill: true };
  const script: SigningScript = {
    scriptId: "script-5",
    name: "Team load",
    initialDocumentId: "doc-1",
    createdAt: "2026-01-01T00:00:00.000Z",
    createdBy: "test",
    slots: [
      slot("name", "n4", 4),
      typedPhone,
      slot("name", "sh", "party:Shipper"),
      slot("phone", "lu", "party:Lumper"),
    ],
  };

  it("builds the same column keys as the desktop app", () => {
    const columns = columnsForScript(script);
    expect(columns.map((column) => column.title)).toEqual([
      "Driver 4 Driver #",
      "Driver 4 Name",
      "Driver 4 Phone",
      "Shipper Name",
      "Lumper Phone",
    ]);
    expect(columns.map((column) => column.key)).toEqual([
      "driverNumber::4::",
      "name::4::",
      "phone::4::",
      "name::party:Shipper::",
      "phone::party:Lumper::",
    ]);
  });

  it("never fills a Type on Fill box from the Drivers list", () => {
    const columns = columnsForScript(script);
    const values = {
      ...createFillSheetRow(columns).values,
      "driverNumber::4::": "44",
      "phone::4::": "typed by hand",
    };
    const filled = applyDriverPrefill(columns, values, [driver("Ann Driver", "+15555550100", "7ABC123")]);
    expect(filled["name::4::"]).toBe("Ann Driver");
    expect(filled["phone::4::"]).toBe("typed by hand");
    expect(filled["name::party:Shipper::"]).toBe("");
  });
});
