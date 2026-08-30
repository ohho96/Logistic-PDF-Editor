import { useState, type ReactNode } from "react";
import { useLocalDrivers } from "../context/LocalDriverContext";
import {
  DRIVER_SPREADSHEET_ACCEPT,
  formatDriverImportSummary,
} from "../lib/driver-import";

function StorageInstructions({ folderConnected }: { folderConnected: boolean }) {
  if (folderConnected) {
    return (
      <p className="mt-1">
        Profiles, initials, and signatures are saved in{" "}
        <code className="rounded bg-white/70 px-1">Documents/ohho96/Driver.ohho96</code>. Share
        drivers to send that list to another person. Import updates the same phone or driver # and
        skips copies. PDFs and JPGs go in <code className="rounded bg-white/70 px-1">doc/</code>.
        Signature and initials locations go in{" "}
        <code className="rounded bg-white/70 px-1">scripts/</code>. Filled copies go in{" "}
        <code className="rounded bg-white/70 px-1">out/</code>.
      </p>
    );
  }

  return (
    <p className="mt-1">
      Select the <code className="rounded bg-white/70 px-1">ohho96</code> folder inside Documents.
      Chrome cannot open Documents itself because it treats that folder as protected.
    </p>
  );
}

export function LocalDriverStorageBanner({ children }: { children?: ReactNode }) {
  const {
    ready,
    folderConnected,
    hasSavedFolder,
    storageLocationLabel,
    supportsDocumentsFolder,
    connectDocumentsFolder,
    reconnectSavedFolder,
    importOhhoFile,
    importDriversSpreadsheet,
    exportOhhoFile,
    exportCsvFile,
  } = useLocalDrivers();
  const [spreadsheetMessage, setSpreadsheetMessage] = useState<string | null>(null);
  const [spreadsheetError, setSpreadsheetError] = useState<string | null>(null);
  const [shareBusy, setShareBusy] = useState(false);

  if (!ready) {
    return null;
  }

  const importSpreadsheet = async (file: File): Promise<void> => {
    setSpreadsheetError(null);
    setSpreadsheetMessage(null);
    try {
      const summary = await importDriversSpreadsheet(file);
      setSpreadsheetMessage(formatDriverImportSummary(summary));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Import failed";
      setSpreadsheetError(message);
    }
  };

  const importSharedDrivers = async (file: File): Promise<void> => {
    setShareBusy(true);
    setSpreadsheetError(null);
    setSpreadsheetMessage(null);
    try {
      const summary = await importOhhoFile(file);
      setSpreadsheetMessage(formatDriverImportSummary(summary));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Import failed";
      setSpreadsheetError(message);
    } finally {
      setShareBusy(false);
    }
  };

  return (
    <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-3 text-xs text-emerald-950">
      <p className="font-medium">Driver data stays on this device</p>
      <StorageInstructions folderConnected={folderConnected} />
      <p className="mt-1 text-emerald-900">Storage: {storageLocationLabel}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {supportsDocumentsFolder && !folderConnected && hasSavedFolder && (
          <button
            type="button"
            onClick={() => void reconnectSavedFolder()}
            className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white"
          >
            Continue with saved folder
          </button>
        )}
        {supportsDocumentsFolder && !folderConnected && !hasSavedFolder && (
          <button
            type="button"
            onClick={() => void connectDocumentsFolder()}
            className="rounded bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white"
          >
            Select ohho96 folder
          </button>
        )}
        {supportsDocumentsFolder && folderConnected && (
          <button
            type="button"
            onClick={() => void connectDocumentsFolder()}
            className="rounded border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-900"
          >
            Change folder
          </button>
        )}
        <button
          type="button"
          onClick={exportOhhoFile}
          className="rounded border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-900"
        >
          Share drivers
        </button>
        <button
          type="button"
          onClick={exportCsvFile}
          className="rounded border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-900"
        >
          Export .csv
        </button>
        <label className="cursor-pointer rounded border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-900">
          Import Excel / CSV
          <input
            type="file"
            accept={DRIVER_SPREADSHEET_ACCEPT}
            aria-label="Import Excel or CSV into Driver.ohho96"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) {
                return;
              }
              void importSpreadsheet(file);
            }}
          />
        </label>
        <label className="cursor-pointer rounded border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-900">
          {shareBusy ? "Importing..." : "Import drivers"}
          <input
            type="file"
            accept=".ohho,.ohho96,application/json"
            aria-label="Import shared drivers"
            className="hidden"
            disabled={shareBusy}
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (!file) {
                return;
              }
              void importSharedDrivers(file);
            }}
          />
        </label>
      </div>
      {spreadsheetMessage && <p className="mt-2 text-emerald-900">{spreadsheetMessage}</p>}
      {spreadsheetError && <p className="mt-2 text-red-700">{spreadsheetError}</p>}
      {children}
    </div>
  );
}
