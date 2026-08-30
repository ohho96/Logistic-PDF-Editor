import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { DriverProfile } from "@logistic-pdf/shared-types";
import { DriverFormModal } from "../components/DriverFormModal";
import { DriversTable } from "../components/DriversTable";
import { LocalDriverStorageBanner } from "../components/LocalDriverStorageBanner";
import { useLocalDrivers } from "../context/LocalDriverContext";
import { useDriverProfilesQuery } from "../hooks/use-driver-data";
import {
  DRIVER_IMPORT_TEMPLATE_CSV_FILENAME,
  DRIVER_IMPORT_TEMPLATE_XLSX_FILENAME,
  DRIVER_SPREADSHEET_ACCEPT,
  driverImportTemplateCsv,
  driverImportTemplateXlsx,
  formatDriverImportSummary,
} from "../lib/driver-import";

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  try {
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function DriverManagementPage() {
  const queryClient = useQueryClient();
  const { importDriversSpreadsheet } = useLocalDrivers();
  const [formMode, setFormMode] = useState<"add" | "edit" | null>(null);
  const [editingDriver, setEditingDriver] = useState<DriverProfile | null>(null);
  const [search, setSearch] = useState("");
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);

  const { data, isLoading, error, refetch } = useDriverProfilesQuery();

  const filteredDrivers = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) {
      return data ?? [];
    }
    return (data ?? []).filter(
      (driver) =>
        driver.name.toLowerCase().includes(query) ||
        driver.phoneNumber.includes(query) ||
        (driver.driverNumber ?? "").toLowerCase().includes(query) ||
        (driver.truckNumber ?? "").toLowerCase().includes(query) ||
        (driver.truckPlate ?? "").toLowerCase().includes(query) ||
        (driver.partnerNumber ?? "").toLowerCase().includes(query) ||
        (driver.firstName ?? "").toLowerCase().includes(query) ||
        (driver.lastName ?? "").toLowerCase().includes(query),
    );
  }, [data, search]);

  const handleSaved = (): void => {
    void queryClient.invalidateQueries({ queryKey: ["local-driver-profiles"] });
    void queryClient.invalidateQueries({ queryKey: ["local-drivers"] });
    void refetch();
  };

  const openEdit = (driver: DriverProfile): void => {
    setEditingDriver(driver);
    setFormMode("edit");
  };

  const importSpreadsheet = async (file: File): Promise<void> => {
    setImporting(true);
    setImportError(null);
    setImportMessage(null);
    try {
      const summary = await importDriversSpreadsheet(file);
      setImportMessage(formatDriverImportSummary(summary));
      handleSaved();
    } catch (error) {
      const message = error instanceof Error ? error.message : "Import failed";
      setImportError(message);
    } finally {
      setImporting(false);
    }
  };

  const downloadCsvTemplate = (): void => {
    setImportError(null);
    try {
      const csv = driverImportTemplateCsv();
      downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), DRIVER_IMPORT_TEMPLATE_CSV_FILENAME);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not download the CSV template";
      setImportError(message);
    }
  };

  const downloadExcelTemplate = async (): Promise<void> => {
    setImportError(null);
    try {
      const bytes = await driverImportTemplateXlsx();
      downloadBlob(
        new Blob([bytes], {
          type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        }),
        DRIVER_IMPORT_TEMPLATE_XLSX_FILENAME,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not download the Excel template";
      setImportError(message);
    }
  };

  return (
    <div className="mx-auto max-w-6xl p-8">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Drivers</h1>
          <p className="text-sm text-gray-500">
            Share drivers with another person, or import their file. Matching phone or driver #
            updates the existing row instead of adding a copy. Phone and driver # are required.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={downloadCsvTemplate}
            className="rounded border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Download CSV template
          </button>
          <button
            type="button"
            onClick={() => void downloadExcelTemplate()}
            className="rounded border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Download Excel template
          </button>
          <label className="cursor-pointer rounded border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50">
            {importing ? "Importing..." : "Import Excel / CSV"}
            <input
              type="file"
              accept={DRIVER_SPREADSHEET_ACCEPT}
              aria-label="Import Excel or CSV"
              className="hidden"
              disabled={importing}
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
          <button
            type="button"
            onClick={() => {
              setEditingDriver(null);
              setFormMode("add");
            }}
            className="rounded bg-logistics-500 px-4 py-2 text-sm font-medium text-white hover:bg-logistics-600"
          >
            Add driver
          </button>
        </div>
      </div>

      <LocalDriverStorageBanner />

      <div className="mb-4">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search by first name, last name, phone, driver #, truck, or partner #"
          className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm"
        />
      </div>

      {importMessage && <p className="mb-4 text-sm text-emerald-800">{importMessage}</p>}
      {importError && <p className="mb-4 text-sm text-red-600">{importError}</p>}

      {isLoading && <p className="text-gray-500">Loading drivers...</p>}
      {error && <p className="text-red-600">{(error as Error).message}</p>}

      {!isLoading && (
        <DriversTable drivers={filteredDrivers} onEdit={openEdit} />
      )}

      {formMode && (
        <DriverFormModal
          mode={formMode}
          driver={formMode === "edit" ? editingDriver ?? undefined : undefined}
          onClose={() => {
            setFormMode(null);
            setEditingDriver(null);
          }}
          onSaved={handleSaved}
        />
      )}
    </div>
  );
}
