import { useState, type ReactNode } from "react";
import { useLocalDrivers } from "../context/LocalDriverContext";
import { FolderSetupCancelledError } from "../lib/local-driver-store";
import { OHHO_APP_FOLDER_NAME, OHHO_DRIVERS_FILENAME } from "../lib/ohho-format";

function setupErrorMessage(error: unknown): string {
  if (error instanceof FolderSetupCancelledError) {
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
  const { connectDocumentsFolder } = useLocalDrivers();
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const pickerAvailable = canPickFolders();

  const handleConnect = async (): Promise<void> => {
    setError(null);
    setLoading(true);
    try {
      await connectDocumentsFolder();
    } catch (err) {
      setError(setupErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50 p-4">
      <div className="w-full max-w-lg rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
        <h1 className="text-2xl font-bold text-logistics-700">Set up Documents/ohho96</h1>
        <p className="mt-2 text-sm text-gray-600">
          Chrome cannot open your whole Documents folder. Select the{" "}
          <code className="rounded bg-gray-100 px-1">{OHHO_APP_FOLDER_NAME}</code> folder inside it.
        </p>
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
        <pre className="mt-3 overflow-x-auto rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-gray-700">
{`Documents/${OHHO_APP_FOLDER_NAME}/
  ${OHHO_DRIVERS_FILENAME}
  doc/          PDF or JPG templates
  scripts/      field markers
  out/          filled copies`}
        </pre>
        <p className="mt-3 text-xs text-gray-500">
          If Chrome says the folder contains system files, you selected Documents. Choose ohho96
          instead.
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
        ) : (
          <button
            type="button"
            onClick={() => void handleConnect()}
            disabled={loading}
            className="mt-5 w-full rounded-lg bg-logistics-500 py-2 text-white disabled:opacity-50"
          >
            {loading ? "Waiting for folder picker..." : "Select ohho96 folder"}
          </button>
        )}
      </div>
    </div>
  );
}
