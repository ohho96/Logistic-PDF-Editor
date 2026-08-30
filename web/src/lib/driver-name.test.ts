import { describe, expect, it } from "vitest";
import {
  driverNameParts,
  joinDriverName,
  signInitials,
  signNameParts,
  splitDriverName,
} from "./driver-name";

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

  it("uses the first first name and first last name for sign and initials", () => {
    const driver = {
      name: "Maria Elena Garcia Lopez",
      firstName: "Maria Elena",
      lastName: "Garcia Lopez",
    };
    expect(signNameParts(driver)).toEqual({
      firstName: "Maria",
      lastName: "Garcia",
      name: "Maria Garcia",
    });
    expect(signInitials(driver)).toBe("MG");
  });

  it("uses the first and last words when only a combined name exists", () => {
    expect(signNameParts({ name: "Jane Q Driver" })).toEqual({
      firstName: "Jane",
      lastName: "Driver",
      name: "Jane Driver",
    });
    expect(signInitials({ name: "Jane Q Driver" })).toBe("JD");
  });

  it("splits a legacy combined name", () => {
    expect(driverNameParts({ name: "Ann Driver" })).toEqual({
      firstName: "Ann",
      lastName: "Driver",
      name: "Ann Driver",
    });
  });
});
