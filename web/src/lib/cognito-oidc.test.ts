import { describe, expect, it } from "vitest";
import { issuerForUserPool } from "./cognito-config";
import { assertIdToken, createCodeChallenge, parseCallbackSearch, parseJwtPayload } from "./cognito-oidc";

function base64UrlJson(value: unknown): string {
  const json = JSON.stringify(value);
  const bytes = new TextEncoder().encode(json);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function unsignedJwt(payload: unknown): string {
  return `${base64UrlJson({ alg: "none", typ: "JWT" })}.${base64UrlJson(payload)}.sig`;
}

describe("createCodeChallenge", () => {
  it("matches the RFC 7636 S256 example", async () => {
    await expect(
      createCodeChallenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    ).resolves.toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
});

describe("issuerForUserPool", () => {
  it("builds the Cognito issuer from the pool id", () => {
    expect(issuerForUserPool("us-west-2_AbC123")).toBe(
      "https://cognito-idp.us-west-2.amazonaws.com/us-west-2_AbC123",
    );
  });
});

describe("parseCallbackSearch", () => {
  it("reads code and state", () => {
    expect(parseCallbackSearch("?code=abc&state=xyz")).toEqual({ code: "abc", state: "xyz" });
  });

  it("surfaces Hosted UI errors", () => {
    expect(() => parseCallbackSearch("?error=access_denied&error_description=Nope")).toThrow(
      "Nope",
    );
  });

  it("rejects a missing code", () => {
    expect(() => parseCallbackSearch("?state=xyz")).toThrow("authorization code");
  });
});

describe("assertIdToken", () => {
  const issuer = "https://cognito-idp.us-west-2.amazonaws.com/us-west-2_AbC123";
  const audience = "client-1";

  it("accepts a matching unexpired token", () => {
    const token = unsignedJwt({
      exp: Math.floor(Date.now() / 1000) + 3600,
      iss: issuer,
      aud: audience,
      nonce: "n1",
      "cognito:username": "dispatcher",
    });
    expect(parseJwtPayload(token)).toMatchObject({ "cognito:username": "dispatcher" });
    expect(
      assertIdToken(token, { issuer, audience, nonce: "n1" }).username,
    ).toBe("dispatcher");
  });

  it("rejects an expired token", () => {
    const token = unsignedJwt({
      exp: Math.floor(Date.now() / 1000) - 10,
      iss: issuer,
      aud: audience,
      "cognito:username": "dispatcher",
    });
    expect(() => assertIdToken(token, { issuer, audience })).toThrow("expired");
  });

  it("rejects a wrong issuer or audience", () => {
    const token = unsignedJwt({
      exp: Math.floor(Date.now() / 1000) + 3600,
      iss: "https://example.com",
      aud: audience,
      "cognito:username": "dispatcher",
    });
    expect(() => assertIdToken(token, { issuer, audience })).toThrow("issuer");
  });
});
