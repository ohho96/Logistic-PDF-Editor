import { describe, expect, it } from "vitest";
import type { ScriptSlot } from "@logistic-pdf/shared-types";
import {
  SCRIPT_FIELD_TOOLS,
  defaultGroupValues,
  defaultPersonForKind,
  defaultSlotValue,
  expandGroupValues,
  generatedFileName,
  groupSlotsForFill,
  groupSlotsForInput,
  initialsFromName,
  parseScriptPerson,
  partyPerson,
  personLabel,
  personOptionLabel,
  placementLabel,
  scriptFieldLabel,
  scriptInputPlaceholder,
  slotDisplayLabel,
  slotsForDriverCount,
} from "./script-fields";

function slot(kind: ScriptSlot["kind"], id: string): ScriptSlot {
  return { id, kind, page: 1, x: 0, y: 0, width: 80, height: 24 };
}

describe("place a field tools", () => {
  it("offers Location and Other, and omits Partner #", () => {
    const kinds = SCRIPT_FIELD_TOOLS.map((tool) => tool.kind);
    expect(kinds).toContain("location");
    expect(kinds).toContain("text");
    expect(kinds).not.toContain("partnerNumber");
    expect(scriptFieldLabel("location")).toBe("Location");
    expect(scriptFieldLabel("text")).toBe("Other");
    expect(defaultPersonForKind("location")).toBe("office");
    expect(defaultPersonForKind("text")).toBe("office");
    expect(scriptInputPlaceholder("location")).toBe("City, yard, address, …");
    expect(scriptInputPlaceholder("text")).toBe("Enter value");
  });
});

describe("script generate names", () => {
  it("builds initials from a full name", () => {
    expect(initialsFromName("Jane Q Driver")).toBe("JQD");
  });

  it("prefills signature and initials from the first first and last names", () => {
    const driver = {
      name: "Maria Elena Garcia Lopez",
      firstName: "Maria Elena",
      lastName: "Garcia Lopez",
      phoneNumber: "+15555550100",
      initials: "MELGL",
    };
    expect(defaultSlotValue("signature", driver)).toBe("Maria Garcia");
    expect(defaultSlotValue("initials", driver)).toBe("MG");
    expect(defaultSlotValue("name", driver)).toBe("Maria Elena Garcia Lopez");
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

  it("puts generate-time location and other values into the download file name", () => {
    const slots = [slot("location", "l"), slot("text", "t")];
    const fileName = generatedFileName(
      "BOL",
      slots,
      { l: "Long Beach", t: "Gate 3" },
      "pdf",
    );
    expect(fileName).toBe("BOL-Long-Beach-Gate-3.pdf");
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
    expect(slotsForDriverCount(slots, 2)).toHaveLength(3);
    expect(expandGroupValues(groups, { [groups[0]!.key]: "JD" })["a"]).toBe("JD");
    expect(expandGroupValues(groups, { [groups[0]!.key]: "JD" })["b"]).toBe("JD");
  });

  it("labels office and driver 0 fields", () => {
    expect(slotDisplayLabel(slot("date", "d"))).toBe("Office Date");
    expect(
      slotDisplayLabel({
        id: "s0",
        kind: "signature",
        page: 1,
        x: 0,
        y: 0,
        width: 80,
        height: 24,
        driverIndex: 0,
      }),
    ).toBe("Driver 0 Signature");
  });

  it("prefills each driver from the matching person", () => {
    const slots: ScriptSlot[] = [
      { id: "n0", kind: "name", page: 1, x: 0, y: 0, width: 80, height: 24, driverIndex: 0 },
      { id: "n1", kind: "name", page: 1, x: 0, y: 20, width: 80, height: 24, driverIndex: 1 },
      { id: "d", kind: "date", page: 1, x: 0, y: 40, width: 80, height: 24 },
    ];
    const groups = groupSlotsForInput(slots);
    const values = defaultGroupValues(groups, {
      0: { name: "Zero Driver", phoneNumber: "+15555550000" },
      1: { name: "One Driver", phoneNumber: "+15555550001" },
    });
    const name0 = groups.find((group) => group.driverIndex === 0);
    const name1 = groups.find((group) => group.driverIndex === 1);
    expect(name0 && values[name0.key]).toBe("Zero Driver");
    expect(name1 && values[name1.key]).toBe("One Driver");
  });

  it("keeps the first N drivers when generating for fewer people", () => {
    const slots: ScriptSlot[] = [
      { id: "a", kind: "name", page: 1, x: 0, y: 0, width: 80, height: 24, driverIndex: 0 },
      { id: "b", kind: "name", page: 1, x: 0, y: 20, width: 80, height: 24, driverIndex: 1 },
      { id: "c", kind: "name", page: 1, x: 0, y: 40, width: 80, height: 24, driverIndex: 2 },
      { id: "d", kind: "date", page: 1, x: 0, y: 60, width: 80, height: 24 },
    ];
    expect(slotsForDriverCount(slots, 1).map((item) => item.id)).toEqual(["a", "d"]);
    expect(slotsForDriverCount(slots, 2).map((item) => item.id)).toEqual(["a", "b", "d"]);
    expect(slotsForDriverCount(slots, 3).map((item) => item.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("exposes location and other as generate-time inputs", () => {
    const slots: ScriptSlot[] = [
      { id: "l", kind: "location", page: 1, x: 0, y: 0, width: 80, height: 20 },
      { id: "t", kind: "text", page: 1, x: 0, y: 30, width: 80, height: 20 },
    ];
    const groups = groupSlotsForFill(slots);
    expect(groups.map((group) => group.kind)).toEqual(["location", "text"]);
    expect(slotDisplayLabel(slots[0]!)).toBe("Office Location");
    expect(slotDisplayLabel(slots[1]!)).toBe("Office Other");
    const values = defaultGroupValues(groups);
    expect(values[groups[0]!.key]).toBe("");
    expect(values[groups[1]!.key]).toBe("");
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

describe("people", () => {
  it("parses drivers 0-4, office and parties like the desktop app", () => {
    expect(parseScriptPerson(4)).toBe(4);
    expect(parseScriptPerson("3")).toBe(3);
    expect(parseScriptPerson(5)).toBe("office");
    expect(parseScriptPerson("party:  Lumper   crew ")).toBe("party:Lumper crew");
    expect(parseScriptPerson("party:")).toBe("office");
    expect(parseScriptPerson("somethingElse")).toBe("office");
    expect(partyPerson("a::b")).toBe("party:a:b");
  });

  it("labels parties by name", () => {
    expect(personLabel("party:Shipper")).toBe("Shipper");
    expect(placementLabel("name", "party:Consignee")).toBe("Consignee Name");
    expect(personOptionLabel("party:Shipper")).toBe("Shipper (type on Fill)");
    expect(personOptionLabel(4)).toBe("Driver 4 (from Drivers list)");
  });
});
