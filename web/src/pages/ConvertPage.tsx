import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  CONVERT_ACCEPT,
  classifyConvertibleFile,
  convertFileToPdf,
  mergePdfBlobs,
  pdfNameFromSource,
  type ConvertedPdf,
} from "../lib/file-to-pdf";
import { saveFilledCopy } from "../lib/local-output-store";
import { OHHO_APP_FOLDER_NAME, OHHO_OUT_FOLDER_NAME } from "../lib/ohho-format";
import { downloadGeneratedFile } from "../lib/script-generate";

type JobStatus = "queued" | "working" | "done" | "error";

interface ConvertJob {
  id: string;
  file: File;
  status: JobStatus;
  error: string | null;
  result: ConvertedPdf | null;
}

function filesFromList(list: FileList | File[]): File[] {
  return [...list].filter((file) => file.size > 0);
}

export function ConvertPage() {
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const inFlightId = useRef<string | null>(null);
  const [jobs, setJobs] = useState<ConvertJob[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [merge, setMerge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const addFiles = async (incoming: File[]): Promise<void> => {
    if (incoming.length === 0) {
      return;
    }
    const nextJobs: ConvertJob[] = incoming.map((file) => ({
      id: crypto.randomUUID(),
      file,
      status: "queued",
      error: null,
      result: null,
    }));
    setJobs((current) => [...current, ...nextJobs]);
    setError(null);
    setMessage(null);
  };

  useEffect(() => {
    setBusy(jobs.some((job) => job.status === "queued" || job.status === "working"));
    const queued = jobs.find((job) => job.status === "queued");
    if (!queued || inFlightId.current) {
      return;
    }
    inFlightId.current = queued.id;
    setJobs((current) =>
      current.map((item) => (item.id === queued.id ? { ...item, status: "working" } : item)),
    );
    void (async () => {
      try {
        classifyConvertibleFile(queued.file);
        const result = await convertFileToPdf(queued.file);
        try {
          await saveFilledCopy(result.fileName, result.blob);
        } catch (saveError: unknown) {
          console.error("Could not save converted PDF to out/", saveError);
        }
        setJobs((current) =>
          current.map((item) =>
            item.id === queued.id ? { ...item, status: "done", result, error: null } : item,
          ),
        );
        void queryClient.invalidateQueries({ queryKey: ["local-ohho-out"] });
      } catch (err: unknown) {
        const text = err instanceof Error ? err.message : "Could not convert that file";
        setJobs((current) =>
          current.map((item) =>
            item.id === queued.id ? { ...item, status: "error", error: text } : item,
          ),
        );
      } finally {
        if (inFlightId.current === queued.id) {
          inFlightId.current = null;
        }
      }
    })();
  }, [jobs, queryClient]);

  const completed = jobs.filter((job) => job.result);
  const failed = jobs.filter((job) => job.status === "error");

  const downloadOne = (job: ConvertJob): void => {
    if (!job.result) {
      return;
    }
    downloadGeneratedFile(job.result.blob, job.result.fileName);
  };

  const downloadAll = async (): Promise<void> => {
    setError(null);
    setMessage(null);
    const results = completed
      .map((job) => job.result)
      .filter((result): result is ConvertedPdf => result !== null);
    if (results.length === 0) {
      setError("Convert a file first");
      return;
    }
    if (merge && results.length > 1) {
      try {
        const blob = await mergePdfBlobs(results.map((result) => result.blob));
        const fileName = "converted.pdf";
        downloadGeneratedFile(blob, fileName);
        try {
          await saveFilledCopy(fileName, blob);
        } catch (saveError: unknown) {
          console.error("Could not save merged PDF to out/", saveError);
        }
        setMessage(`Downloaded ${fileName} and saved a copy in Documents/${OHHO_APP_FOLDER_NAME}/${OHHO_OUT_FOLDER_NAME}.`);
        return;
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Could not merge PDFs");
        return;
      }
    }
    for (const result of results) {
      downloadGeneratedFile(result.blob, result.fileName);
    }
    setMessage(
      `Downloaded ${results.length} PDF${results.length === 1 ? "" : "s"}. Copies are in Documents/${OHHO_APP_FOLDER_NAME}/${OHHO_OUT_FOLDER_NAME}.`,
    );
  };

  return (
    <div className="mx-auto max-w-3xl p-8">
      <div className="mb-6">
        <h1 className="text-2xl font-bold">Convert</h1>
        <p className="text-sm text-gray-500">
          Choose or drop Word, Excel, JPG, or PNG files. Each one becomes a PDF in the browser.
          Copies go to{" "}
          <code className="rounded bg-gray-100 px-1">
            Documents/{OHHO_APP_FOLDER_NAME}/{OHHO_OUT_FOLDER_NAME}
          </code>
          . Older Word .doc files need to be saved as .docx first.
        </p>
      </div>

      <div
        className={`rounded-xl border bg-white p-5 ${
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
          void addFiles(filesFromList(event.dataTransfer.files));
        }}
      >
        <h2 className="font-semibold">Files</h2>
        <p className="mt-1 text-xs text-gray-500">
          Drop one or many files here, or choose them. JPG, PNG, .docx, Excel, CSV, and PDF.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="rounded-lg bg-logistics-500 px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {busy ? "Converting..." : "Choose files"}
          </button>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input
              type="checkbox"
              checked={merge}
              onChange={(event) => setMerge(event.target.checked)}
            />
            Merge into one PDF when downloading all
          </label>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={CONVERT_ACCEPT}
            aria-label="Files to convert to PDF"
            className="hidden"
            onChange={(event) => {
              // Copy the files out before resetting the input: `files` is a live
              // FileList, and clearing `value` empties it in Chromium.
              const selected = event.target.files ? filesFromList(event.target.files) : [];
              event.target.value = "";
              void addFiles(selected);
            }}
          />
        </div>
      </div>

      {error && <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}
      {message && (
        <div className="mt-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{message}</div>
      )}

      {jobs.length > 0 && (
        <div className="mt-6 rounded-xl border border-gray-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3">
            <p className="text-sm font-medium text-gray-800">
              {completed.length} converted
              {failed.length > 0 ? ` · ${failed.length} failed` : ""}
              {busy ? " · working" : ""}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void downloadAll()}
                disabled={completed.length === 0 || busy}
                className="rounded-lg bg-logistics-500 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50"
              >
                Download {merge && completed.length > 1 ? "merged PDF" : "PDFs"}
              </button>
              <button
                type="button"
                onClick={() => {
                  setJobs([]);
                  setMessage(null);
                  setError(null);
                }}
                disabled={busy}
                className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs text-gray-700 disabled:opacity-50"
              >
                Clear list
              </button>
            </div>
          </div>
          <ul className="divide-y divide-gray-100">
            {jobs.map((job) => (
              <li key={job.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <div>
                  <p className="text-sm font-medium text-gray-900">{job.file.name}</p>
                  <p className="text-xs text-gray-500">
                    {job.status === "queued" && "Waiting"}
                    {job.status === "working" && "Converting..."}
                    {job.status === "done" && `Ready · ${job.result?.fileName ?? pdfNameFromSource(job.file.name)}`}
                    {job.status === "error" && job.error}
                  </p>
                </div>
                {job.result && (
                  <button
                    type="button"
                    onClick={() => downloadOne(job)}
                    className="rounded bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700"
                  >
                    Download
                  </button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
