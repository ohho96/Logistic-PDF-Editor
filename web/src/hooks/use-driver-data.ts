import { useQuery } from "@tanstack/react-query";
import type {
  DriverProfile,
  DriverRecord,
  InitialDocument,
  SigningScript,
} from "@logistic-pdf/shared-types";
import { useLocalDrivers } from "../context/LocalDriverContext";

export function useDriverProfilesQuery(enabled = true) {
  const { ready, store } = useLocalDrivers();

  return useQuery({
    queryKey: ["local-driver-profiles"],
    queryFn: (): DriverProfile[] => store.listDriverProfiles(),
    enabled: enabled && ready,
  });
}

export function useDriverRecordsQuery(enabled = true) {
  const { ready, store } = useLocalDrivers();

  return useQuery({
    queryKey: ["local-drivers"],
    queryFn: (): { items: DriverRecord[] } => ({
      items: store.listDriverRecords(),
    }),
    enabled: enabled && ready,
  });
}

export function useLocalOhhoDocumentsQuery(enabled = true, templatesOnly = false) {
  const { ready, folderConnected, docs } = useLocalDrivers();

  return useQuery({
    queryKey: ["local-ohho-docs", templatesOnly ? "templates" : "all"],
    queryFn: (): { items: InitialDocument[] } => ({
      items: templatesOnly ? docs.listTemplateDocuments() : docs.listDocuments(),
    }),
    enabled: enabled && ready && folderConnected,
  });
}

export function useLocalOhhoScriptsQuery(enabled = true) {
  const { ready, folderConnected, scripts } = useLocalDrivers();

  return useQuery({
    queryKey: ["local-ohho-scripts"],
    queryFn: (): { items: SigningScript[] } => ({
      items: scripts.listScripts(),
    }),
    enabled: enabled && ready && folderConnected,
  });
}

export function useFillStateQuery(enabled = true) {
  const { ready, folderConnected, store } = useLocalDrivers();

  return useQuery({
    queryKey: ["local-ohho-fills"],
    queryFn: () => store.listFillState(),
    enabled: enabled && ready && folderConnected,
  });
}
