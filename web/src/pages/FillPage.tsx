import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DocumentPreviewPanel } from "../components/DocumentPreviewPanel";
import { FillSheetTable } from "../components/FillSheetTable";
import { useLocalDrivers } from "../context/LocalDriverContext";
import {
  useDriverRecordsQuery,
  useFillStateQuery,
  useLocalOhhoDocumentsQuery,
  useLocalOhhoScriptsQuery,
} from "../hooks/use-driver-data";
import {
  buildFillDocumentFromValues,
  columnsForScript,
  createFillSheetRow,
  fillSheetRowError,
  sheetForScript,
  upsertFillSheet,
} from "../lib/fill-rows";
import { getFilledCopyFile, listFilledCopies, saveFilledCopy } from "../lib/local-output-store";
import type { OhhoFillSheet, OhhoFillSheetRow } from "../lib/ohho-format";
import { contentTypeForFileName, OHHO_APP_FOLDER_NAME } from "../lib/ohho-format";
import { downloadGeneratedFile, generateSignedDocument } from "../lib/script-generate";

interface FilledCopyPreview {
  fileName: string;
  title: string;
  fileUrl: string;
  contentType: string;
}

export function FillPage() {
  const queryClient = useQueryClient();
  const { folderConnected, docs, store } = useLocalDrivers();
  const [scriptId, setScriptId] = useState("");
  const [rows, setRows] = useState<OhhoFillSheetRow[]>([]);
  const [allSheets, setAllSheets] = useState<OhhoFillSheet[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [generatedFileName, setGeneratedFileName] = useState<string | null>(null);
  const [fillingId, setFillingId] = useState<string | null>(null);
  const [fillingAll, setFillingAll] = useState(false);
  const [preview, setPreview] = useState<FilledCopyPreview | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const scriptIdReady = useRef(false);

  const { data: scripts, isLoading: scriptsLoading } = useLocalOhhoScriptsQuery();
  const { data: templates } = useLocalOhhoDocumentsQuery(true, true);
  const { data: drivers } = useDriverRecordsQuery();
  const fillStateQuery = useFillStateQuery();
  const filledQuery = useQuery({
    queryKey: ["local-ohho-out"],
    queryFn: listFilledCopies,
    enabled: folderConnected,
  });

  const scriptItems = scripts?.items ?? [];
  const driverItems = drivers?.items ?? [];
  const templateCount = templates?.items.length ?? 0;
  const script = scriptItems.find((item) => item.scriptId === scriptId);
  const columns = useMemo(() => (script ? columnsForScript(script) : []), [script]);
  const slotCount = script?.slots?.length ?? 0;
  const prefillOnly = Boolean(script && columns.length === 0 && slotCount > 0);

  useEffect(() => {
    if (scriptIdReady.current || !fillStateQuery.data || scriptsLoading) {
      return;
    }
    scriptIdReady.current = true;
    setAllSheets(fillStateQuery.data.sheets);
    const saved = fillStateQuery.data.fillScriptId;
    const savedScript = scriptItems.find((item) => item.scriptId === saved);
    if (!savedScript) {
      return;
    }
    setScriptId(saved);
    setRows(sheetForScript(fillStateQuery.data.sheets, saved, columnsForScript(savedScript)));
  }, [fillStateQuery.data, scriptItems, scriptsLoading]);

  const saveMutation = useMutation({
    mutationFn: (next: { scriptId: string; sheets: OhhoFillSheet[] }) =>
      store.saveFillState(next.scriptId, next.sheets),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-fills"] });
    },
    onError: (err: unknown) => {
      setError(err instanceof Error ? err.message : "Could not save fill sheet");
    },
  });

  const closePreview = (): void => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreview(null);
  };

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    };
  }, []);

  const openPreview = async (fileName: string): Promise<void> => {
    setError(null);
    try {
      const file = await getFilledCopyFile(fileName);
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      const url = URL.createObjectURL(file);
      previewUrlRef.current = url;
      setPreview({
        fileName,
        title: fileName,
        fileUrl: url,
        contentType: file.type || contentTypeForFileName(fileName),
      });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not open filled copy");
    }
  };

  const persistRows = (nextRows: OhhoFillSheetRow[]): void => {
    if (!script) {
      return;
    }
    const nextSheets = upsertFillSheet(allSheets, script.scriptId, nextRows);
    setRows(nextRows);
    setAllSheets(nextSheets);
    saveMutation.mutate({ scriptId: script.scriptId, sheets: nextSheets });
  };

  const generateRow = async (row: OhhoFillSheetRow): Promise<string> => {
    const message = fillSheetRowError(script, columns, row.values);
    if (message || !script) {
      throw new Error(message ?? "Choose a script");
    }
    const built = buildFillDocumentFromValues({
      script,
      values: row.values,
    });
    const file = await docs.getDocumentFile(script.initialDocumentId);
    const generated = await generateSignedDocument({
      file,
      scriptName: script.name,
      slots: built.slots,
      values: built.values,
      fonts: built.fonts,
    });
    downloadGeneratedFile(generated.blob, generated.fileName);
    try {
      await saveFilledCopy(generated.fileName, generated.blob);
    } catch (saveError: unknown) {
      console.error("Could not save a copy to out/", saveError);
    }
    return generated.fileName;
  };

  const fillOne = async (row: OhhoFillSheetRow): Promise<void> => {
    setError(null);
    setFillingId(row.id);
    try {
      const fileName = await generateRow(row);
      setGeneratedFileName(fileName);
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-out"] });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not fill row");
    } finally {
      setFillingId(null);
    }
  };

  const fillAll = async (): Promise<void> => {
    setError(null);
    setFillingAll(true);
    const names: string[] = [];
    try {
      const targets = rows.length > 0 ? rows : [createFillSheetRow(columns)];
      for (const row of targets) {
        if (fillSheetRowError(script, columns, row.values)) {
          continue;
        }
        names.push(await generateRow(row));
      }
      if (names.length === 0) {
        throw new Error("Paste or type values in at least one row");
      }
      setGeneratedFileName(names[names.length - 1] ?? null);
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-out"] });
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not fill rows");
    } finally {
      setFillingAll(false);
    }
  };

  const chooseScript = (nextId: string): void => {
    setScriptId(nextId);
    setError(null);
    if (!nextId) {
      setRows([]);
      return;
    }
    const nextScript = scriptItems.find((item) => item.scriptId === nextId);
    if (!nextScript) {
      setRows([]);
      return;
    }
    const nextColumns = columnsForScript(nextScript);
    const nextRows = sheetForScript(allSheets, nextId, nextColumns);
    const nextSheets = upsertFillSheet(allSheets, nextId, nextRows);
    setRows(nextRows);
    setAllSheets(nextSheets);
    saveMutation.mutate({ scriptId: nextId, sheets: nextSheets });
  };

  return (
    <div className="w-full px-6 py-8">
      <h1 className="text-2xl font-bold">Fill</h1>
      <p className="mt-1 text-sm text-gray-600">
        Choose a script, then type or paste rows from Excel or Google Sheets. Keep name, phone, and
        plate columns on the sheet. After you enter or paste a driver number that exists in
        Driver.ohho96, those cells fill from Drivers. Copies go to{" "}
        <code className="rounded bg-gray-100 px-1">Documents/{OHHO_APP_FOLDER_NAME}/out</code>.
      </p>

      <div
        className={`mt-6 ${
          preview
            ? "grid items-start gap-6 xl:grid-cols-[minmax(40rem,1fr)_minmax(20rem,24rem)]"
            : ""
        }`}
      >
        <div className="min-w-0 space-y-4">
          {error && (
            <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
          )}

          {generatedFileName && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-800">
              <p>Saved and downloaded {generatedFileName}</p>
              <button
                type="button"
                onClick={() => void openPreview(generatedFileName)}
                className="rounded bg-white px-3 py-1.5 text-xs font-medium text-green-800 ring-1 ring-green-200"
              >
                Preview
              </button>
            </div>
          )}

          <label className="block max-w-xl">
            <span className="text-sm font-medium text-gray-700">Script</span>
            <select
              value={scriptId}
              onChange={(event) => chooseScript(event.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
            >
              <option value="">Choose a script</option>
              {scriptItems.map((item) => (
                <option key={item.scriptId} value={item.scriptId}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>

          {(scriptsLoading || fillStateQuery.isLoading) && (
            <p className="text-gray-500">Loading fill sheet...</p>
          )}

          {!scriptsLoading && scriptItems.length === 0 && (
            <div className="rounded-lg border border-dashed border-gray-300 bg-white p-6 text-sm text-gray-600">
              {templateCount === 0 ? (
                <p>
                  Add a PDF or JPG in{" "}
                  <Link to="/templates" className="font-medium text-logistics-600 hover:underline">
                    Templates
                  </Link>
                  , then mark fields in{" "}
                  <Link to="/scripts" className="font-medium text-logistics-600 hover:underline">
                    Scripts
                  </Link>
                  .
                </p>
              ) : (
                <p>
                  Mark fields in{" "}
                  <Link to="/scripts" className="font-medium text-logistics-600 hover:underline">
                    Scripts
                  </Link>
                  , then choose that script here.
                </p>
              )}
            </div>
          )}

          {script && columns.length === 0 && slotCount === 0 && (
            <p className="rounded-lg border border-dashed border-gray-300 bg-white p-6 text-sm text-gray-600">
              This script has no fields yet. Add fields in Scripts, then come back.
            </p>
          )}

          {prefillOnly && script && (
            <div className="rounded-xl border border-gray-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold">{script.name}</h2>
                  <p className="text-xs text-gray-500">
                    This script only has pre-filled fields. Fill stamps those values without a
                    sheet.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void fillAll()}
                  disabled={fillingAll || fillingId !== null}
                  className="rounded-lg bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
                >
                  {fillingAll ? "Filling..." : "Fill"}
                </button>
              </div>
            </div>
          )}

          {script && columns.length > 0 && (
            <div className="min-w-0 overflow-x-auto rounded-xl border border-gray-200 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-100 px-4 py-3">
                <div>
                  <h2 className="font-semibold">{script.name}</h2>
                  <p className="text-xs text-gray-500">
                    Copy cells from Excel or Google Sheets, click a cell, then paste. Pre-filled
                    script fields are stamped automatically.{" "}
                    {saveMutation.isPending ? "Saving..." : "Sheet is saved in Driver.ohho96."}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => persistRows([...rows, createFillSheetRow(columns)])}
                    className="rounded-lg bg-gray-100 px-3 py-1.5 text-sm font-medium text-gray-800"
                  >
                    Add row
                  </button>
                  <button
                    type="button"
                    onClick={() => void fillAll()}
                    disabled={fillingAll || fillingId !== null}
                    className="rounded-lg bg-green-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-50"
                  >
                    {fillingAll ? "Filling..." : "Fill all"}
                  </button>
                </div>
              </div>
              <FillSheetTable
                columns={columns}
                rows={rows}
                drivers={driverItems}
                fillingId={fillingId}
                onRowsChange={persistRows}
                onFillRow={(row) => void fillOne(row)}
              />
            </div>
          )}

          {(filledQuery.data?.length ?? 0) > 0 && (
            <div>
              <h2 className="font-semibold">Recent filled copies</h2>
              <p className="mt-1 text-xs text-gray-500">
                Also in your browser Downloads folder. These stay in ohho96/out/.
              </p>
              <ul className="mt-3 divide-y divide-gray-100 rounded-lg border border-gray-200 bg-white">
                {filledQuery.data?.map((copy) => (
                  <li
                    key={copy.fileName}
                    className={`flex items-center justify-between gap-3 px-4 py-2 ${
                      preview?.fileName === copy.fileName ? "bg-logistics-50" : ""
                    }`}
                  >
                    <div>
                      <p className="text-sm font-medium">{copy.fileName}</p>
                      <p className="text-xs text-gray-400">
                        {new Date(copy.modifiedAt).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void openPreview(copy.fileName)}
                      className="rounded bg-gray-100 px-3 py-1.5 text-xs font-medium text-gray-700"
                    >
                      Preview
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {preview && (
          <DocumentPreviewPanel
            key={preview.fileName}
            title={preview.title}
            fileUrl={preview.fileUrl}
            contentType={preview.contentType}
            onClose={closePreview}
          />
        )}
      </div>
    </div>
  );
}
