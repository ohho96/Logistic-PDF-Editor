import { describe, expect, it } from "vitest";
import { driverNameParts, joinDriverName, splitDriverName } from "./driver-name";

describe("driver name parts", () => {
  it("splits a full name on the first space", () => {
    expect(splitDriverName("Ann Driver")).toEqual({ firstName: "Ann", lastName: "Driver" });
    expect(splitDriverName("Jane Q Driver")).toEqual({ firstName: "Jane", lastName: "Q Driver" });
  });

  it("joins first and last name", () => {
    expect(joinDriverName("Ann", "Driver")).toBe("Ann Driver");
    expect(joinDriverName("Ann", "")).toBe("Ann");
    expect(joinDriverName("", "", "Ann Driver")).toBe("Ann Driver");
  });

  it("prefers stored first and last name", () => {
    expect(driverNameParts({ name: "Old Name", firstName: "Ann", lastName: "Driver" })).toEqual({
      firstName: "Ann",
      lastName: "Driver",
      name: "Ann Driver",
    });
  });

  it("splits a legacy combined name", () => {
    expect(driverNameParts({ name: "Ann Driver" })).toEqual({
      firstName: "Ann",
      lastName: "Driver",
      name: "Ann Driver",
    });
  });
});
