import { describe, expect, it } from "vitest";
import type { ScriptSlot } from "@logistic-pdf/shared-types";
import {
  defaultGroupValues,
  defaultSlotValue,
  expandGroupValues,
  generatedFileName,
  groupSlotsForFill,
  groupSlotsForInput,
  initialsFromName,
  slotDisplayLabel,
  slotsForDriverCount,
} from "./script-fields";

function slot(kind: ScriptSlot["kind"], id: string): ScriptSlot {
  return { id, kind, page: 1, x: 0, y: 0, width: 80, height: 24 };
}

describe("script generate names", () => {
  it("builds initials from a full name", () => {
    expect(initialsFromName("Jane Q Driver")).toBe("JQD");
  });

  it("prefills signature from the driver name", () => {
    expect(
      defaultSlotValue("signature", {
        name: "Jane Driver",
        phoneNumber: "+15555550100",
      }),
    ).toBe("Jane Driver");
  });

  it("prefills first and last name from stored parts", () => {
    const driver = {
      name: "Jane Driver",
      firstName: "Jane",
      lastName: "Driver",
      phoneNumber: "+15555550100",
    };
    expect(defaultSlotValue("firstName", driver)).toBe("Jane");
    expect(defaultSlotValue("lastName", driver)).toBe("Driver");
  });

  it("splits a combined name when first and last are missing", () => {
    const driver = {
      name: "Jane Driver",
      phoneNumber: "+15555550100",
    };
    expect(defaultSlotValue("firstName", driver)).toBe("Jane");
    expect(defaultSlotValue("lastName", driver)).toBe("Driver");
  });

  it("puts table keywords into the download file name", () => {
    const slots = [slot("name", "n"), slot("driverNumber", "d"), slot("signature", "s")];
    const fileName = generatedFileName(
      "BOL script",
      slots,
      { n: "Jane Driver", d: "1044", s: "Jane Driver" },
      "pdf",
    );
    expect(fileName).toBe("BOL-script-Jane-Driver-1044.pdf");
  });

  it("puts generate-time reference values into the download file name", () => {
    const slots = [slot("reference", "r"), slot("signature", "s")];
    const fileName = generatedFileName("DCL", slots, { r: "LOAD-99", s: "Jane" }, "pdf");
    expect(fileName).toBe("DCL-LOAD-99.pdf");
  });

  it("omits date values from the download file name", () => {
    const slots = [slot("name", "n"), slot("date", "d"), slot("reference", "r")];
    const fileName = generatedFileName(
      "BOL",
      slots,
      { n: "Jane Driver", d: "08/25/2026", r: "LOAD-9" },
      "pdf",
    );
    expect(fileName).toBe("BOL-LOAD-9-Jane-Driver.pdf");
  });

  it("does not fall back to a date when no other keywords exist", () => {
    const slots = [slot("date", "d"), slot("signature", "s")];
    const fileName = generatedFileName("BOL", slots, { d: "08/25/2026", s: "Jane" }, "pdf");
    expect(fileName).toBe("BOL.pdf");
  });
});

describe("script field groups", () => {
  it("labels a placed driver field by driver, not by reference", () => {
    expect(
      slotDisplayLabel({
        id: "s",
        kind: "signature",
        page: 1,
        x: 0,
        y: 0,
        width: 80,
        height: 24,
        driverIndex: 1,
      }),
    ).toBe("Driver 1 Signature");
  });

  it("groups repeated initials into one input", () => {
    const slots: ScriptSlot[] = [
      { id: "a", kind: "initials", page: 1, x: 0, y: 0, width: 20, height: 16, driverIndex: 1 },
      { id: "b", kind: "initials", page: 1, x: 0, y: 20, width: 20, height: 16, driverIndex: 1 },
      { id: "c", kind: "initials", page: 1, x: 40, y: 0, width: 20, height: 16, driverIndex: 2 },
    ];
    const groups = groupSlotsForInput(slots);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.slots).toHaveLength(2);
    expect(slotsForDriverCount(slots, 1)).toHaveLength(2);
    expect(expandGroupValues(groups, { [groups[0]!.key]: "JD" })["a"]).toBe("JD");
    expect(expandGroupValues(groups, { [groups[0]!.key]: "JD" })["b"]).toBe("JD");
  });

  it("groups repeated reference boxes and keeps unique ones separate", () => {
    const slots: ScriptSlot[] = [
      { id: "a", kind: "reference", page: 1, x: 0, y: 0, width: 80, height: 20 },
      { id: "b", kind: "reference", page: 1, x: 0, y: 30, width: 80, height: 20 },
      { id: "c", kind: "reference", page: 1, x: 0, y: 60, width: 80, height: 20, ref: "unique-load" },
    ];
    const groups = groupSlotsForInput(slots);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.slots).toHaveLength(2);
    expect(groups[1]?.slots).toHaveLength(1);
  });

  it("keeps pre-filled boxes off the fill sheet and stamps their value", () => {
    const slots: ScriptSlot[] = [
      {
        id: "a",
        kind: "prefill",
        page: 1,
        x: 0,
        y: 0,
        width: 80,
        height: 20,
        prefill: "ACME LOGISTICS",
      },
      { id: "b", kind: "reference", page: 1, x: 0, y: 30, width: 80, height: 20 },
    ];
    const fillGroups = groupSlotsForFill(slots);
    expect(fillGroups).toHaveLength(1);
    expect(fillGroups[0]?.kind).toBe("reference");
    expect(slotDisplayLabel(slots[0]!)).toBe("ACME LOGISTICS");
    const groups = groupSlotsForInput(slots);
    expect(defaultGroupValues(groups)[groups[0]!.key]).toBe("ACME LOGISTICS");
  });
});
