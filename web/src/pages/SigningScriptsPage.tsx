import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CellComponent, ColumnDefinition } from "tabulator-tables";
import type {
  SigningScript,
  SigningScriptStepAction,
} from "@logistic-pdf/shared-types";
import { useAuth } from "../context/AuthContext";
import { createSigningApi } from "../lib/signing-api";
import { DataTable } from "../components/DataTable";

type ScriptRow = SigningScript & Record<string, unknown>;

interface DraftStep {
  localId: string;
  title: string;
  body: string;
  action: SigningScriptStepAction;
  fieldLabel: string;
}

const EMPTY_STEP = (): DraftStep => ({
  localId: crypto.randomUUID(),
  title: "",
  body: "",
  action: "signature",
  fieldLabel: "Driver signature",
});

export function SigningScriptsPage() {
  const { token, isAuthenticated, login } = useAuth();
  const api = createSigningApi(token);
  const queryClient = useQueryClient();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [steps, setSteps] = useState<DraftStep[]>([EMPTY_STEP()]);

  const { data, isLoading, error } = useQuery({
    queryKey: ["signing-scripts", token],
    queryFn: () => api.listSigningScripts(),
    enabled: isAuthenticated,
  });

  const saveMutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name,
        description,
        steps: steps.map((step) => ({
          title: step.title,
          body: step.body,
          action: step.action,
          fieldLabel: step.action === "read" ? undefined : step.fieldLabel,
        })),
      };
      if (editingId) {
        return api.updateSigningScript(editingId, payload);
      }
      return api.createSigningScript(payload);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["signing-scripts"] });
      resetForm();
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (scriptId: string) => api.deleteSigningScript(scriptId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["signing-scripts"] });
      if (editingId) {
        resetForm();
      }
    },
  });

  const rows = useMemo<ScriptRow[]>(
    () => (data?.items ?? []).map((script) => ({ ...script })),
    [data?.items],
  );

  const columns = useMemo<ColumnDefinition[]>(
    () => [
      {
        title: "Name",
        field: "name",
        headerFilter: "input",
        minWidth: 160,
      },
      {
        title: "Steps",
        field: "steps",
        width: 80,
        hozAlign: "center",
        formatter: (cell: CellComponent) => {
          const value = cell.getValue();
          return Array.isArray(value) ? String(value.length) : "0";
        },
      },
      {
        title: "Updated",
        field: "updatedAt",
        width: 170,
        formatter: (cell: CellComponent) => {
          const raw = cell.getValue();
          return typeof raw === "string" ? new Date(raw).toLocaleString() : "";
        },
      },
      {
        title: "Actions",
        field: "scriptId",
        headerSort: false,
        width: 150,
        formatter: () =>
          `<button type="button" class="script-edit text-amber-700 underline mr-3">Edit</button>` +
          `<button type="button" class="script-delete text-red-600 underline">Delete</button>`,
        cellClick: (event, cell) => {
          const target = event.target as HTMLElement | null;
          const row = cell.getRow().getData() as ScriptRow;
          if (target?.classList.contains("script-edit")) {
            loadScript(row);
            return;
          }
          if (target?.classList.contains("script-delete")) {
            if (window.confirm(`Delete script “${row.name}”?`)) {
              deleteMutation.mutate(row.scriptId);
            }
          }
        },
      },
    ],
    [deleteMutation],
  );

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setDescription("");
    setSteps([EMPTY_STEP()]);
  };

  const loadScript = (script: SigningScript) => {
    setEditingId(script.scriptId);
    setName(script.name);
    setDescription(script.description);
    setSteps(
      script.steps
        .slice()
        .sort((a, b) => a.order - b.order)
        .map((step) => ({
          localId: step.stepId,
          title: step.title,
          body: step.body,
          action: step.action,
          fieldLabel:
            step.fieldLabel ||
            (step.action === "initials" ? "Driver initials" : "Driver signature"),
        })),
    );
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    saveMutation.mutate();
  };

  if (!isAuthenticated) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4">
        <p className="text-slate-600">Sign in to manage signing scripts.</p>
        <button
          type="button"
          onClick={() => void login("dispatcher-1", "dispatcher")}
          className="rounded bg-logistics-500 px-4 py-2 text-white"
        >
          Sign in
        </button>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-6xl p-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="mb-1 flex items-center gap-3 text-sm">
            <Link to="/documents" className="text-logistics-600 hover:underline">
              ← Documents
            </Link>
            <Link to="/drivers" className="text-slate-500 hover:underline">
              Drivers
            </Link>
          </div>
          <h1 className="text-2xl font-bold">Signing scripts</h1>
          <p className="text-sm text-slate-500">
            Write step-by-step explanations so drivers understand what they are
            reading, initialing, and signing.
          </p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
        <section className="rounded-2xl border border-slate-200 bg-white p-3">
          {isLoading && <p className="p-3 text-slate-500">Loading scripts…</p>}
          {error && (
            <p className="p-3 text-red-600">{(error as Error).message}</p>
          )}
          <DataTable
            data={rows}
            columns={columns}
            emptyText="No scripts yet. Create one to guide drivers."
            options={{
              height: "420px",
              paginationSize: 10,
            }}
            onRowClick={(row) => loadScript(row as ScriptRow)}
          />
        </section>

        <form
          onSubmit={onSubmit}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5"
        >
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-amber-700">
              {editingId ? "Edit script" : "New script"}
            </p>
            <h2 className="text-lg font-semibold text-slate-900">
              {editingId ? "Update walkthrough" : "Create walkthrough"}
            </h2>
          </div>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">Name</span>
            <input
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="BOL acknowledgment"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 outline-none ring-amber-500 focus:ring-2"
            />
          </label>

          <label className="block text-sm">
            <span className="mb-1 block font-medium text-slate-700">
              Description
            </span>
            <textarea
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              rows={2}
              placeholder="Used when dispatchers attach this guide to a driver link."
              className="w-full rounded-xl border border-slate-200 px-3 py-2 outline-none ring-amber-500 focus:ring-2"
            />
          </label>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-slate-700">
                Steps ({steps.length})
              </p>
              <button
                type="button"
                onClick={() => setSteps((prev) => [...prev, EMPTY_STEP()])}
                className="text-sm font-semibold text-amber-700"
              >
                + Add step
              </button>
            </div>

            {steps.map((step, index) => (
              <div
                key={step.localId}
                className="space-y-2 rounded-xl border border-slate-100 bg-slate-50 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Step {index + 1}
                  </p>
                  <button
                    type="button"
                    disabled={steps.length <= 1}
                    onClick={() =>
                      setSteps((prev) =>
                        prev.filter((item) => item.localId !== step.localId),
                      )
                    }
                    className="text-xs text-red-600 disabled:opacity-30"
                  >
                    Remove
                  </button>
                </div>

                <label className="block text-sm">
                  <span className="mb-1 block text-slate-600">Title</span>
                  <input
                    required
                    value={step.title}
                    onChange={(event) =>
                      setSteps((prev) =>
                        prev.map((item) =>
                          item.localId === step.localId
                            ? { ...item, title: event.target.value }
                            : item,
                        ),
                      )
                    }
                    placeholder="Confirm delivery terms"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                  />
                </label>

                <label className="block text-sm">
                  <span className="mb-1 block text-slate-600">
                    What the driver should understand
                  </span>
                  <textarea
                    required
                    value={step.body}
                    onChange={(event) =>
                      setSteps((prev) =>
                        prev.map((item) =>
                          item.localId === step.localId
                            ? { ...item, body: event.target.value }
                            : item,
                        ),
                      )
                    }
                    rows={3}
                    placeholder="You are confirming the count, seal number, and delivery appointment on this BOL."
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                  />
                </label>

                <div className="grid gap-2 sm:grid-cols-2">
                  <label className="block text-sm">
                    <span className="mb-1 block text-slate-600">Action</span>
                    <select
                      value={step.action}
                      onChange={(event) => {
                        const action = event.target.value as SigningScriptStepAction;
                        setSteps((prev) =>
                          prev.map((item) =>
                            item.localId === step.localId
                              ? {
                                  ...item,
                                  action,
                                  fieldLabel:
                                    action === "initials"
                                      ? "Driver initials"
                                      : action === "signature"
                                        ? "Driver signature"
                                        : "",
                                }
                              : item,
                          ),
                        );
                      }}
                      className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                    >
                      <option value="read">Read & acknowledge</option>
                      <option value="initials">Initials</option>
                      <option value="signature">Signature</option>
                    </select>
                  </label>

                  {step.action !== "read" && (
                    <label className="block text-sm">
                      <span className="mb-1 block text-slate-600">
                        Field label
                      </span>
                      <input
                        value={step.fieldLabel}
                        onChange={(event) =>
                          setSteps((prev) =>
                            prev.map((item) =>
                              item.localId === step.localId
                                ? { ...item, fieldLabel: event.target.value }
                                : item,
                            ),
                          )
                        }
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2"
                      />
                    </label>
                  )}
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() =>
                      setSteps((prev) => {
                        const next = [...prev];
                        const current = next[index];
                        const previous = next[index - 1];
                        if (!current || !previous) {
                          return prev;
                        }
                        next[index - 1] = current;
                        next[index] = previous;
                        return next;
                      })
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs disabled:opacity-30"
                  >
                    Move up
                  </button>
                  <button
                    type="button"
                    disabled={index === steps.length - 1}
                    onClick={() =>
                      setSteps((prev) => {
                        const next = [...prev];
                        const current = next[index];
                        const following = next[index + 1];
                        if (!current || !following) {
                          return prev;
                        }
                        next[index + 1] = current;
                        next[index] = following;
                        return next;
                      })
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs disabled:opacity-30"
                  >
                    Move down
                  </button>
                </div>
              </div>
            ))}
          </div>

          {saveMutation.error && (
            <p className="text-sm text-red-600">
              {(saveMutation.error as Error).message}
            </p>
          )}

          <div className="flex gap-2">
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-700"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="flex-1 rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40"
            >
              {editingId ? "Save script" : "Create script"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
