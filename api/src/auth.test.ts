import { describe, expect, it } from "vitest";
import { createDevToken } from "./auth.js";
import { verifyToken } from "./auth.js";

describe("auth", () => {
  it("creates and verifies dev tokens", async () => {
    const token = createDevToken("user-1", "test@example.com", "dispatcher");
    const claims = await verifyToken(token);
    expect(claims.userId).toBe("user-1");
    expect(claims.role).toBe("dispatcher");
  });
});
