import { useParams, Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { createApiClient } from "../lib/api-client";
import { ROLE_PERMISSIONS } from "@logistic-pdf/shared-types";

export function DocumentVersionsPage() {
  const { id } = useParams<{ id: string }>();
  const { token, role } = useAuth();
  const api = createApiClient(token);
  const queryClient = useQueryClient();

  const { data: versions } = useQuery({
    queryKey: ["versions", id, token],
    queryFn: () => api.listVersions(id!),
    enabled: Boolean(id),
  });

  const { data: auditLog } = useQuery({
    queryKey: ["audit", id, token],
    queryFn: () => api.getAuditLog(id!),
    enabled: Boolean(id),
  });

  const uploadMutation = useMutation({
    mutationFn: () => api.uploadVersion(id!),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["versions"] });
      void queryClient.invalidateQueries({ queryKey: ["audit"] });
    },
  });

  const canUpload = ROLE_PERMISSIONS[role].canUploadVersion;

  return (
    <div className="mx-auto max-w-3xl p-8">
      <Link
        to={`/documents/${id}/edit`}
        className="mb-4 inline-block text-sm text-logistics-500 hover:underline"
      >
        ← Back to Editor
      </Link>

      <h1 className="mb-6 text-2xl font-bold">Document History</h1>

      <section className="mb-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Versions</h2>
          {canUpload && (
            <button
              type="button"
              onClick={() => uploadMutation.mutate()}
              disabled={uploadMutation.isPending}
              className="rounded bg-logistics-500 px-3 py-1.5 text-sm text-white hover:bg-logistics-600 disabled:opacity-50"
            >
              Upload New Version
            </button>
          )}
        </div>

        <div className="space-y-2">
          {(versions?.items ?? []).map((version) => (
            <div
              key={version.versionId}
              className="rounded border border-gray-200 bg-white p-3 text-sm"
            >
              <p className="font-medium">{version.versionId.slice(0, 8)}...</p>
              <p className="text-gray-500">
                Uploaded by {version.uploadedBy} on{" "}
                {new Date(version.uploadedAt).toLocaleString()}
              </p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-lg font-semibold">Audit Trail</h2>
        <div className="space-y-1">
          {(auditLog?.items ?? []).map((entry) => (
            <div
              key={entry.auditId}
              className="flex items-center gap-3 rounded border border-gray-100 bg-white px-3 py-2 text-sm"
            >
              <span className="rounded bg-gray-100 px-2 py-0.5 font-mono text-xs">
                {entry.action}
              </span>
              <span className="text-gray-600">{entry.userId}</span>
              <span className="ml-auto text-gray-400">
                {new Date(entry.timestamp).toLocaleString()}
              </span>
            </div>
          ))}

          {(auditLog?.items ?? []).length === 0 && (
            <p className="text-gray-500">No audit events yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}
