import { useEffect, useMemo, useState } from "react";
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

function LocalScriptPreview({
  documentId,
  slots,
  onSlotsChange,
}: {
  documentId: string;
  slots: ScriptSlot[];
  onSlotsChange: (slots: ScriptSlot[]) => void;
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
    return <p className="text-sm text-gray-500">Loading document...</p>;
  }

  return (
    <ScriptSlotEditor
      fileUrl={fileUrl}
      contentType={contentType}
      slots={slots}
      onSlotsChange={onSlotsChange}
    />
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

  return (
    <div className="mx-auto max-w-5xl p-8">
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

      {error && !generateScript && !editingScript && (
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
        <div className="mt-3 space-y-3">
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Script name"
            className="w-full rounded-lg border border-gray-300 px-3 py-2"
          />
          <select
            value={initialDocumentId}
            onChange={(e) => {
              setInitialDocumentId(e.target.value);
              setCreateSlots([]);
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
          {initialDocumentId && (
            <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
              <h3 className="mb-2 text-sm font-medium text-gray-700">
                Point to each section. Place Reference boxes where Container, Load #, or other job
                data should go — you type those values later on the Fill tab. Use Pre-filled for
                constants such as a company name, MC#, or an X.
              </h3>
              <LocalScriptPreview
                documentId={initialDocumentId}
                slots={createSlots}
                onSlotsChange={setCreateSlots}
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => void createMutation.mutateAsync()}
            disabled={
              createMutation.isPending ||
              !name.trim() ||
              !initialDocumentId ||
              createSlots.length === 0
            }
            className="rounded bg-logistics-500 px-4 py-2 text-sm text-white disabled:opacity-50"
          >
            {createMutation.isPending ? "Creating..." : "Create script"}
          </button>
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

      {editingScript && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-semibold">Edit fields — {editingScript.name}</h2>
            <p className="mt-1 text-sm text-gray-500">
              Zoom, drag boxes to move them, and use Field options to change the reference or driver.
            </p>
            {error && (
              <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
            )}
            <div className="mt-4">
              <LocalScriptPreview
                documentId={editingScript.initialDocumentId}
                slots={editSlots}
                onSlotsChange={setEditSlots}
              />
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditingScript(null);
                  setEditSlots([]);
                  setError(null);
                }}
                className="flex-1 rounded-lg border border-gray-300 py-2 text-gray-700"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void updateSlotsMutation.mutateAsync()}
                disabled={updateSlotsMutation.isPending}
                className="flex-1 rounded-lg bg-logistics-500 py-2 text-white disabled:opacity-50"
              >
                {updateSlotsMutation.isPending ? "Saving..." : "Save markers"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
