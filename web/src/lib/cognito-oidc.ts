import {
  issuerForUserPool,
  loadCognitoConfig,
  type CognitoRuntimeConfig,
} from "./cognito-config";

export const COGNITO_SESSION_KEY = "ohho96.cognitoTokens";
const PKCE_STATE_KEY = "ohho96.cognitoPkce";

export interface CognitoSession {
  idToken: string;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: number;
  username: string;
}

interface PkceState {
  verifier: string;
  state: string;
  nonce: string;
}

interface IdTokenClaims {
  exp: number;
  iss: string;
  aud: string;
  nonce?: string;
  email?: string;
  username: string;
}

let hostedLoginStarted = false;

export function sha256Hex(value: string): Promise<string> {
  return sha256Bytes(new TextEncoder().encode(value)).then((bytes) => bytesToHex(bytes));
}

export async function createCodeChallenge(verifier: string): Promise<string> {
  const digest = await sha256Bytes(new TextEncoder().encode(verifier));
  return base64UrlEncode(digest);
}

export function parseJwtPayload(token: string): unknown {
  const parts = token.split(".");
  if (parts.length < 2 || !parts[1]) {
    throw new Error("Sign-in token is malformed");
  }
  const json = new TextDecoder().decode(base64UrlDecode(parts[1]));
  try {
    return JSON.parse(json) as unknown;
  } catch {
    throw new Error("Sign-in token payload is not JSON");
  }
}

export function assertIdToken(
  token: string,
  expected: { issuer: string; audience: string; nonce?: string },
  nowMs = Date.now(),
): IdTokenClaims {
  const payload = parseJwtPayload(token);
  if (typeof payload !== "object" || payload === null) {
    throw new Error("Sign-in token payload is invalid");
  }
  const record = payload as Record<string, unknown>;
  if (typeof record.exp !== "number") {
    throw new Error("Sign-in token is missing an expiry");
  }
  if (record.exp * 1000 <= nowMs) {
    throw new Error("Sign-in session expired");
  }
  if (record.iss !== expected.issuer) {
    throw new Error("Sign-in token issuer does not match");
  }
  const audience = Array.isArray(record.aud) ? record.aud[0] : record.aud;
  if (audience !== expected.audience) {
    throw new Error("Sign-in token audience does not match");
  }
  if (expected.nonce && record.nonce !== expected.nonce) {
    throw new Error("Sign-in token nonce does not match");
  }
  const username =
    (typeof record["cognito:username"] === "string" && record["cognito:username"]) ||
    (typeof record.email === "string" && record.email) ||
    (typeof record["username"] === "string" && record["username"]);
  if (!username) {
    throw new Error("Sign-in token is missing a username");
  }
  return {
    exp: record.exp,
    iss: typeof record.iss === "string" ? record.iss : expected.issuer,
    aud: expected.audience,
    nonce: typeof record.nonce === "string" ? record.nonce : undefined,
    email: typeof record.email === "string" ? record.email : undefined,
    username,
  };
}

export function parseCallbackSearch(search: string): { code: string; state: string } {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const error = params.get("error");
  if (error) {
    const description = params.get("error_description")?.trim();
    throw new Error(description || `Sign-in was cancelled (${error})`);
  }
  const code = params.get("code")?.trim() ?? "";
  const state = params.get("state")?.trim() ?? "";
  if (!code || !state) {
    throw new Error("Sign-in did not return an authorization code");
  }
  return { code, state };
}

