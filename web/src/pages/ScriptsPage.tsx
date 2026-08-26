import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ScriptSlot, SigningScript } from "@logistic-pdf/shared-types";
import { useLocalDrivers } from "../context/LocalDriverContext";
import { LOCAL_ACTOR } from "../lib/local-actor";
import { ScriptGenerateModal } from "../components/ScriptGenerateModal";
import { ScriptSlotEditor } from "../components/ScriptSlotEditor";
import {
  useDriverRecordsQuery,
  useLocalOhhoDocumentsQuery,
  useLocalOhhoScriptsQuery,
} from "../hooks/use-driver-data";
import { contentTypeForFileName, OHHO_APP_FOLDER_NAME, OHHO_SCRIPTS_FOLDER_NAME } from "../lib/ohho-format";
import { scriptFieldLabel } from "../lib/script-fields";

function ScriptWorkspaceShell({
  title,
  subtitle,
  error,
  headerExtra,
  closeLabel,
  onClose,
  actionLabel,
  actionPending,
  actionBusyLabel = "Saving...",
  actionDisabled,
  onAction,
  children,
}: {
  title: string;
  subtitle?: string;
  error: string | null;
  headerExtra?: ReactNode;
  closeLabel: string;
  onClose: () => void;
  actionLabel: string;
  actionPending: boolean;
  actionBusyLabel?: string;
  actionDisabled?: boolean;
  onAction: () => void;
  children: ReactNode;
}) {
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden bg-white"
      role="dialog"
      aria-modal="true"
      aria-labelledby="script-workspace-title"
    >
      <div className="flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-gray-200 px-4 py-3 sm:px-6">
        <div className="min-w-0 flex-1">
          <h2 id="script-workspace-title" className="truncate text-lg font-semibold text-gray-900">
            {title}
          </h2>
          {subtitle && <p className="mt-0.5 text-sm text-gray-500">{subtitle}</p>}
          {headerExtra}
        </div>
        <div className="flex shrink-0 gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={actionPending}
            className="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-700 disabled:opacity-50"
          >
            {closeLabel}
          </button>
          <button
            type="button"
            onClick={onAction}
            disabled={actionPending || actionDisabled}
            className="rounded-lg bg-logistics-500 px-4 py-2 text-sm text-white disabled:opacity-50"
          >
            {actionPending ? actionBusyLabel : actionLabel}
          </button>
        </div>
      </div>
      {error && (
        <div className="mx-4 mt-3 shrink-0 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 sm:mx-6">
          {error}
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-4 py-3 sm:px-6 sm:py-4">
        {children}
      </div>
    </div>,
    document.body,
  );
}

function LocalScriptPreview({
  documentId,
  slots,
  onSlotsChange,
  fillHeight = false,
}: {
  documentId: string;
  slots: ScriptSlot[];
  onSlotsChange: (slots: ScriptSlot[]) => void;
  fillHeight?: boolean;
}) {
  const { docs } = useLocalDrivers();
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [contentType, setContentType] = useState("application/pdf");
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;
    setLoadError(null);
    setFileUrl(null);

    void docs
      .getDocumentFile(documentId)
      .then((file) => {
        const url = URL.createObjectURL(file);
        if (cancelled) {
          URL.revokeObjectURL(url);
          return;
        }
        createdUrl = url;
        setFileUrl(url);
        setContentType(file.type || contentTypeForFileName(file.name));
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Failed to load document");
        }
      });

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [documentId, docs]);

  if (loadError) {
    return <p className="text-sm text-red-600">{loadError}</p>;
  }
  if (!fileUrl) {
    return (
      <div className={fillHeight ? "flex h-full min-h-0 items-center justify-center" : undefined}>
        <p className="text-sm text-gray-500">Loading document...</p>
      </div>
    );
  }

  return (
    <div className={fillHeight ? "h-full min-h-0" : undefined}>
      <ScriptSlotEditor
        fileUrl={fileUrl}
        contentType={contentType}
        slots={slots}
        onSlotsChange={onSlotsChange}
        fillHeight={fillHeight}
      />
    </div>
  );
}

