import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { createApiClient } from "../lib/api-client";
import { InviteDriverModal } from "../components/InviteDriverModal";

export function DocumentListPage() {
  const { token, isAuthenticated, login, role, logout } = useAuth();
  const queryClient = useQueryClient();
  const api = createApiClient(token);
  const [inviteDoc, setInviteDoc] = useState<{ id: string; title: string } | null>(null);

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
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">Documents</h1>
          <p className="text-sm text-gray-500 capitalize">{role}</p>
        </div>
        <div className="flex gap-2">
          {role === "dispatcher" && (
            <Link
              to="/drivers"
              className="rounded border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
            >
              Drivers
            </Link>
          )}
          <button
            type="button"
            onClick={() => createMutation.mutate(`BOL-${Date.now()}`)}
            disabled={createMutation.isPending}
            className="rounded bg-logistics-500 px-4 py-2 text-sm text-white hover:bg-logistics-600 disabled:opacity-50"
          >
            New Document
          </button>
          <button
            type="button"
            onClick={logout}
            className="rounded border border-gray-300 px-4 py-2 text-sm text-gray-700 hover:bg-gray-50"
          >
            Logout
          </button>
        </div>
      </div>

      {isLoading && <p className="text-gray-500">Loading...</p>}
      {error && <p className="text-red-600">{(error as Error).message}</p>}

      <div className="space-y-2">
        {(data?.items ?? []).map((doc) => (
          <div
            key={doc.documentId}
            className="flex items-center justify-between rounded-lg border border-gray-200 bg-white p-4 shadow-sm"
          >
            <div>
              <h2 className="font-semibold">{doc.title}</h2>
              <p className="text-sm text-gray-500">
                Status: {doc.status} · Updated {new Date(doc.updatedAt).toLocaleDateString()}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {role === "dispatcher" && (
                <button
                  type="button"
                  onClick={() => setInviteDoc({ id: doc.documentId, title: doc.title })}
                  className="rounded bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700"
                >
                  Send to driver
                </button>
              )}
              <Link
                to={`/documents/${doc.documentId}/edit`}
                className="rounded bg-logistics-100 px-3 py-1.5 text-xs font-medium text-logistics-700 hover:bg-logistics-200"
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

      {inviteDoc && (
        <InviteDriverModal
          documentId={inviteDoc.id}
          documentTitle={inviteDoc.title}
          token={token}
          onClose={() => setInviteDoc(null)}
        />
      )}
    </div>
  );
}