export function readCognitoSession(): CognitoSession | null {
  try {
    const raw = sessionStorage.getItem(COGNITO_SESSION_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!isCognitoSession(parsed)) {
      sessionStorage.removeItem(COGNITO_SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearCognitoSession(): void {
  try {
    sessionStorage.removeItem(COGNITO_SESSION_KEY);
    sessionStorage.removeItem(PKCE_STATE_KEY);
  } catch {
    // sessionStorage may be blocked.
  }
}

export async function restoreCognitoSession(): Promise<string | null> {
  const config = await loadCognitoConfig();
  const stored = readCognitoSession();
  if (!stored) {
    return null;
  }
  try {
    assertIdToken(stored.idToken, {
      issuer: issuerForUserPool(config.userPoolId),
      audience: config.clientId,
    });
    return stored.username;
  } catch {
    if (!stored.refreshToken) {
      clearCognitoSession();
      return null;
    }
    try {
      const refreshed = await refreshSession(config, stored.refreshToken);
      return refreshed.username;
    } catch (error) {
      console.error("Could not refresh Cognito session", error);
      clearCognitoSession();
      return null;
    }
  }
}

export async function beginHostedLogin(): Promise<void> {
  if (hostedLoginStarted) {
    return;
  }
  hostedLoginStarted = true;
  const config = await loadCognitoConfig();
  const verifier = randomUrlSafe(32);
  const state = randomUrlSafe(16);
  const nonce = randomUrlSafe(16);
  writePkceState({ verifier, state, nonce });
  const challenge = await createCodeChallenge(verifier);
  const url = new URL(`https://${config.authDomain}/oauth2/authorize`);
  url.searchParams.set("client_id", config.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("redirect_uri", config.redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  window.location.assign(url.toString());
}

export function resetHostedLoginFlag(): void {
  hostedLoginStarted = false;
}

export async function completeHostedLogin(search: string): Promise<string> {
  const config = await loadCognitoConfig();
  const { code, state } = parseCallbackSearch(search);
  const pkce = readPkceState();
  if (!pkce || pkce.state !== state) {
    throw new Error("Sign-in state does not match. Try logging in again.");
  }
  const tokens = await exchangeAuthorizationCode(config, code, pkce.verifier);
  const claims = assertIdToken(tokens.idToken, {
    issuer: issuerForUserPool(config.userPoolId),
    audience: config.clientId,
    nonce: pkce.nonce,
  });
  writeCognitoSession({
    idToken: tokens.idToken,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: claims.exp * 1000,
    username: claims.username,
  });
  try {
    sessionStorage.removeItem(PKCE_STATE_KEY);
  } catch {
    // sessionStorage may be blocked.
  }
  return claims.username;
}

export async function beginHostedLogout(): Promise<void> {
  let logoutUrl: string | null = null;
  try {
    const config = await loadCognitoConfig();
    const url = new URL(`https://${config.authDomain}/logout`);
    url.searchParams.set("client_id", config.clientId);
    url.searchParams.set("logout_uri", config.logoutUri);
    logoutUrl = url.toString();
  } catch (error) {
    console.error("Could not build Cognito logout URL", error);
  }
  clearCognitoSession();
  if (logoutUrl) {
    window.location.assign(logoutUrl);
    return;
  }
  window.location.assign("/");
}

async function refreshSession(
  config: CognitoRuntimeConfig,
  refreshToken: string,
): Promise<CognitoSession> {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: config.clientId,
    refresh_token: refreshToken,
  });
  const tokens = await postToken(config, body);
  const claims = assertIdToken(tokens.idToken, {
    issuer: issuerForUserPool(config.userPoolId),
    audience: config.clientId,
  });
  const session: CognitoSession = {
    idToken: tokens.idToken,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken ?? refreshToken,
    expiresAt: claims.exp * 1000,
    username: claims.username,
  };
  writeCognitoSession(session);
  return session;
}

async function exchangeAuthorizationCode(
  config: CognitoRuntimeConfig,
  code: string,
  verifier: string,
): Promise<TokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    client_id: config.clientId,
    code,
    redirect_uri: config.redirectUri,
    code_verifier: verifier,
  });
  return postToken(config, body);
}

interface TokenResponse {
  idToken: string;
  accessToken: string;
  refreshToken: string | null;
}

async function postToken(
  config: CognitoRuntimeConfig,
  body: URLSearchParams,
): Promise<TokenResponse> {
  let response: Response;
  try {
    response = await fetch(`https://${config.authDomain}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Could not reach the login service");
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new Error("Login service returned an invalid response");
  }
  if (!response.ok) {
    throw new Error(tokenErrorMessage(parsed));
  }
  return readTokenResponse(parsed);
}

function tokenErrorMessage(parsed: unknown): string {
  if (typeof parsed !== "object" || parsed === null) {
    return "Could not complete sign-in";
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.error_description === "string" && record.error_description.trim()) {
    return record.error_description;
  }
  if (typeof record.error === "string" && record.error.trim()) {
    return record.error;
  }
  return "Could not complete sign-in";
}

function readTokenResponse(parsed: unknown): TokenResponse {
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("Login service returned an invalid token response");
  }
  const record = parsed as Record<string, unknown>;
  if (typeof record.id_token !== "string" || typeof record.access_token !== "string") {
    throw new Error("Login service did not return tokens");
  }
  return {
    idToken: record.id_token,
    accessToken: record.access_token,
    refreshToken: typeof record.refresh_token === "string" ? record.refresh_token : null,
  };
}

function isCognitoSession(value: unknown): value is CognitoSession {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.idToken === "string" &&
    typeof record.accessToken === "string" &&
    (record.refreshToken === null || typeof record.refreshToken === "string") &&
    typeof record.expiresAt === "number" &&
    typeof record.username === "string"
  );
}

function writeCognitoSession(session: CognitoSession): void {
  sessionStorage.setItem(COGNITO_SESSION_KEY, JSON.stringify(session));
}

function writePkceState(state: PkceState): void {
  sessionStorage.setItem(PKCE_STATE_KEY, JSON.stringify(state));
}

function readPkceState(): PkceState | null {
  try {
    const raw = sessionStorage.getItem(PKCE_STATE_KEY);
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) {
      return null;
    }
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.verifier !== "string" ||
      typeof record.state !== "string" ||
      typeof record.nonce !== "string"
    ) {
      return null;
    }
    return { verifier: record.verifier, state: record.state, nonce: record.nonce };
  } catch {
    return null;
  }
}

function randomUrlSafe(byteLength: number): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

async function sha256Bytes(data: Uint8Array): Promise<Uint8Array> {
  const buffer = new ArrayBuffer(data.byteLength);
  new Uint8Array(buffer).set(data);
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return new Uint8Array(digest);
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/");
  const padLength = (4 - (padded.length % 4)) % 4;
  const binary = atob(`${padded}${"=".repeat(padLength)}`);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}
