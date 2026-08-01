import { useMemo, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDefinition, CellComponent } from "tabulator-tables";
import type { Driver } from "@logistic-pdf/shared-types";
import { useAuth } from "../context/AuthContext";
import { createSigningApi } from "../lib/signing-api";
import { DataTable } from "../components/DataTable";

type DriverRow = Driver & Record<string, unknown>;

export function DriversPage() {
  const { token, isAuthenticated, login } = useAuth();
  const api = createSigningApi(token);
  const queryClient = useQueryClient();

  const [driverNumber, setDriverNumber] = useState("");
  const [name, setName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [truckNumber, setTruckNumber] = useState("");
  const [plateNumber, setPlateNumber] = useState("");
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["drivers", token],
    queryFn: () => api.listDrivers(),
    enabled: isAuthenticated,
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      api.createDriver({
        driverNumber,
        name,
        phoneNumber,
        truckNumber,
        plateNumber,
      }),
    onSuccess: () => {
      setDriverNumber("");
      setName("");
      setPhoneNumber("");
      setTruckNumber("");
      setPlateNumber("");
      setSelectedDriverId(null);
      void queryClient.invalidateQueries({ queryKey: ["drivers"] });
    },
  });

  const editMutation = useMutation({
    mutationFn: (driver: Driver) =>
      api.createDriver({
        driverNumber: driver.driverNumber,
        name: driver.name,
        phoneNumber: driver.phoneNumber,
        truckNumber: driver.truckNumber,
        plateNumber: driver.plateNumber,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["drivers"] });
    },
  });

  const rows = useMemo<DriverRow[]>(
    () => (data?.items ?? []).map((driver) => ({ ...driver })),
    [data?.items],
  );

  const columns = useMemo<ColumnDefinition[]>(
    () => [
      {
        title: "Driver #",
        field: "driverNumber",
        headerFilter: "input",
        width: 120,
      },
      {
        title: "Name",
        field: "name",
        headerFilter: "input",
        editor: "input",
        formatter: (cell: CellComponent) => {
          const value = String(cell.getValue() ?? "");
          return selectedDriverId === (cell.getData() as Driver).driverId
            ? `<strong>${escapeHtml(value)}</strong>`
            : escapeHtml(value);
        },
      },
      {
        title: "Phone",
        field: "phoneNumber",
        headerFilter: "input",
        editor: "input",
        width: 140,
      },
      {
        title: "Truck #",
        field: "truckNumber",
        headerFilter: "input",
        editor: "input",
        width: 110,
      },
      {
        title: "Plate",
        field: "plateNumber",
        headerFilter: "input",
        editor: "input",
        width: 110,
      },
      {
        title: "Updated",
        field: "updatedAt",
        width: 150,
        formatter: (cell: CellComponent) => {
          const raw = cell.getValue();
          if (typeof raw !== "string") {
            return "";
          }
          return new Date(raw).toLocaleDateString();
        },
      },
    ],
    [selectedDriverId],
  );

  if (!isAuthenticated) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4 bg-slate-50">
        <h1 className="text-3xl font-bold text-logistics-700">Logistic PDF Editor</h1>
        <button
          type="button"
          onClick={() => void login("dispatcher-1", "dispatcher")}
          className="rounded bg-logistics-500 px-4 py-2 text-white"
        >
          Login as Dispatcher
        </button>
      </div>
    );
  }

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    saveMutation.mutate();
  };

  const loadIntoForm = (driver: Driver) => {
    setSelectedDriverId(driver.driverId);
    setDriverNumber(driver.driverNumber);
    setName(driver.name);
    setPhoneNumber(driver.phoneNumber);
    setTruckNumber(driver.truckNumber);
    setPlateNumber(driver.plateNumber);
  };

  return (
    <div className="mx-auto max-w-6xl p-6 sm:p-8">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
            Fleet records
          </p>
          <h1 className="text-3xl font-bold text-slate-900">Drivers</h1>
          <p className="mt-1 text-sm text-slate-500">
            Filter, sort, and edit driver records in the table. Click a row to load the form.
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <Link to="/documents" className="text-logistics-600 hover:underline">
            ← Documents
          </Link>
          <Link to="/signing-scripts" className="text-slate-500 hover:underline">
            Scripts
          </Link>
        </div>
      </div>

      <div className="grid gap-8 xl:grid-cols-[1.6fr_1fr]">
        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-semibold">Driver directory</h2>
            {isLoading && <span className="text-sm text-slate-500">Loading…</span>}
          </div>
          {error && <p className="mb-3 text-red-600">{(error as Error).message}</p>}
          {editMutation.error && (
            <p className="mb-3 text-sm text-red-600">
              {(editMutation.error as Error).message}
            </p>
          )}
          <DataTable
            data={rows}
            columns={columns}
            emptyText="No drivers yet"
            onRowClick={(row) => loadIntoForm(row as Driver)}
            events={{
              cellEdited: (cell) => {
                const driver = cell.getData() as Driver;
                editMutation.mutate(driver);
              },
            }}
          />
        </section>

        <form
          onSubmit={onSubmit}
          className="rounded-2xl border border-slate-200 bg-white p-5"
        >
          <h2 className="mb-4 text-lg font-semibold">
            {selectedDriverId ? "Update driver" : "Add driver"}
          </h2>
          <div className="space-y-3">
            <Field label="Driver number" value={driverNumber} onChange={setDriverNumber} required />
            <Field label="Full name" value={name} onChange={setName} required />
            <Field label="Phone number" value={phoneNumber} onChange={setPhoneNumber} required />
            <Field label="Truck number" value={truckNumber} onChange={setTruckNumber} required />
            <Field label="Plate number" value={plateNumber} onChange={setPlateNumber} required />
          </div>
          {saveMutation.error && (
            <p className="mt-3 text-sm text-red-600">
              {(saveMutation.error as Error).message}
            </p>
          )}
          <div className="mt-5 flex gap-2">
            {selectedDriverId && (
              <button
                type="button"
                onClick={() => {
                  setSelectedDriverId(null);
                  setDriverNumber("");
                  setName("");
                  setPhoneNumber("");
                  setTruckNumber("");
                  setPlateNumber("");
                }}
                className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-700"
              >
                Clear
              </button>
            )}
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="flex-1 rounded-xl bg-logistics-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
            >
              {selectedDriverId ? "Save changes" : "Add driver"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  required,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block font-medium text-slate-700">{label}</span>
      <input
        value={value}
        required={required}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-xl border border-slate-200 px-3 py-2 outline-none ring-amber-500 focus:ring-2"
      />
    </label>
  );
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
