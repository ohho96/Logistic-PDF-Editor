import { createRemoteJWKSet, jwtVerify } from "jose";
import type { UserRole } from "@logistic-pdf/shared-types";

export interface AuthClaims {
  userId: string;
  email: string;
  role: UserRole;
}

const DEV_SECRET = "dev-secret-key-change-in-production";

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;

function getJwks(): ReturnType<typeof createRemoteJWKSet> | null {
  const region = process.env.AWS_REGION ?? "us-east-1";
  const userPoolId = process.env.COGNITO_USER_POOL_ID;

  if (!userPoolId) {
    return null;
  }

  if (!jwks) {
    const issuer = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
    jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));
  }

  return jwks;
}

export async function verifyToken(token: string): Promise<AuthClaims> {
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  const clientId = process.env.COGNITO_CLIENT_ID;

  if (!userPoolId || !clientId) {
    return verifyDevToken(token);
  }

  const region = process.env.AWS_REGION ?? "us-east-1";
  const issuer = `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
  const keys = getJwks();

  if (!keys) {
    throw new Error("JWKS not configured");
  }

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

function verifyDevToken(token: string): AuthClaims {
  const parts = token.split(".");
  if (parts.length !== 3) {
    throw new Error("Invalid dev token format");
  }

  const payloadPart = parts[1];
  if (!payloadPart) {
    throw new Error("Invalid dev token payload");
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
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString(
    "base64url",
  );
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, email, role, iss: DEV_SECRET }),
  ).toString("base64url");
  const signature = Buffer.from(DEV_SECRET).toString("base64url");
  return `${header}.${payload}.${signature}`;
}
