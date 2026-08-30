import { describe, expect, it } from "vitest";
import { isAuthEnabled } from "./app-auth";

describe("app auth", () => {
  it("turns login off in Vite development mode", () => {
    expect(import.meta.env.DEV).toBe(true);
    expect(isAuthEnabled()).toBe(false);
  });
});
