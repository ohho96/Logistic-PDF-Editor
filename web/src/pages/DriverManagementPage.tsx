import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import type { DriverProfile } from "@logistic-pdf/shared-types";
import { useAuth } from "../context/AuthContext";
import { createApiClient } from "../lib/api-client";
import { DriverEditModal } from "../components/DriverEditModal";

export function DriverManagementPage() {
  const { token, isAuthenticated, login, role, logout } = useAuth();
  const api = createApiClient(token);
  const [editingDriver, setEditingDriver] = useState<DriverProfile | null>(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ["drivers", token],
    queryFn: async () => {
      const list = await api.listDrivers();
      const profiles = await Promise.all(
        list.items.map((driver) => api.getDriver(driver.phoneNumber)),
      );
      return profiles;
    },
    enabled: isAuthenticated && role === "dispatcher",
  });

  if (!isAuthenticated) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-4">
        <h1 className="text-2xl font-bold">Driver management</h1>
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

  if (role !== "dispatcher") {
    return (
      <div className="mx-auto max-w-2xl p-8 text-center">
        <p className="text-gray-600">Only dispatchers can manage drivers.</p>
        <Link to="/documents" className="mt-4 inline-block text-logistics-500 hover:underline">
          Back to documents
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl p-8">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <Link to="/documents" className="text-sm text-logistics-500 hover:underline">
            ← Documents
          </Link>
          <h1 className="mt-1 text-2xl font-bold">Drivers</h1>
          <p className="text-sm text-gray-500">Manage initials and saved signatures</p>
        </div>
        <button
          type="button"
          onClick={logout}
          className="rounded border border-gray-300 px-4 py-2 text-sm text-gray-700"
        >
          Logout
        </button>
      </div>

      {isLoading && <p className="text-gray-500">Loading drivers...</p>}
      {error && <p className="text-red-600">{(error as Error).message}</p>}

      <div className="space-y-2">
        {(data ?? []).map((driver) => (
          <div
            key={driver.phoneNumber}
            className="flex items-center justify-between rounded-lg border border-gray-200 bg-white p-4"
          >
            <div>
              <h2 className="font-semibold">{driver.name}</h2>
              <p className="text-sm text-gray-500">
                {driver.phoneNumber}
                {driver.initials ? ` · ${driver.initials}` : ""}
              </p>
            </div>
            <div className="flex items-center gap-3">
              {driver.signatureUrl ? (
                <img
                  src={driver.signatureUrl}
                  alt=""
                  className="h-8 max-w-[100px] object-contain"
                />
              ) : (
                <span className="text-xs text-gray-400">No signature</span>
              )}
              <button
                type="button"
                onClick={() => setEditingDriver(driver)}
                className="rounded bg-logistics-100 px-3 py-1.5 text-xs font-medium text-logistics-700"
              >
                Edit
              </button>
            </div>
          </div>
        ))}

        {(data ?? []).length === 0 && !isLoading && (
          <p className="text-center text-gray-500">
            No drivers registered yet. Register one when sending a document to a driver.
          </p>
        )}
      </div>

      {editingDriver && (
        <DriverEditModal
          driver={editingDriver}
          token={token}
          onClose={() => setEditingDriver(null)}
        />
      )}
    </div>
  );
}
