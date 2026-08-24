import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { DocumentPreviewPanel } from "../components/DocumentPreviewPanel";
import { useLocalDrivers } from "../context/LocalDriverContext";
import { LOCAL_ACTOR } from "../lib/local-actor";
import { useLocalOhhoDocumentsQuery } from "../hooks/use-driver-data";
import {
  contentTypeForFileName,
  OHHO_APP_FOLDER_NAME,
  OHHO_DOC_FOLDER_NAME,
} from "../lib/ohho-format";

interface TemplatePreview {
  documentId: string;
  title: string;
  fileUrl: string;
  contentType: string;
}

export function InitialDocumentsPage() {
  const { docs } = useLocalDrivers();
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [preview, setPreview] = useState<TemplatePreview | null>(null);

  const { data, isLoading } = useLocalOhhoDocumentsQuery();

  const uploadMutation = useMutation({
    mutationFn: async () => {
      const file = fileInputRef.current?.files?.[0];
      if (!name.trim()) {
        throw new Error("Name is required");
      }
      if (!file) {
        throw new Error("PDF or JPG file is required");
      }
      return docs.addDocument(file, name.trim(), LOCAL_ACTOR, description.trim() || undefined);
    },
    onSuccess: () => {
      setName("");
      setDescription("");
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setError(null);
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-docs"] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Save failed");
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (documentId: string) => docs.deleteDocument(documentId),
    onSuccess: (_data, documentId) => {
      setPreview((current) => (current?.documentId === documentId ? null : current));
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-docs"] });
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Delete failed");
    },
  });

  const previewMutation = useMutation({
    mutationFn: async (documentId: string): Promise<TemplatePreview> => {
      const url = await docs.getDocumentObjectUrl(documentId);
      const stored = docs.getDocument(documentId);
      if (!stored) {
        throw new Error("Document not found");
      }
      return {
        documentId,
        title: stored.name,
        fileUrl: url,
        contentType: stored.contentType || contentTypeForFileName(stored.fileName),
      };
    },
    onSuccess: (next) => {
      setError(null);
      setPreview(next);
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : "Preview failed");
    },
  });

  return (
    <div className={`mx-auto p-8 ${preview ? "max-w-7xl" : "max-w-3xl"}`}>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Templates</h1>
          <p className="text-sm text-gray-500">
            PDF and JPG files stay in{" "}
            <code className="rounded bg-gray-100 px-1">
              Documents/{OHHO_APP_FOLDER_NAME}/{OHHO_DOC_FOLDER_NAME}
            </code>
            . Nothing is uploaded.
          </p>
        </div>
      </div>

      <div className={preview ? "grid items-start gap-6 lg:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]" : ""}>
        <div>
          <div
            className={`mb-6 rounded-xl border bg-white p-4 ${
              dragOver ? "border-logistics-500 bg-logistics-50" : "border-gray-200"
            }`}
            onDragOver={(event) => {
              event.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(event) => {
              event.preventDefault();
              setDragOver(false);
              const files = [...event.dataTransfer.files].filter((file) =>
                /(\.pdf|\.jpe?g)$/i.test(file.name),
              );
              if (files.length === 0) {
                setError("Drop a PDF or JPG file");
                return;
              }
              const file = files[0];
              if (!file) {
                return;
              }
              if (fileInputRef.current) {
                const transfer = new DataTransfer();
                transfer.items.add(file);
                fileInputRef.current.files = transfer.files;
              }
              if (!name.trim()) {
                setName(file.name.replace(/\.[^.]+$/, ""));
              }
            }}
          >
            <h2 className="font-semibold">Add PDF or JPG</h2>
            <p className="mt-1 text-xs text-gray-500">Drop a file here or choose one below.</p>
            {error && (
              <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
            )}
            <div className="mt-3 space-y-3">
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Document name"
                className="w-full rounded-lg border border-gray-300 px-3 py-2"
              />
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Description (optional)"
                className="w-full rounded-lg border border-gray-300 px-3 py-2"
              />
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf,image/jpeg,.pdf,.jpg,.jpeg"
                className="w-full text-sm"
              />
              <button
                type="button"
                onClick={() => void uploadMutation.mutateAsync()}
                disabled={uploadMutation.isPending}
                className="rounded bg-logistics-500 px-4 py-2 text-sm text-white disabled:opacity-50"
              >
                {uploadMutation.isPending ? "Saving..." : "Save to doc/"}
              </button>
            </div>
          </div>

          {isLoading && <p className="text-gray-500">Loading...</p>}

          <div className="space-y-2">
            {(data?.items ?? []).map((doc) => (
              <div
                key={doc.initialDocumentId}
                className={`flex items-center justify-between rounded-lg border bg-white p-4 ${
                  preview?.documentId === doc.initialDocumentId
                    ? "border-logistics-500 ring-1 ring-logistics-200"
                    : "border-gray-200"
                }`}
              >
                <div>
                  <h3 className="font-semibold">{doc.name}</h3>
                  <p className="text-sm text-gray-500">
                    {doc.fileName ?? "file"} · {new Date(doc.createdAt).toLocaleDateString()}
                  </p>
                  {doc.description && <p className="text-xs text-gray-400">{doc.description}</p>}
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => void previewMutation.mutateAsync(doc.initialDocumentId)}
                    className="rounded bg-logistics-100 px-3 py-1.5 text-xs font-medium text-logistics-700"
                  >
                    Preview
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteMutation.mutateAsync(doc.initialDocumentId)}
                    disabled={deleteMutation.isPending}
                    className="rounded bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}

            {(data?.items ?? []).length === 0 && !isLoading && (
              <p className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-8 text-center text-gray-600">
                No files in doc/ yet. Save a PDF or JPG to use with scripts.
              </p>
            )}
          </div>
        </div>

        {preview && (
          <DocumentPreviewPanel
            key={preview.documentId}
            title={preview.title}
            fileUrl={preview.fileUrl}
            contentType={preview.contentType}
            onClose={() => setPreview(null)}
          />
        )}
      </div>
    </div>
  );
}