export function ScriptsPage() {
  const { scripts: scriptStore } = useLocalDrivers();
  const queryClient = useQueryClient();
  const [name, setName] = useState("");
  const [initialDocumentId, setInitialDocumentId] = useState("");
  const [createSlots, setCreateSlots] = useState<ScriptSlot[]>([]);
  const [generateScript, setGenerateScript] = useState<SigningScript | null>(null);
  const [generatedFileName, setGeneratedFileName] = useState<string | null>(null);
  const [editingScript, setEditingScript] = useState<SigningScript | null>(null);
  const [editSlots, setEditSlots] = useState<ScriptSlot[]>([]);
  const [error, setError] = useState<string | null>(null);

  const { data: scripts, isLoading: scriptsLoading } = useLocalOhhoScriptsQuery();
  const { data: initialDocs } = useLocalOhhoDocumentsQuery(true, true);
  const { data: drivers } = useDriverRecordsQuery();

  const initialDocMap = useMemo(() => {
    const map = new Map<string, { name: string }>();
    for (const doc of initialDocs?.items ?? []) {
      map.set(doc.initialDocumentId, { name: doc.name });
    }
    return map;
  }, [initialDocs]);

  const createMutation = useMutation({
    mutationFn: () =>
      scriptStore.createScript(
        {
          name: name.trim(),
          initialDocumentId,
          slots: createSlots,
        },
        LOCAL_ACTOR,
      ),
    onSuccess: () => {
      setName("");
      setInitialDocumentId("");
      setCreateSlots([]);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-scripts"] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to create script");
    },
  });

  const updateSlotsMutation = useMutation({
    mutationFn: () => scriptStore.updateSlots(editingScript!.scriptId, editSlots),
    onSuccess: () => {
      setEditingScript(null);
      setEditSlots([]);
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-scripts"] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to save markers");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (scriptId: string) => scriptStore.deleteScript(scriptId),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-scripts"] });
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: (scriptId: string) => scriptStore.duplicateScript(scriptId, LOCAL_ACTOR),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-scripts"] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to duplicate script");
    },
  });

  const renameMutation = useMutation({
    mutationFn: ({ scriptId, name }: { scriptId: string; name: string }) =>
      scriptStore.renameScript(scriptId, name),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-scripts"] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Failed to rename script");
    },
  });

  const closeCreateWorkspace = useCallback((): void => {
    if (createMutation.isPending) {
      return;
    }
    setInitialDocumentId("");
    setCreateSlots([]);
  }, [createMutation.isPending]);

  const closeEditWorkspace = useCallback((): void => {
    if (updateSlotsMutation.isPending) {
      return;
    }
    setEditingScript(null);
    setEditSlots([]);
    setError(null);
  }, [updateSlotsMutation.isPending]);

  const workspaceOpen = Boolean(editingScript) || Boolean(initialDocumentId);

  useEffect(() => {
    if (!workspaceOpen) {
      return;
    }
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") {
        return;
      }
      if (editingScript) {
        closeEditWorkspace();
        return;
      }
      closeCreateWorkspace();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [workspaceOpen, editingScript, closeCreateWorkspace, closeEditWorkspace]);

  return (
    <div className="w-full px-6 py-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Scripts</h1>
          <p className="text-sm text-gray-500">
            Mark fields on a template. Fill them from the Fill tab. Scripts stay in{" "}
            <code className="rounded bg-gray-100 px-1">
              Documents/{OHHO_APP_FOLDER_NAME}/{OHHO_SCRIPTS_FOLDER_NAME}
            </code>
            . Templates in doc/ are never edited.
          </p>
        </div>
      </div>

      {error && !generateScript && !workspaceOpen && (
        <div className="mb-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
      )}

      {generatedFileName && (
        <div className="mb-4 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
          <p className="font-medium">Downloaded {generatedFileName}</p>
          <p className="mt-2 text-green-700">
            Check your browser Downloads folder. The original template in doc/ was not edited.
          </p>
        </div>
      )}

      <div className="mb-6 rounded-xl border border-gray-200 bg-white p-4">
        <h2 className="font-semibold">Create script</h2>
        <p className="mt-1 text-sm text-gray-500">
          Choose a template to open the full-screen field editor.
        </p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="min-w-[12rem] flex-1">
            <span className="mb-1 block text-xs font-medium text-gray-500">Script name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Script name"
              className="w-full rounded-lg border border-gray-300 px-3 py-2"
            />
          </label>
          <label className="min-w-[16rem] flex-1">
            <span className="mb-1 block text-xs font-medium text-gray-500">Template</span>
            <select
              value={initialDocumentId}
              onChange={(e) => {
                setInitialDocumentId(e.target.value);
                setCreateSlots([]);
                setError(null);
              }}
              className="w-full rounded-lg border border-gray-300 px-3 py-2"
            >
              <option value="">Select original PDF or JPG from doc/...</option>
              {(initialDocs?.items ?? []).map((doc) => (
                <option key={doc.initialDocumentId} value={doc.initialDocumentId}>
                  {doc.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {scriptsLoading && <p className="text-gray-500">Loading scripts...</p>}

      <div className="space-y-2">
        {(scripts?.items ?? []).map((script) => (
          <div key={script.scriptId} className="rounded-lg border border-gray-200 bg-white p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold">{script.name}</h3>
                <p className="text-sm text-gray-500">
                  Template: {initialDocMap.get(script.initialDocumentId)?.name ?? script.initialDocumentId}
                </p>
                <p className="text-xs text-gray-400">
                  {(script.slots ?? [])
                    .map((slot) => scriptFieldLabel(slot.kind))
                    .filter((label, index, labels) => labels.indexOf(label) === index)
                    .join(" · ") || "No fields"}
                  {(script.slots?.length ?? 0) > 0 && ` · ${script.slots!.length} field(s)`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setGenerateScript(script);
                    setGeneratedFileName(null);
                    setError(null);
                  }}
                  className="rounded bg-green-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-green-700"
                >
                  Fill
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingScript(script);
                    setEditSlots(script.slots ?? []);
                    setError(null);
                  }}
                  className="rounded bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100"
                >
                  Edit fields
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = window.prompt("Script name", script.name);
                    if (!next || next.trim() === script.name) {
                      return;
                    }
                    void renameMutation.mutateAsync({ scriptId: script.scriptId, name: next });
                  }}
                  className="rounded bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700"
                >
                  Rename
                </button>
                <button
                  type="button"
                  onClick={() => void duplicateMutation.mutateAsync(script.scriptId)}
                  disabled={duplicateMutation.isPending}
                  className="rounded bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700"
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (!window.confirm(`Delete script "${script.name}"?`)) {
                      return;
                    }
                    void deleteMutation.mutateAsync(script.scriptId);
                  }}
                  disabled={deleteMutation.isPending}
                  className="rounded bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700"
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        ))}

        {(scripts?.items ?? []).length === 0 && !scriptsLoading && (
          <p className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-8 text-center text-gray-600">
            No scripts yet. Add a PDF or JPG in Templates, mark fields here, then fill from the Fill
            tab.
          </p>
        )}
      </div>

      {generateScript && (
        <ScriptGenerateModal
          script={generateScript}
          drivers={drivers?.items ?? []}
          onClose={() => setGenerateScript(null)}
          onGenerated={(fileName) => {
            setGeneratedFileName(fileName);
            setGenerateScript(null);
            setError(null);
          }}
        />
      )}

      {initialDocumentId && !editingScript && (
        <ScriptWorkspaceShell
          title="Create script"
          subtitle={`${
            initialDocMap.get(initialDocumentId)?.name ?? "Template"
          } — drag on the document to place fields.`}
          error={error}
          headerExtra={
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Script name"
              className="mt-2 w-full max-w-md rounded-lg border border-gray-300 px-3 py-2 text-sm"
            />
          }
          closeLabel="Back"
          onClose={closeCreateWorkspace}
          actionLabel="Create script"
          actionBusyLabel="Creating..."
          actionPending={createMutation.isPending}
          actionDisabled={!name.trim() || createSlots.length === 0}
          onAction={() => void createMutation.mutateAsync()}
        >
          <LocalScriptPreview
            documentId={initialDocumentId}
            slots={createSlots}
            onSlotsChange={setCreateSlots}
            fillHeight
          />
        </ScriptWorkspaceShell>
      )}

      {editingScript && (
        <ScriptWorkspaceShell
          title={`Edit fields — ${editingScript.name}`}
          subtitle="Zoom, drag boxes to move them, and use Field options to change the reference or driver."
          error={error}
          closeLabel="Cancel"
          onClose={closeEditWorkspace}
          actionLabel="Save markers"
          actionPending={updateSlotsMutation.isPending}
          onAction={() => void updateSlotsMutation.mutateAsync()}
        >
          <LocalScriptPreview
            documentId={editingScript.initialDocumentId}
            slots={editSlots}
            onSlotsChange={setEditSlots}
            fillHeight
          />
        </ScriptWorkspaceShell>
      )}
    </div>
  );
}
