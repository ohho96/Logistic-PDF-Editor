import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { driversToCsv, type OhhoStoredDriver } from "./ohho-format";
import {
  DRIVER_IMPORT_TEMPLATE_XLSX_FILENAME,
  driverImportTemplateCsv,
  driverImportTemplateXlsx,
  formatDriverImportSummary,
  gridFromDriverSpreadsheet,
  mergeImportedDrivers,
  parseDriverImportGrid,
} from "./driver-import";
import { parseSpreadsheetText } from "./fill-rows";

function storedDriver(overrides: Partial<OhhoStoredDriver> = {}): OhhoStoredDriver {
  return {
    phoneNumber: "+15555550100",
    userId: "user-1",
    driverNumber: "44",
    firstName: "Ann",
    lastName: "Driver",
    name: "Ann Driver",
    createdAt: "2026-01-01T00:00:00.000Z",
    createdBy: "test",
    assets: [
      {
        id: "sig-1",
        kind: "signature",
        label: "Signature",
        imageDataUrl: "data:image/png;base64,abc",
        createdAt: "2026-01-01T00:00:00.000Z",
        createdBy: "test",
      },
    ],
    ...overrides,
  };
}

describe("driver spreadsheet import", () => {
  it("maps exported csv headers into drivers", () => {
    const csv = driversToCsv([storedDriver({ truckPlate: "ABC1234", truckNumber: "101" })]);
    const parsed = parseDriverImportGrid(parseSpreadsheetText(csv));
    expect(parsed.skipped).toEqual([]);
    expect(parsed.rows).toEqual([
      {
        phoneNumber: "+15555550100",
        driverNumber: "44",
        firstName: "Ann",
        lastName: "Driver",
        name: "Ann Driver",
        truckNumber: "101",
        truckPlate: "ABC1234",
        partnerNumber: null,
      },
    ]);
  });

  it("maps friendly excel headers and splits a full name", () => {
    const parsed = parseDriverImportGrid([
      ["Phone", "Driver #", "Name", "Plate"],
      ["555-555-0100", "44", "Ann Driver", "ABC1234"],
      ["", "", "", ""],
      ["not-a-phone", "45", "Bad Row", "XYZ"],
    ]);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({
      phoneNumber: "+15555550100",
      driverNumber: "44",
      firstName: "Ann",
      lastName: "Driver",
      truckPlate: "ABC1234",
    });
    expect(parsed.skipped).toEqual([{ row: 4, reason: "Enter a valid 10-digit US phone number" }]);
  });

  it("uses positional columns when the first row is data", () => {
    const parsed = parseDriverImportGrid([["5555550100", "44", "Ann", "Driver"]]);
    expect(parsed.rows[0]).toMatchObject({
      phoneNumber: "+15555550100",
      driverNumber: "44",
      firstName: "Ann",
      lastName: "Driver",
      name: "Ann Driver",
    });
  });

  it("keeps signatures when updating an existing phone", () => {
    const existing = [storedDriver()];
    const parsed = parseDriverImportGrid([
      ["phoneNumber", "driverNumber", "firstName", "lastName", "truckPlate"],
      ["5555550100", "99", "Ann", "Updated", "NEWPLATE"],
    ]);
    const merged = mergeImportedDrivers(
      existing,
      parsed.rows,
      "local",
      "2026-08-23T00:00:00.000Z",
      () => "new-id",
    );
    expect(merged.updated).toBe(1);
    expect(merged.added).toBe(0);
    expect(merged.unchanged).toBe(0);
    expect(merged.drivers[0]?.driverNumber).toBe("99");
    expect(merged.drivers[0]?.name).toBe("Ann Updated");
    expect(merged.drivers[0]?.truckPlate).toBe("NEWPLATE");
    expect(merged.drivers[0]?.assets).toHaveLength(1);
    expect(merged.drivers[0]?.userId).toBe("user-1");
  });

  it("does not add a second row for the same phone or driver number", () => {
    const existing = [storedDriver()];
    const parsed = parseDriverImportGrid([
      ["phoneNumber", "driverNumber", "firstName", "lastName"],
      ["5555550100", "44", "Ann", "Driver"],
      ["5555550199", "44", "Ann", "Driver"],
    ]);
    expect(parsed.rows).toHaveLength(1);
    const merged = mergeImportedDrivers(
      existing,
      parsed.rows,
      "local",
      "2026-08-23T00:00:00.000Z",
      () => "new-id",
    );
    expect(merged.drivers).toHaveLength(1);
    expect(merged.added).toBe(0);
  });

  it("counts an identical import as already present", () => {
    const existing = [storedDriver({ truckPlate: "ABC1234", truckNumber: "101" })];
    const parsed = parseDriverImportGrid([
      ["phoneNumber", "driverNumber", "firstName", "lastName", "truckNumber", "truckPlate"],
      ["5555550100", "44", "Ann", "Driver", "101", "ABC1234"],
    ]);
    const merged = mergeImportedDrivers(
      existing,
      parsed.rows,
      "local",
      "2026-08-23T00:00:00.000Z",
      () => "new-id",
    );
    expect(merged.updated).toBe(0);
    expect(merged.added).toBe(0);
    expect(merged.unchanged).toBe(1);
    expect(merged.drivers).toHaveLength(1);
  });

  it("adds a new driver from an excel workbook", async () => {
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([
      ["Phone Number", "Driver Number", "First Name", "Last Name"],
      ["5555550199", "12", "Bo", "Hauler"],
    ]);
    XLSX.utils.book_append_sheet(workbook, sheet, "Drivers");
    const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
    const file = new File([bytes], "drivers.xlsx");
    const grid = await gridFromDriverSpreadsheet(file);
    const parsed = parseDriverImportGrid(grid);
    expect(parsed.rows[0]).toMatchObject({
      phoneNumber: "+15555550199",
      driverNumber: "12",
      firstName: "Bo",
      lastName: "Hauler",
    });
  });

  it("summarizes added, updated, and skipped rows", () => {
    expect(
      formatDriverImportSummary({
        added: 2,
        updated: 1,
        unchanged: 0,
        skipped: [{ row: 4, reason: "missing driver number" }],
      }),
    ).toBe("Saved to Driver.ohho96 (added 2, updated 1). Skipped 1: row 4: missing driver number.");
  });

  it("builds a csv template the importer can read", () => {
    const csv = driverImportTemplateCsv();
    expect(csv.split("\n")[0]).toBe(
      "Phone Number,Driver Number,First Name,Last Name,Truck Number,Truck Plate,Partner Number",
    );
    const parsed = parseDriverImportGrid(parseSpreadsheetText(csv));
    expect(parsed.skipped).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      phoneNumber: "+15555550100",
      driverNumber: "44",
      firstName: "Ann",
      lastName: "Driver",
      name: "Ann Driver",
      truckNumber: "101",
      truckPlate: "ABC1234",
    });
  });

  it("builds an excel template the importer can read", async () => {
    const bytes = await driverImportTemplateXlsx();
    const file = new File([bytes], DRIVER_IMPORT_TEMPLATE_XLSX_FILENAME);
    const parsed = parseDriverImportGrid(await gridFromDriverSpreadsheet(file));
    expect(parsed.skipped).toEqual([]);
    expect(parsed.rows[0]).toMatchObject({
      phoneNumber: "+15555550100",
      driverNumber: "44",
      firstName: "Ann",
      lastName: "Driver",
    });
  });
});
