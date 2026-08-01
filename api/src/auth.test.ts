import { afterEach, describe, expect, it } from "vitest";
import { createDevToken, verifyToken } from "./auth.js";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
  delete process.env.COGNITO_USER_POOL_ID;
  delete process.env.COGNITO_CLIENT_ID;
  delete process.env.ALLOW_DEV_AUTH;
});

describe("api auth", () => {
  it("creates and verifies signed dev tokens", async () => {
    process.env.NODE_ENV = "development";
    delete process.env.COGNITO_USER_POOL_ID;
    delete process.env.COGNITO_CLIENT_ID;

    const token = createDevToken("user-1", "test@example.com", "dispatcher");
    const claims = await verifyToken(token);
    expect(claims.userId).toBe("user-1");
    expect(claims.email).toBe("test@example.com");
    expect(claims.role).toBe("dispatcher");
  });

  it("rejects unsigned legacy-style tokens", async () => {
    process.env.NODE_ENV = "development";
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
      "base64url",
    );
    const payload = Buffer.from(
      JSON.stringify({ sub: "user-1", email: "a@b.com", role: "dispatcher" }),
    ).toString("base64url");
    const legacy = `${header}.${payload}.${Buffer.from("dev-secret").toString("base64url")}`;

    await expect(verifyToken(legacy)).rejects.toThrow(/Invalid dev token signature/);
  });

  it("fails closed in production without Cognito", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.COGNITO_USER_POOL_ID;
    delete process.env.COGNITO_CLIENT_ID;
    delete process.env.ALLOW_DEV_AUTH;

    await expect(verifyToken("a.b.c")).rejects.toThrow(/Cognito is required/);
  });
});
