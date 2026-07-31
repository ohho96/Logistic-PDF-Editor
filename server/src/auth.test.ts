import { afterEach, describe, expect, it } from "vitest";
import { createDevToken, verifyToken } from "./auth.js";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
  delete process.env.COGNITO_USER_POOL_ID;
  delete process.env.COGNITO_CLIENT_ID;
  delete process.env.ALLOW_DEV_AUTH;
});

describe("server auth", () => {
  it("creates and verifies signed dev tokens", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.COGNITO_USER_POOL_ID;
    delete process.env.COGNITO_CLIENT_ID;

    const token = createDevToken("user-1", "test@example.com", "dispatcher");
    const claims = await verifyToken(token);
    expect(claims.userId).toBe("user-1");
    expect(claims.role).toBe("dispatcher");
  });

  it("rejects tampered dev token signatures", async () => {
    process.env.NODE_ENV = "development";
    const token = createDevToken("user-1", "test@example.com", "dispatcher");
    const parts = token.split(".");
    parts[2] = "invalid-signature";
    await expect(verifyToken(parts.join("."))).rejects.toThrow(
      /Invalid dev token signature/,
    );
  });

  it("fails closed in production without Cognito", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.COGNITO_USER_POOL_ID;
    delete process.env.COGNITO_CLIENT_ID;
    delete process.env.ALLOW_DEV_AUTH;

    await expect(verifyToken("a.b.c")).rejects.toThrow(/Cognito is required/);
    expect(() =>
      createDevToken("user-1", "test@example.com", "dispatcher"),
    ).toThrow(/Dev tokens are disabled/);
  });
});
