export interface CognitoRuntimeConfig {
  userPoolId: string;
  clientId: string;
  authDomain: string;
  redirectUri: string;
  logoutUri: string;
}

let cachedConfig: CognitoRuntimeConfig | null = null;

export function isAuthEnabled(): boolean {
  if (import.meta.env.DEV) {
    return false;
  }
  return import.meta.env.VITE_DISABLE_AUTH !== "true";
}

function isCognitoRuntimeConfig(value: unknown): value is CognitoRuntimeConfig {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record.userPoolId === "string" &&
    record.userPoolId.length > 0 &&
    typeof record.clientId === "string" &&
    record.clientId.length > 0 &&
    typeof record.authDomain === "string" &&
    record.authDomain.length > 0 &&
    typeof record.redirectUri === "string" &&
    record.redirectUri.length > 0 &&
    typeof record.logoutUri === "string" &&
    record.logoutUri.length > 0
  );
}

export async function loadCognitoConfig(): Promise<CognitoRuntimeConfig> {
  if (cachedConfig) {
    return cachedConfig;
  }

  let response: Response;
  try {
    response = await fetch("/config.json", { cache: "no-store" });
  } catch (error) {
    throw new Error(
      error instanceof Error ? error.message : "Could not load login settings",
    );
  }
  if (!response.ok) {
    throw new Error("Login settings are missing. Deploy the PDF site with Cognito config.json.");
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new Error("Login settings are invalid JSON");
  }
  if (!isCognitoRuntimeConfig(parsed)) {
    throw new Error("Login settings are incomplete");
  }

  cachedConfig = parsed;
  return parsed;
}

export function resetCognitoConfigCache(): void {
  cachedConfig = null;
}

export function issuerForUserPool(userPoolId: string): string {
  const region = userPoolId.split("_")[0];
  if (!region) {
    throw new Error("Invalid user pool id");
  }
  return `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
}
