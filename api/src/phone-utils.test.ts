import { describe, expect, it } from "vitest";
import { normalizePhoneNumber, generateOtpCode, maskPhoneNumber } from "./phone-utils.js";

describe("phone-utils", () => {
  it("normalizes 10-digit US numbers", () => {
    expect(normalizePhoneNumber("5555550100")).toBe("+15555550100");
    expect(normalizePhoneNumber("(555) 555-0100")).toBe("+15555550100");
  });

  it("preserves E.164 numbers", () => {
    expect(normalizePhoneNumber("+15555550100")).toBe("+15555550100");
  });

  it("generates 6-digit OTP codes", () => {
    const code = generateOtpCode();
    expect(code).toMatch(/^\d{6}$/);
  });

  it("masks phone numbers", () => {
    expect(maskPhoneNumber("+15555550100")).toBe("+*******0100");
  });
});
