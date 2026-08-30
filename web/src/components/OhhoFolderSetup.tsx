import { useState, type ReactNode } from "react";
import { useLocalDrivers } from "../context/LocalDriverContext";
import {
  FolderPermissionDeniedError,
  FolderSetupCancelledError,
} from "../lib/local-driver-store";
import { OHHO_APP_FOLDER_NAME, OHHO_DRIVERS_FILENAME } from "../lib/ohho-format";

function setupErrorMessage(error: unknown, hasSavedFolder: boolean): string {
  if (error instanceof FolderPermissionDeniedError) {
    return "Chrome still needs permission for the saved ohho96 folder. Click Continue with saved folder, then Allow.";
  }
  if (error instanceof FolderSetupCancelledError) {
    if (hasSavedFolder) {
      return "The folder picker was closed. Your saved folder is unchanged. Use Continue with saved folder to load previous work.";
    }
    return "The folder picker was closed. Open Documents, select the ohho96 folder (not Documents itself), then click Open.";
  }
  if (error instanceof DOMException && error.name === "SecurityError") {
    return "This browser window cannot access folders. Open http://localhost:5173 in Chrome or Edge (not an in-app preview).";
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "Could not connect to Documents/ohho96";
}

function canPickFolders(): boolean {
  return typeof window !== "undefined" && window.isSecureContext && "showDirectoryPicker" in window;
}

export function OhhoFolderGate({ children }: { children: ReactNode }) {
  const { ready, folderConnected } = useLocalDrivers();

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4 text-sm text-gray-600">
        Preparing local storage...
      </div>
    );
  }

  if (folderConnected) {
    return children;
  }

  return <OhhoFolderSetup />;
}

function OhhoFolderSetup() {
  const { connectDocumentsFolder, reconnectSavedFolder, hasSavedFolder } = useLocalDrivers();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<"reconnect" | "choose" | null>(null);
  const pickerAvailable = canPickFolders();

  const runConnect = async (mode: "reconnect" | "choose"): Promise<void> => {
    setError(null);
    setLoading(mode);
    try {
      if (mode === "reconnect") {
        await reconnectSavedFolder();
        return;
      }
      await connectDocumentsFolder();
    } catch (err) {
      setError(setupErrorMessage(err, hasSavedFolder));
    } finally {
      setLoading(null);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-lg rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold text-logistics-700">
          {hasSavedFolder ? "Allow access to your saved folder" : "Set up Documents/ohho96"}
        </h1>
        {hasSavedFolder ? (
          <p className="mt-2 text-sm text-gray-600">
            Chrome asks for permission again after you leave the page. Continue with the saved{" "}
            <code className="rounded bg-gray-100 px-1">{OHHO_APP_FOLDER_NAME}</code> folder so
            previous drivers, scripts, and fills load. Choosing a different folder looks like work
            was not saved.
          </p>
        ) : (
          <p className="mt-2 text-sm text-gray-600">
            Chrome cannot open your whole Documents folder. Select the{" "}
            <code className="rounded bg-gray-100 px-1">{OHHO_APP_FOLDER_NAME}</code> folder inside it.
          </p>
        )}
        {!hasSavedFolder && (
          <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-gray-600">
            <li>
              Click <strong>Select ohho96 folder</strong> below.
            </li>
            <li>In the popup, open <strong>Documents</strong>.</li>
            <li>
              If <code className="rounded bg-gray-100 px-1">{OHHO_APP_FOLDER_NAME}</code> is missing,
              click <strong>New Folder</strong> and name it{" "}
              <code className="rounded bg-gray-100 px-1">{OHHO_APP_FOLDER_NAME}</code>.
            </li>
            <li>
              Select <strong>{OHHO_APP_FOLDER_NAME}</strong> — not Documents — then click{" "}
              <strong>Open</strong>.
            </li>
          </ol>
        )}
        <pre className="mt-3 overflow-x-auto rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-gray-700">
{`Documents/${OHHO_APP_FOLDER_NAME}/
  ${OHHO_DRIVERS_FILENAME}
  doc/          PDF or JPG templates
  scripts/      field markers
  out/          filled copies`}
        </pre>
        <p className="mt-3 text-xs text-gray-500">
          {hasSavedFolder
            ? "Only choose a different folder if you meant to start a new ohho96 directory."
            : "If Chrome says the folder contains system files, you selected Documents. Choose ohho96 instead."}
        </p>

        {error && (
          <div className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>
        )}

        {!pickerAvailable ? (
          <p className="mt-4 text-sm text-red-700">
            This window cannot write to Documents. Open{" "}
            <a className="underline" href="http://localhost:5173">
              http://localhost:5173
            </a>{" "}
            in Chrome or Edge.
          </p>
        ) : hasSavedFolder ? (
          <div className="mt-5 space-y-2">
            <button
              type="button"
              onClick={() => void runConnect("reconnect")}
              disabled={loading !== null}
              className="w-full rounded-lg bg-logistics-500 py-2 text-white disabled:opacity-50"
            >
              {loading === "reconnect" ? "Waiting for permission..." : "Continue with saved folder"}
            </button>
            <button
              type="button"
              onClick={() => void runConnect("choose")}
              disabled={loading !== null}
              className="w-full rounded-lg border border-gray-300 py-2 text-gray-700 disabled:opacity-50"
            >
              {loading === "choose" ? "Waiting for folder picker..." : "Choose a different folder"}
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void runConnect("choose")}
            disabled={loading !== null}
            className="mt-5 w-full rounded-lg bg-logistics-500 py-2 text-white disabled:opacity-50"
          >
            {loading === "choose" ? "Waiting for folder picker..." : "Select ohho96 folder"}
          </button>
        )}
      </div>
    </div>
  );
}
