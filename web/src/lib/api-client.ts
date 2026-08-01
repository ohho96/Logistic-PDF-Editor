const API_URL = import.meta.env.VITE_API_URL ?? "/api";

export interface ApiClientOptions {
  token: string;
}

async function request<T>(
  path: string,
  options: ApiClientOptions & RequestInit = { token: "" },
): Promise<T> {
  const { token, ...init } = options;
  const headers: Record<string, string> = {
    ...(init.headers as Record<string, string>),
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: "Request failed" }));
    throw new Error((body as { error?: string }).error ?? "Request failed");
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

export function createApiClient(token: string) {
  return {
    listDocuments: () =>
      request<{ items: import("@logistic-pdf/shared-types").DocumentSummary[] }>(
        "/documents",
        { token },
      ),

    getDocument: (id: string) =>
      request<import("@logistic-pdf/shared-types").DocumentDetail>(
        `/documents/${id}`,
        { token },
      ),

    createDocument: (title: string, file?: File) => {
      const formData = new FormData();
      formData.append("title", title);
      if (file) {
        formData.append("file", file);
      }
      return request<import("@logistic-pdf/shared-types").CreateDocumentResponse>(
        "/documents",
        { token, method: "POST", body: formData },
      );
    },

    uploadVersion: (documentId: string, file?: File) => {
      const formData = new FormData();
      if (file) {
        formData.append("file", file);
      }
      return request<import("@logistic-pdf/shared-types").UploadVersionResponse>(
        `/documents/${documentId}/versions`,
        { token, method: "POST", body: formData },
      );
    },

    listVersions: (documentId: string) =>
      request<{ items: import("@logistic-pdf/shared-types").DocumentVersion[] }>(
        `/documents/${documentId}/versions`,
        { token },
      ),

    getAuditLog: (documentId: string) =>
      request<{ items: import("@logistic-pdf/shared-types").AuditLogEntry[] }>(
        `/documents/${documentId}/audit`,
        { token },
      ),

    shareDocument: (documentId: string, userId: string, role: import("@logistic-pdf/shared-types").UserRole) =>
      request<import("@logistic-pdf/shared-types").ShareDocumentResponse>(
        `/documents/${documentId}/share`,
        {
          token,
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId, role }),
        },
      ),

    getWsToken: (documentId: string) =>
      request<import("@logistic-pdf/shared-types").WsTokenResponse>(
        `/ws-token?documentId=${encodeURIComponent(documentId)}`,
        { token },
      ),
  };
}

export async function fetchDevToken(
  userId = "dev-user-1",
  role: import("@logistic-pdf/shared-types").UserRole = "dispatcher",
): Promise<string> {
  // When API_URL is "/api" (Vite proxy), hit "/dev/token" on the same origin.
  // When API_URL is absolute (e.g. http://localhost:3001/api), strip the /api suffix.
  const baseUrl = API_URL.endsWith("/api")
    ? API_URL.slice(0, -"/api".length)
    : API_URL.replace(/\/api\/?$/, "");
  const response = await fetch(
    `${baseUrl}/dev/token?userId=${encodeURIComponent(userId)}&role=${role}&email=${encodeURIComponent(`${userId}@example.com`)}`,
  );

  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: "Dev token request failed" }));
    throw new Error((body as { error?: string }).error ?? "Dev token request failed");
  }

  const data = (await response.json()) as { token?: string };
  if (typeof data.token !== "string" || data.token.length === 0) {
    throw new Error("Dev token response missing token");
  }

  return data.token;
}
