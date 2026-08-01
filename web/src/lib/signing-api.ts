import type {
  CreateDriverRequest,
  CreateSigningRequestBody,
  CreateSigningRequestResponse,
  CreateSigningScriptBody,
  Driver,
  DriverLookupRequest,
  DriverLookupResponse,
  PublicSigningSession,
  SignatureAsset,
  SigningRequest,
  SigningScript,
  SubmitSigningRequestBody,
  SubmitSigningResponse,
  UpdateSigningScriptBody,
} from "@logistic-pdf/shared-types";

const API_URL = import.meta.env.VITE_API_URL ?? "/api";

async function request<T>(
  path: string,
  init: RequestInit & { token?: string } = {},
): Promise<T> {
  const { token, ...rest } = init;
  const headers: Record<string, string> = {
    ...(rest.headers as Record<string, string> | undefined),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (rest.body && !(rest.body instanceof FormData) && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...rest,
    headers,
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: "Request failed" }));
    throw new Error((body as { error?: string }).error ?? "Request failed");
  }

  return response.json() as Promise<T>;
}

export function createSigningApi(token: string) {
  return {
    listDrivers: () => request<{ items: Driver[] }>("/drivers", { token }),

    createDriver: (body: CreateDriverRequest) =>
      request<Driver>("/drivers", {
        token,
        method: "POST",
        body: JSON.stringify(body),
      }),

    getDriver: (driverId: string) =>
      request<{ driver: Driver; assets: SignatureAsset[] }>(`/drivers/${driverId}`, {
        token,
      }),

    listSigningScripts: () =>
      request<{ items: SigningScript[] }>("/signing-scripts", { token }),

    createSigningScript: (body: CreateSigningScriptBody) =>
      request<SigningScript>("/signing-scripts", {
        token,
        method: "POST",
        body: JSON.stringify(body),
      }),

    updateSigningScript: (scriptId: string, body: UpdateSigningScriptBody) =>
      request<SigningScript>(`/signing-scripts/${scriptId}`, {
        token,
        method: "PUT",
        body: JSON.stringify(body),
      }),

    deleteSigningScript: async (scriptId: string) => {
      const response = await fetch(
        `${API_URL}/signing-scripts/${encodeURIComponent(scriptId)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!response.ok && response.status !== 204) {
        const body = await response.json().catch(() => ({ error: "Request failed" }));
        throw new Error((body as { error?: string }).error ?? "Request failed");
      }
    },

    listSigningRequests: (documentId: string) =>
      request<{ items: SigningRequest[] }>(`/documents/${documentId}/signing-requests`, {
        token,
      }),

    createSigningRequest: (documentId: string, body: CreateSigningRequestBody) =>
      request<CreateSigningRequestResponse & { request: SigningRequest }>(
        `/documents/${documentId}/signing-requests`,
        {
          token,
          method: "POST",
          body: JSON.stringify(body),
        },
      ),

    getSigningMedia: (documentId: string) =>
      request<{ downloadUrl: string; title: string; documentId: string }>(
        `/documents/${documentId}/signing-media`,
        { token },
      ),
  };
}

export const publicSigningApi = {
  getSession: (token: string) =>
    request<PublicSigningSession>(`/public/signing/${encodeURIComponent(token)}`),

  lookupDriver: (token: string, body: DriverLookupRequest) =>
    request<DriverLookupResponse>(
      `/public/signing/${encodeURIComponent(token)}/lookup-driver`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),

  submit: (token: string, body: SubmitSigningRequestBody) =>
    request<SubmitSigningResponse>(
      `/public/signing/${encodeURIComponent(token)}/submit`,
      {
        method: "POST",
        body: JSON.stringify(body),
      },
    ),
};
