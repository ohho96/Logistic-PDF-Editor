import { useMemo, useRef, useState, type MouseEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CellComponent, ColumnDefinition } from "tabulator-tables";
import type {
  PdfRect,
  SigningFieldKind,
  SigningRequest,
  SigningScript,
} from "@logistic-pdf/shared-types";
import { useAuth } from "../context/AuthContext";
import { createApiClient } from "../lib/api-client";
import { createSigningApi } from "../lib/signing-api";
import { loadPdfDocument, renderPageToCanvas } from "../lib/pdf-loader";
import { DataTable } from "../components/DataTable";

type SigningRequestRow = SigningRequest & Record<string, unknown>;

interface DraftField {
  localId: string;
  kind: SigningFieldKind;
  page: number;
  rect: PdfRect;
  label: string;
  instruction: string;
  scriptStepId?: string;
}

export function SigningSetupPage() {
  const { id } = useParams<{ id: string }>();
  const { token, isAuthenticated } = useAuth();
  const api = createApiClient(token);
  const signingApi = createSigningApi(token);
  const queryClient = useQueryClient();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [scale] = useState(1.25);
  const [activeKind, setActiveKind] = useState<SigningFieldKind>("signature");
  const [selectedScriptId, setSelectedScriptId] = useState("");
  const [activeScriptStepId, setActiveScriptStepId] = useState<string | null>(null);
  const [fields, setFields] = useState<DraftField[]>([]);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);
  const [createdLink, setCreatedLink] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState<string | null>(null);

  const { data: document } = useQuery({
    queryKey: ["document", id, token],
    queryFn: () => api.getDocument(id!),
    enabled: Boolean(id) && isAuthenticated,
  });

  const { data: existingRequests } = useQuery({
    queryKey: ["signing-requests", id, token],
    queryFn: () => signingApi.listSigningRequests(id!),
    enabled: Boolean(id) && isAuthenticated,
  });

  const { data: scriptsData } = useQuery({
    queryKey: ["signing-scripts", token],
    queryFn: () => signingApi.listSigningScripts(),
    enabled: isAuthenticated,
  });

  const { data: media } = useQuery({
    queryKey: ["signing-media", id, token],
    queryFn: () => signingApi.getSigningMedia(id!),
    enabled: Boolean(id) && isAuthenticated,
  });

  useQuery({
    queryKey: ["signing-pdf-render", media?.downloadUrl, page, scale],
    queryFn: async () => {
      if (!media?.downloadUrl || !canvasRef.current) {
        return null;
      }
      try {
        const pdf = await loadPdfDocument(media.downloadUrl);
        setTotalPages(pdf.numPages);
        await renderPageToCanvas(pdf, page, canvasRef.current, scale);
        setPdfError(null);
        return true;
      } catch (err) {
        setPdfError(err instanceof Error ? err.message : "Unable to load PDF");
        return null;
      }
    },
    enabled: Boolean(media?.downloadUrl),
  });

  const selectedScript: SigningScript | null = useMemo(() => {
    if (!selectedScriptId) {
      return null;
    }
    return scriptsData?.items.find((script) => script.scriptId === selectedScriptId) ?? null;
  }, [scriptsData?.items, selectedScriptId]);

  const markSteps = useMemo(
    () =>
      (selectedScript?.steps ?? [])
        .filter((step) => step.action === "signature" || step.action === "initials")
        .sort((a, b) => a.order - b.order),
    [selectedScript],
  );

  const createMutation = useMutation({
    mutationFn: () =>
      signingApi.createSigningRequest(id!, {
        title: `${document?.title ?? "Document"} — driver signing`,
        scriptId: selectedScriptId || undefined,
        fields: fields.map((field, index) => ({
          kind: field.kind,
          page: field.page,
          rect: field.rect,
          label: field.label,
          instruction: field.instruction,
          order: index + 1,
          scriptStepId: field.scriptStepId,
          required: true,
        })),
      }),
    onSuccess: (result) => {
      const absolute = `${window.location.origin}${result.publicUrlPath}`;
      setCreatedLink(absolute);
      void queryClient.invalidateQueries({ queryKey: ["signing-requests", id] });
    },
  });

  const pageFields = useMemo(
    () => fields.filter((field) => field.page === page),
    [fields, page],
  );

  const requestRows = useMemo<SigningRequestRow[]>(
    () => (existingRequests?.items ?? []).map((request) => ({ ...request })),
    [existingRequests?.items],
  );

  const requestColumns = useMemo<ColumnDefinition[]>(
    () => [
      {
        title: "Status",
        field: "status",
        width: 110,
        headerFilter: "list",
        headerFilterParams: {
          values: {
            pending: "pending",
            in_progress: "in_progress",
            completed: "completed",
            expired: "expired",
          },
          clearable: true,
        },
      },
      {
        title: "Script",
        field: "scriptName",
        width: 120,
        formatter: (cell: CellComponent) => String(cell.getValue() ?? "—"),
      },
      {
        title: "Fields",
        field: "fields",
        width: 80,
        hozAlign: "center",
        formatter: (cell: CellComponent) => {
          const value = cell.getValue();
          return Array.isArray(value) ? String(value.length) : "0";
        },
      },
      {
        title: "Created",
        field: "createdAt",
        formatter: (cell: CellComponent) => {
          const raw = cell.getValue();
          return typeof raw === "string" ? new Date(raw).toLocaleString() : "";
        },
      },
      {
        title: "Link",
        field: "publicToken",
        headerSort: false,
        formatter: (cell: CellComponent) => {
          const tokenValue = String(cell.getValue() ?? "");
          const href = `/sign/${tokenValue}`;
          return `<a class="text-amber-700 underline" href="${href}" target="_blank" rel="noreferrer">Open</a>`;
        },
      },
    ],
    [],
  );

  if (!isAuthenticated || !id) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-slate-500">Sign in as a dispatcher to create signing links.</p>
      </div>
    );
  }

  const getPdfCoords = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left) / scale,
      y: (clientY - rect.top) / scale,
    };
  };

  const onMouseDown = (event: MouseEvent) => {
    const coords = getPdfCoords(event.clientX, event.clientY);
    if (!coords) {
      return;
    }
    setDragStart(coords);
  };

  const onMouseUp = (event: MouseEvent) => {
    if (!dragStart) {
      return;
    }
    const coords = getPdfCoords(event.clientX, event.clientY);
    setDragStart(null);
    if (!coords) {
      return;
    }

    const rect: PdfRect = {
      x: Math.min(dragStart.x, coords.x),
      y: Math.min(dragStart.y, coords.y),
      width: Math.max(80, Math.abs(coords.x - dragStart.x)),
      height: Math.max(36, Math.abs(coords.y - dragStart.y)),
    };

    const activeStep =
      markSteps.find((step) => step.stepId === activeScriptStepId) ??
      markSteps.find(
        (step) =>
          step.action === activeKind &&
          !fields.some((field) => field.scriptStepId === step.stepId),
      );

    const kind = (activeStep?.action as SigningFieldKind | undefined) ?? activeKind;

    setFields((prev) => {
      const nextFields: DraftField[] = [
        ...prev,
        {
          localId: crypto.randomUUID(),
          kind,
          page,
          rect,
          label:
            activeStep?.fieldLabel ||
            (kind === "initials" ? "Driver initials" : "Driver signature"),
          instruction: activeStep?.body || "",
          scriptStepId: activeStep?.stepId,
        },
      ];

      if (activeStep) {
        const remaining = markSteps.find(
          (step) =>
            step.stepId !== activeStep.stepId &&
            !nextFields.some((field) => field.scriptStepId === step.stepId),
        );
        setActiveScriptStepId(remaining?.stepId ?? null);
        if (remaining?.action === "signature" || remaining?.action === "initials") {
          setActiveKind(remaining.action);
        }
      }

      return nextFields;
    });
  };

  const onSelectScript = (scriptId: string) => {
    setSelectedScriptId(scriptId);
    setFields([]);
    setCreatedLink(null);
    const script = scriptsData?.items.find((item) => item.scriptId === scriptId);
    const firstMark = script?.steps.find(
      (step) => step.action === "signature" || step.action === "initials",
    );
    setActiveScriptStepId(firstMark?.stepId ?? null);
    if (firstMark?.action === "signature" || firstMark?.action === "initials") {
      setActiveKind(firstMark.action);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100">
      <div className="border-b bg-white px-4 py-3">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-3">
          <Link to={`/documents/${id}/edit`} className="text-sm text-logistics-600 hover:underline">
            ← Editor
          </Link>
          <h1 className="text-lg font-semibold">{document?.title ?? "Signing setup"}</h1>
          <span className="text-sm text-slate-500">
            Attach a script, place marks, send the driver link
          </span>
          <Link
            to="/signing-scripts"
            className="ml-auto text-sm font-medium text-amber-700 hover:underline"
          >
            Manage scripts
          </Link>
        </div>
      </div>

      <div className="mx-auto grid max-w-6xl gap-6 p-4 lg:grid-cols-[300px_1fr]">
        <aside className="space-y-4">
          <div className="rounded-2xl bg-white p-4 shadow-sm">
            <p className="mb-2 text-sm font-medium text-slate-700">Signing script</p>
            <select
              value={selectedScriptId}
              onChange={(event) => onSelectScript(event.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
            >
              <option value="">No script (basic field labels)</option>
              {(scriptsData?.items ?? []).map((script) => (
                <option key={script.scriptId} value={script.scriptId}>
                  {script.name} ({script.steps.length} steps)
                </option>
              ))}
            </select>
            {selectedScript ? (
              <ol className="mt-3 space-y-2">
                {selectedScript.steps
                  .slice()
                  .sort((a, b) => a.order - b.order)
                  .map((step) => {
                    const placed = fields.some((field) => field.scriptStepId === step.stepId);
                    const isActive = activeScriptStepId === step.stepId;
                    return (
                      <li key={step.stepId}>
                        <button
                          type="button"
                          disabled={step.action === "read"}
                          onClick={() => {
                            if (step.action === "read") {
                              return;
                            }
                            setActiveScriptStepId(step.stepId);
                            setActiveKind(step.action);
                          }}
                          className={`w-full rounded-xl px-3 py-2 text-left text-xs ${
                            isActive
                              ? "bg-amber-100 text-amber-950"
                              : "bg-slate-50 text-slate-700"
                          } ${step.action === "read" ? "opacity-80" : ""}`}
                        >
                          <span className="font-semibold">
                            {step.order}. {step.title}
                          </span>
                          <span className="mt-0.5 block text-[11px] text-slate-500">
                            {step.action === "read"
                              ? "Read only — no mark"
                              : placed
                                ? "Mark placed"
                                : `Place ${step.action} on PDF`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
              </ol>
            ) : (
              <p className="mt-3 text-xs text-slate-500">
                Optional. Create scripts under Signing scripts to walk drivers through each mark.
              </p>
            )}
          </div>

          {!selectedScript && (
            <div className="rounded-2xl bg-white p-4 shadow-sm">
              <p className="mb-3 text-sm font-medium text-slate-700">Place field</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setActiveKind("signature")}
                  className={`flex-1 rounded-xl px-3 py-2 text-sm font-medium ${
                    activeKind === "signature"
                      ? "bg-amber-600 text-white"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  Signature
                </button>
                <button
                  type="button"
                  onClick={() => setActiveKind("initials")}
                  className={`flex-1 rounded-xl px-3 py-2 text-sm font-medium ${
                    activeKind === "initials"
                      ? "bg-amber-600 text-white"
                      : "bg-slate-100 text-slate-700"
                  }`}
                >
                  Initials
                </button>
              </div>
              <p className="mt-3 text-xs text-slate-500">
                Drag on the document to mark a box. Drivers open the link on their phone — no login.
              </p>
            </div>
          )}

          <div className="rounded-2xl bg-white p-4 shadow-sm">
            <p className="mb-2 text-sm font-medium text-slate-700">
              Fields ({fields.length})
            </p>
            <div className="space-y-2">
              {fields.map((field) => (
                <div
                  key={field.localId}
                  className="rounded-lg bg-slate-50 px-3 py-2 text-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span>
                      p{field.page} · {field.kind}
                    </span>
                    <button
                      type="button"
                      className="text-xs text-red-600"
                      onClick={() =>
                        setFields((prev) =>
                          prev.filter((item) => item.localId !== field.localId),
                        )
                      }
                    >
                      Remove
                    </button>
                  </div>
                  <input
                    value={field.label}
                    onChange={(event) =>
                      setFields((prev) =>
                        prev.map((item) =>
                          item.localId === field.localId
                            ? { ...item, label: event.target.value }
                            : item,
                        ),
                      )
                    }
                    className="mt-2 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs"
                  />
                  <textarea
                    value={field.instruction}
                    onChange={(event) =>
                      setFields((prev) =>
                        prev.map((item) =>
                          item.localId === field.localId
                            ? { ...item, instruction: event.target.value }
                            : item,
                        ),
                      )
                    }
                    rows={2}
                    placeholder="Explain what this mark means for the driver"
                    className="mt-2 w-full rounded border border-slate-200 bg-white px-2 py-1 text-xs"
                  />
                </div>
              ))}
              {fields.length === 0 && (
                <p className="text-xs text-slate-500">No fields yet.</p>
              )}
            </div>
            <button
              type="button"
              disabled={fields.length === 0 || createMutation.isPending}
              onClick={() => createMutation.mutate()}
              className="mt-4 w-full rounded-xl bg-slate-900 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40"
            >
              Create driver link
            </button>
            {createMutation.error && (
              <p className="mt-2 text-xs text-red-600">
                {(createMutation.error as Error).message}
              </p>
            )}
            {createdLink && (
              <div className="mt-3 rounded-xl bg-amber-50 p-3 text-sm">
                <p className="font-medium text-amber-900">Send this link to the driver</p>
                <a
                  href={createdLink}
                  className="mt-1 block break-all text-amber-800 underline"
                  target="_blank"
                  rel="noreferrer"
                >
                  {createdLink}
                </a>
                <button
                  type="button"
                  className="mt-2 text-xs font-semibold text-amber-900"
                  onClick={() => void navigator.clipboard.writeText(createdLink)}
                >
                  Copy link
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white p-4 shadow-sm">
            <p className="mb-2 text-sm font-medium text-slate-700">Signing links</p>
            <DataTable
              data={requestRows}
              columns={requestColumns}
              emptyText="No links yet"
              options={{
                height: "240px",
                paginationSize: 5,
                paginationSizeSelector: [5, 10],
              }}
            />
          </div>
        </aside>

        <section className="rounded-2xl bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <p className="text-sm text-slate-600">
              Page {page} / {totalPages}
              {selectedScript && activeScriptStepId && (
                <span className="ml-2 text-amber-700">
                  · placing next script mark
                </span>
              )}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
                className="rounded-lg bg-slate-100 px-3 py-1 text-sm disabled:opacity-40"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
                className="rounded-lg bg-slate-100 px-3 py-1 text-sm disabled:opacity-40"
              >
                Next
              </button>
            </div>
          </div>

          {pdfError && (
            <p className="mb-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">
              {pdfError}. Upload a PDF version first, then mark fields.
            </p>
          )}

          <div className="relative inline-block max-w-full overflow-auto">
            <canvas
              ref={canvasRef}
              onMouseDown={onMouseDown}
              onMouseUp={onMouseUp}
              className="max-w-full cursor-crosshair shadow"
            />
            {pageFields.map((field) => (
              <div
                key={field.localId}
                className="pointer-events-none absolute flex items-center justify-center border-2 border-dashed border-amber-600 bg-amber-400/20 text-xs font-semibold text-amber-900"
                style={{
                  left: field.rect.x * scale,
                  top: field.rect.y * scale,
                  width: field.rect.width * scale,
                  height: field.rect.height * scale,
                }}
              >
                {field.kind === "initials" ? "Initials" : "Sign"}
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
