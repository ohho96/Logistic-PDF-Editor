import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "../context/AuthContext";
import { createSigningApi } from "../lib/signing-api";

export function DriversPage() {
  const { token, isAuthenticated, login } = useAuth();
  const api = createSigningApi(token);
  const queryClient = useQueryClient();

  const [driverNumber, setDriverNumber] = useState("");
  const [name, setName] = useState("");
  const [phoneNumber, setPhoneNumber] = useState("");
  const [truckNumber, setTruckNumber] = useState("");
  const [plateNumber, setPlateNumber] = useState("");

  const { data, isLoading, error } = useQuery({
    queryKey: ["drivers", token],
    queryFn: () => api.listDrivers(),
    enabled: isAuthenticated,
  });

  const createMutation = useMutation({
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
      void queryClient.invalidateQueries({ queryKey: ["drivers"] });
    },
  });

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
    createMutation.mutate();
  };

  return (
    <div className="mx-auto max-w-5xl p-6 sm:p-8">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-500">
            Fleet records
          </p>
          <h1 className="text-3xl font-bold text-slate-900">Drivers</h1>
        </div>
        <Link to="/documents" className="text-sm text-logistics-600 hover:underline">
          ← Documents
        </Link>
      </div>

      <div className="grid gap-8 lg:grid-cols-[1.1fr_1fr]">
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="mb-4 text-lg font-semibold">Saved drivers</h2>
          {isLoading && <p className="text-slate-500">Loading…</p>}
          {error && <p className="text-red-600">{(error as Error).message}</p>}
          <div className="space-y-3">
            {(data?.items ?? []).map((driver) => (
              <div
                key={driver.driverId}
                className="rounded-xl border border-slate-100 bg-slate-50 px-4 py-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-slate-900">{driver.name}</p>
                    <p className="text-sm text-slate-500">
                      #{driver.driverNumber} · {driver.phoneNumber}
                    </p>
                  </div>
                  <p className="text-xs font-medium text-slate-600">
                    {driver.truckNumber} / {driver.plateNumber}
                  </p>
                </div>
              </div>
            ))}
            {(data?.items ?? []).length === 0 && !isLoading && (
              <p className="text-sm text-slate-500">
                No drivers yet. Add one here or collect details from a signing link.
              </p>
            )}
          </div>
        </section>

        <form
          onSubmit={onSubmit}
          className="rounded-2xl border border-slate-200 bg-white p-5"
        >
          <h2 className="mb-4 text-lg font-semibold">Add / update driver</h2>
          <div className="space-y-3">
            <Field label="Driver number" value={driverNumber} onChange={setDriverNumber} required />
            <Field label="Full name" value={name} onChange={setName} required />
            <Field label="Phone number" value={phoneNumber} onChange={setPhoneNumber} required />
            <Field label="Truck number" value={truckNumber} onChange={setTruckNumber} required />
            <Field label="Plate number" value={plateNumber} onChange={setPlateNumber} required />
          </div>
          {createMutation.error && (
            <p className="mt-3 text-sm text-red-600">
              {(createMutation.error as Error).message}
            </p>
          )}
          <button
            type="submit"
            disabled={createMutation.isPending}
            className="mt-5 w-full rounded-xl bg-logistics-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
          >
            Save driver
          </button>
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
