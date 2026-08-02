export interface RuntimeConfig {
  wsUrl?: string;
  apiUrl?: string;
}

let cached: RuntimeConfig | null = null;

export async function loadRuntimeConfig(): Promise<RuntimeConfig> {
  if (cached) {
    return cached;
  }

  if (import.meta.env.VITE_WS_URL) {
    cached = {};
    return cached;
  }

  try {
    const response = await fetch("/config.json", { cache: "no-store" });
    if (response.ok) {
      cached = (await response.json()) as RuntimeConfig;
      return cached;
    }
  } catch {
    // Local dev without config.json
  }

  cached = {};
  return cached;
}

export function getWsUrl(fallback?: string): string {
  return import.meta.env.VITE_WS_URL ?? cached?.wsUrl ?? fallback ?? "ws://localhost:8080";
}
