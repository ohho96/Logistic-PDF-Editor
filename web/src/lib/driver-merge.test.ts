import { describe, expect, it } from "vitest";
import type { OhhoStoredDriver } from "./ohho-format";
import {
  collapseDuplicateDrivers,
  mergeStoredDrivers,
  parseSharedDriverFile,
  serializeDriverShare,
} from "./driver-merge";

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

describe("shared driver merge", () => {
  it("updates the same phone instead of adding a copy", () => {
    const merged = mergeStoredDrivers(
      [storedDriver()],
      [storedDriver({ firstName: "Annie", name: "Annie Driver", userId: "other" })],
      "local",
      "2026-08-30T00:00:00.000Z",
      () => "new-id",
    );
    expect(merged.added).toBe(0);
    expect(merged.updated).toBe(1);
    expect(merged.unchanged).toBe(0);
    expect(merged.drivers).toHaveLength(1);
    expect(merged.drivers[0]?.firstName).toBe("Annie");
    expect(merged.drivers[0]?.userId).toBe("user-1");
    expect(merged.drivers[0]?.assets).toHaveLength(1);
  });

  it("matches the same driver number when the phone changed", () => {
    const merged = mergeStoredDrivers(
      [storedDriver()],
      [storedDriver({ phoneNumber: "+15555550999", userId: "other" })],
      "local",
      "2026-08-30T00:00:00.000Z",
      () => "new-id",
    );
    expect(merged.drivers).toHaveLength(1);
    expect(merged.added).toBe(0);
    expect(merged.updated).toBe(1);
    expect(merged.drivers[0]?.phoneNumber).toBe("+15555550999");
  });

  it("skips an identical shared file", () => {
    const merged = mergeStoredDrivers(
      [storedDriver()],
      [storedDriver()],
      "local",
      "2026-08-30T00:00:00.000Z",
      () => "new-id",
    );
    expect(merged.added).toBe(0);
    expect(merged.updated).toBe(0);
    expect(merged.unchanged).toBe(1);
    expect(merged.drivers).toHaveLength(1);
  });

  it("does not copy the same signature twice", () => {
    const incoming = storedDriver({
      assets: [
        {
          id: "sig-2",
          kind: "signature",
          label: "Signature",
          imageDataUrl: "data:image/png;base64,abc",
          createdAt: "2026-08-30T00:00:00.000Z",
          createdBy: "other",
        },
        {
          id: "sig-3",
          kind: "signature",
          label: "Signature 2",
          imageDataUrl: "data:image/png;base64,xyz",
          createdAt: "2026-08-30T00:00:00.000Z",
          createdBy: "other",
        },
      ],
    });
    const merged = mergeStoredDrivers(
      [storedDriver()],
      [incoming],
      "local",
      "2026-08-30T00:00:00.000Z",
      () => "new-id",
    );
    expect(merged.drivers[0]?.assets).toHaveLength(2);
    expect(merged.updated).toBe(1);
  });

  it("collapses two local rows that are the same person", () => {
    const collapsed = collapseDuplicateDrivers([
      storedDriver(),
      storedDriver({
        phoneNumber: "+15555550999",
        userId: "user-2",
        firstName: "Annie",
        name: "Annie Driver",
        assets: [],
      }),
    ]);
    expect(collapsed).toHaveLength(1);
    expect(collapsed[0]?.firstName).toBe("Annie");
    expect(collapsed[0]?.assets).toHaveLength(1);
  });

  it("round-trips a share file and rejects a script file", () => {
    const raw = serializeDriverShare([storedDriver()]);
    expect(parseSharedDriverFile(raw)).toHaveLength(1);
    expect(() =>
      parseSharedDriverFile(
        JSON.stringify({ version: 1, kind: "script-share", name: "BOL", slots: [], template: {} }),
      ),
    ).toThrow(/Scripts/);
  });
});
