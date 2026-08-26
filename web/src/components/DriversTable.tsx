import type { DriverProfile } from "@logistic-pdf/shared-types";

interface DriversTableProps {
  drivers: DriverProfile[];
  onEdit: (driver: DriverProfile) => void;
}

function cell(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  return trimmed || "—";
}

export function DriversTable({ drivers, onEdit }: DriversTableProps) {
  if (drivers.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-8 text-center text-gray-600">
        No drivers yet. Download a CSV or Excel template, fill it in, then import.
      </p>
    );
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
      <table className="min-w-full text-left text-sm">
        <thead className="bg-gray-50 text-xs uppercase text-gray-500">
          <tr>
            <th className="px-3 py-2 font-medium">Driver #</th>
            <th className="px-3 py-2 font-medium">First name</th>
            <th className="px-3 py-2 font-medium">Last name</th>
            <th className="px-3 py-2 font-medium">Phone</th>
            <th className="px-3 py-2 font-medium">Truck #</th>
            <th className="px-3 py-2 font-medium">Plate</th>
            <th className="px-3 py-2 font-medium">Partner #</th>
            <th className="px-3 py-2 font-medium" />
          </tr>
        </thead>
        <tbody>
          {drivers.map((driver) => (
            <tr
              key={driver.phoneNumber}
              className="cursor-pointer border-t border-gray-100 hover:bg-logistics-50"
              onClick={() => onEdit(driver)}
            >
              <td className="px-3 py-2">{cell(driver.driverNumber)}</td>
              <td className="px-3 py-2 font-medium">{cell(driver.firstName)}</td>
              <td className="px-3 py-2 font-medium">{cell(driver.lastName)}</td>
              <td className="px-3 py-2">{cell(driver.phoneNumber)}</td>
              <td className="px-3 py-2">{cell(driver.truckNumber)}</td>
              <td className="px-3 py-2">{cell(driver.truckPlate)}</td>
              <td className="px-3 py-2">{cell(driver.partnerNumber)}</td>
              <td className="px-3 py-2 text-right">
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onEdit(driver);
                  }}
                  className="rounded bg-logistics-100 px-2 py-1 text-xs font-medium text-logistics-700"
                >
                  Edit
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
