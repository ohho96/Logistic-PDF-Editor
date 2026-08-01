import { useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import type { CellComponent, ColumnDefinition } from "tabulator-tables";
import type { DocumentSummary } from "@logistic-pdf/shared-types";
import { useAuth } from "../context/AuthContext";
import { createApiClient } from "../lib/api-client";
import { DataTable } from "../components/DataTable";

type DocumentRow = DocumentSummary & Record<string, unknown>;

export function DocumentListPage() {
  const { token, isAuthenticated, login } = useAuth();
  const queryClient = useQueryClient();
  const api = createApiClient(token);
  const navigate = useNavigate();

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

  const rows = useMemo<DocumentRow[]>(
    () => (data?.items ?? []).map((doc) => ({ ...doc })),
    [data?.items],
  );

  const columns = useMemo<ColumnDefinition[]>(
    () => [
      {
        title: "Title",
        field: "title",
        headerFilter: "input",
        minWidth: 180,
      },
      {
        title: "Status",
        field: "status",
        headerFilter: "list",
        headerFilterParams: {
          values: { draft: "Draft", in_transit: "In transit", delivered: "Delivered" },
          clearable: true,
        },
        width: 130,
        formatter: (cell: CellComponent) => {
          const status = String(cell.getValue() ?? "");
          return status.replaceAll("_", " ");
        },
      },
      {
        title: "Updated",
        field: "updatedAt",
        width: 140,
        sorter: "datetime",
        formatter: (cell: CellComponent) => {
          const raw = cell.getValue();
          if (typeof raw !== "string") {
            return "";
          }
          return new Date(raw).toLocaleDateString();
        },
      },
      {
        title: "Actions",
        field: "documentId",
        headerSort: false,
        width: 220,
        formatter: (cell: CellComponent) => {
          const id = String(cell.getValue() ?? "");
          return `
            <div class="flex gap-2 text-xs">
              <a class="font-semibold text-blue-700 underline" href="/documents/${id}/edit">Edit</a>
              <a class="font-semibold text-amber-700 underline" href="/documents/${id}/signing">Driver sign</a>
            </div>
          `;
        },
      },
    ],
    [],
  );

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
    <div className="mx-auto max-w-6xl p-8">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Documents</h1>
          <p className="text-sm text-slate-500">
            Sort and filter paperwork. Double-click a row to open the editor.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            to="/signing-scripts"
            className="rounded border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"
          >
            Scripts
          </Link>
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

      {isLoading && <p className="mb-3 text-gray-500">Loading...</p>}
      {error && <p className="mb-3 text-red-600">{(error as Error).message}</p>}

      <div className="rounded-2xl border border-slate-200 bg-white p-3">
        <DataTable
          data={rows}
          columns={columns}
          emptyText="No documents yet. Create one to get started."
          events={{
            rowDblClick: (_event, row) => {
              const doc = row.getData() as DocumentRow;
              void navigate(`/documents/${doc.documentId}/edit`);
            },
          }}
        />
      </div>
    </div>
  );
}
