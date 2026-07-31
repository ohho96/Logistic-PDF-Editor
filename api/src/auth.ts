import { createHmac, timingSafeEqual } from "node:crypto";
import { createRemoteJWKSet, jwtVerify } from "jose";
import type { UserRole } from "@logistic-pdf/shared-types";

export interface AuthClaims {
  userId: string;
  email: string;
  role: UserRole;
}

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getDevSecret(): string {
  return process.env.DEV_AUTH_SECRET ?? "dev-secret-key-change-in-production";
}

function allowDevTokens(): boolean {
  if (process.env.ALLOW_DEV_AUTH === "true") {
    return true;
  }
  if (process.env.ALLOW_DEV_AUTH === "false") {
    return false;
  }
  // Fail closed in production when Cognito is not configured.
  return process.env.NODE_ENV !== "production";
}

function getJwks(userPoolId: string): ReturnType<typeof createRemoteJWKSet> {
  if (!jwks) {
    const region = process.env.AWS_REGION ?? "us-east-1";
    const issuer = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
    jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  }
  return jwks;
}

export async function verifyToken(token: string): Promise<AuthClaims> {
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  const clientId = process.env.COGNITO_CLIENT_ID;

  if (userPoolId && clientId) {
    return verifyCognitoToken(token, userPoolId, clientId);
  }

  if (!allowDevTokens()) {
    throw new Error(
      "Auth not configured: Cognito is required when NODE_ENV=production",
    );
  }

  return verifyDevToken(token);
}

async function verifyCognitoToken(
  token: string,
  userPoolId: string,
  clientId: string,
): Promise<AuthClaims> {
  const region = process.env.AWS_REGION ?? "us-east-1";
  const issuer = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
  const keys = getJwks(userPoolId);

  const { payload } = await jwtVerify(token, keys, {
    issuer,
    audience: clientId,
  });

  const userId = payload.sub;
  const email = typeof payload.email === "string" ? payload.email : "";
  const roleRaw = payload["custom:role"];
  const role = parseRole(roleRaw);

  if (!userId) {
    throw new Error("Invalid token: missing sub");
  }

  return { userId, email, role };
}

function signDevPayload(signingInput: string): string {
  return createHmac("sha256", getDevSecret())
    .update(signingInput)
    .digest("base64url");
}

function verifyDevToken(token: string): AuthClaims {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid dev token format");
  }

  const [headerPart, payloadPart, signaturePart] = parts;
  if (!headerPart || !payloadPart || !signaturePart) {
    throw new Error("Invalid dev token payload");
  }

  const expected = signDevPayload(`${headerPart}.${payloadPart}`);
  const actualBuf = Buffer.from(signaturePart);
  const expectedBuf = Buffer.from(expected);

  if (
    actualBuf.length !== expectedBuf.length ||
    !timingSafeEqual(actualBuf, expectedBuf)
  ) {
    throw new Error("Invalid dev token signature");
  }

  const decoded = JSON.parse(
    Buffer.from(payloadPart, "base64url").toString("utf8"),
  ) as Record<string, unknown>;

  const userId = decoded.sub;
  const email = decoded.email;
  const roleRaw = decoded.role;

  if (typeof userId !== "string") {
    throw new Error("Invalid dev token: missing sub");
  }

  return {
    userId,
    email: typeof email === "string" ? email : "",
    role: parseRole(roleRaw),
  };
}

function parseRole(value: unknown): UserRole {
  if (value === "dispatcher" || value === "terminal" || value === "viewer") {
    return value;
  }
  return "viewer";
}

export function createDevToken(
  userId: string,
  email: string,
  role: UserRole,
): string {
  if (!allowDevTokens()) {
    throw new Error("Dev tokens are disabled in this environment");
  }

  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, email, role }),
  ).toString("base64url");
  const signature = signDevPayload(`${header}.${payload}`);
  return `${header}.${payload}.${signature}`;
}
