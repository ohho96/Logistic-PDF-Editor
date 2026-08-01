import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { createApiClient } from "../lib/api-client";

export function DocumentListPage() {
  const { token, isAuthenticated, login } = useAuth();
  const queryClient = useQueryClient();
  const api = createApiClient(token);

  const { data, isLoading, error } = useQuery({
    queryKey: ["documents", token],
    queryFn: () => api.listDocuments(),
    enabled: isAuthenticated,
  });

  const createMutation = useMutation({
    mutationFn: (title: string) => api.createDocument(title),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["documents"] });
    },
  });

  if (!isAuthenticated) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4">
        <h1 className="text-3xl font-bold text-logistics-700">Logistic PDF Editor</h1>
        <p className="text-gray-600">Real-time collaborative PDF editing for logistics operations</p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void login("dispatcher-1", "dispatcher")}
            className="rounded bg-logistics-500 px-4 py-2 text-white hover:bg-logistics-600"
          >
            Login as Dispatcher
          </button>
          <button
            type="button"
            onClick={() => void login("terminal-1", "terminal")}
            className="rounded bg-gray-600 px-4 py-2 text-white hover:bg-gray-700"
          >
            Login as Terminal
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl p-8">
      <div className="mb-6 flex items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Documents</h1>
        <div className="flex items-center gap-2">
          <Link
            to="/drivers"
            className="rounded border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
          >
            Drivers
          </Link>
          <button
            type="button"
            onClick={() => createMutation.mutate(`BOL-${Date.now()}`)}
            disabled={createMutation.isPending}
            className="rounded bg-logistics-500 px-4 py-2 text-sm text-white hover:bg-logistics-600 disabled:opacity-50"
          >
            New Document
          </button>
        </div>
      </div>

      {isLoading && <p className="text-gray-500">Loading...</p>}
      {error && <p className="text-red-600">{(error as Error).message}</p>}

      <div className="space-y-2">
        {(data?.items ?? []).map((doc) => (
          <div
            key={doc.documentId}
            className="rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-semibold">{doc.title}</h2>
                <p className="text-sm text-gray-500">
                  Status: {doc.status} · Updated {new Date(doc.updatedAt).toLocaleDateString()}
                </p>
                <div className="mt-2 flex gap-3 text-xs">
                  <Link
                    to={`/documents/${doc.documentId}/edit`}
                    className="font-medium text-logistics-600 hover:underline"
                  >
                    Edit
                  </Link>
                  <Link
                    to={`/documents/${doc.documentId}/signing`}
                    className="font-medium text-amber-700 hover:underline"
                  >
                    Driver sign link
                  </Link>
                </div>
              </div>
              <Link
                to={`/documents/${doc.documentId}/edit`}
                className="rounded bg-logistics-100 px-2 py-1 text-xs font-medium text-logistics-700"
              >
                Open
              </Link>
            </div>
          </div>
        ))}

        {(data?.items ?? []).length === 0 && !isLoading && (
          <p className="text-center text-gray-500">No documents yet. Create one to get started.</p>
        )}
      </div>
    </div>
  );
}
