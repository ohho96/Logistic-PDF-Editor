import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { DriverImportSummary } from "../lib/driver-import";
import { LOCAL_ACTOR } from "../lib/local-actor";
import { localDriverStore } from "../lib/local-driver-store";
import { localDocStore } from "../lib/local-doc-store";
import { localScriptStore } from "../lib/local-script-store";

interface LocalDriverContextValue {
  ready: boolean;
  folderConnected: boolean;
  hasSavedFolder: boolean;
  storageLocationLabel: string;
  supportsDocumentsFolder: boolean;
  connectDocumentsFolder: () => Promise<void>;
  reconnectSavedFolder: () => Promise<void>;
  importOhhoFile: (file: File) => Promise<DriverImportSummary>;
  importDriversSpreadsheet: (file: File) => Promise<DriverImportSummary>;
  exportOhhoFile: () => void;
  exportCsvFile: () => void;
  store: typeof localDriverStore;
  docs: typeof localDocStore;
  scripts: typeof localScriptStore;
}

const LocalDriverContext = createContext<LocalDriverContextValue | null>(null);

export function LocalDriverProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [ready, setReady] = useState(false);
  const [folderConnected, setFolderConnected] = useState(false);
  const [hasSavedFolder, setHasSavedFolder] = useState(false);
  const [storageLocationLabel, setStorageLocationLabel] = useState("");

  useEffect(() => {
    let cancelled = false;

    void localDriverStore
      .initialize()
      .catch((error: unknown) => {
        console.error("Local driver store failed to initialize", error);
      })
      .finally(() => {
        if (cancelled) {
          return;
        }
        setReady(true);
        setFolderConnected(localDriverStore.isFolderConnected);
        setHasSavedFolder(localDriverStore.hasSavedFolder);
        setStorageLocationLabel(localDriverStore.storageLocationLabel);
      });

    const unsubscribe = localDriverStore.subscribe(() => {
      setFolderConnected(localDriverStore.isFolderConnected);
      setHasSavedFolder(localDriverStore.hasSavedFolder);
      setStorageLocationLabel(localDriverStore.storageLocationLabel);
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    const invalidate = (): void => {
      void queryClient.invalidateQueries({ queryKey: ["local-driver-profiles"] });
      void queryClient.invalidateQueries({ queryKey: ["local-drivers"] });
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-docs"] });
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-scripts"] });
      void queryClient.invalidateQueries({ queryKey: ["local-ohho-fills"] });
    };
    const unsubDrivers = localDriverStore.subscribe(invalidate);
    const unsubDocs = localDocStore.subscribe(invalidate);
    const unsubScripts = localScriptStore.subscribe(invalidate);
    return () => {
      unsubDrivers();
      unsubDocs();
      unsubScripts();
    };
  }, [queryClient]);

  const value = useMemo<LocalDriverContextValue>(
    () => ({
      ready,
      folderConnected,
      hasSavedFolder,
      storageLocationLabel,
      supportsDocumentsFolder: localDriverStore.supportsDocumentsFolder,
      connectDocumentsFolder: () => localDriverStore.connectDocumentsFolder(),
      reconnectSavedFolder: () => localDriverStore.reconnectSavedFolder(),
      importOhhoFile: (file) => localDriverStore.importOhhoFile(file),
      importDriversSpreadsheet: (file) =>
        localDriverStore.importDriversFromSpreadsheet(file, LOCAL_ACTOR),
      exportOhhoFile: () => localDriverStore.exportOhhoFile(),
      exportCsvFile: () => localDriverStore.exportCsvFile(),
      store: localDriverStore,
      docs: localDocStore,
      scripts: localScriptStore,
    }),
    [ready, folderConnected, hasSavedFolder, storageLocationLabel],
  );

  return <LocalDriverContext.Provider value={value}>{children}</LocalDriverContext.Provider>;
}

export function useLocalDrivers(): LocalDriverContextValue {
  const context = useContext(LocalDriverContext);
  if (!context) {
    throw new Error("useLocalDrivers must be used within LocalDriverProvider");
  }
  return context;
}
