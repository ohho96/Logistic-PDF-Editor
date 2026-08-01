import type { Tool } from "../hooks/useAnnotationTools";

interface DriverToolbarProps {
  activeTool: Tool;
  onToolChange: (tool: Tool) => void;
  selectedStamp: string;
  onStampChange: (stamp: string) => void;
  stampLabels: readonly string[];
  syncStatus: "connecting" | "connected" | "disconnected";
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  onSignTap: () => void;
}

export function DriverToolbar({
  activeTool,
  onToolChange,
  selectedStamp,
  onStampChange,
  stampLabels,
  syncStatus,
  currentPage,
  totalPages,
  onPageChange,
  onSignTap,
}: DriverToolbarProps) {
  const statusColor =
    syncStatus === "connected"
      ? "bg-green-500"
      : syncStatus === "connecting"
        ? "bg-yellow-500"
        : "bg-red-500";

  return (
    <div className="border-b border-gray-200 bg-white px-3 py-2 shadow-sm">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-sm font-medium text-gray-700">Driver signing</span>
        <div className="flex items-center gap-1.5">
          <div className={`h-2 w-2 rounded-full ${statusColor}`} />
          <span className="text-xs capitalize text-gray-500">{syncStatus}</span>
        </div>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-1">
        <button
          type="button"
          onClick={onSignTap}
          className="min-h-[44px] shrink-0 rounded-xl bg-logistics-500 px-5 text-base font-semibold text-white"
        >
          Sign
        </button>
        <button
          type="button"
          onClick={() => onToolChange("stamp")}
          className={`min-h-[44px] shrink-0 rounded-xl px-4 text-base font-medium ${
            activeTool === "stamp"
              ? "bg-logistics-500 text-white"
              : "bg-gray-100 text-gray-800"
          }`}
        >
          Stamp
        </button>
        <button
          type="button"
          onClick={() => onToolChange("select")}
          className={`min-h-[44px] shrink-0 rounded-xl px-4 text-base font-medium ${
            activeTool === "select"
              ? "bg-logistics-500 text-white"
              : "bg-gray-100 text-gray-800"
          }`}
        >
          Forms
        </button>
      </div>

      {activeTool === "stamp" && (
        <select
          value={selectedStamp}
          onChange={(e) => onStampChange(e.target.value)}
          className="mt-2 w-full min-h-[44px] rounded-lg border border-gray-300 px-3 text-base"
        >
          {stampLabels.map((label) => (
            <option key={label} value={label}>
              {label}
            </option>
          ))}
        </select>
      )}

      <div className="mt-2 flex items-center justify-between">
        <button
          type="button"
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          disabled={currentPage <= 1}
          className="min-h-[44px] rounded-lg bg-gray-100 px-4 text-base disabled:opacity-40"
        >
          Prev
        </button>
        <span className="text-sm text-gray-600">
          Page {currentPage} of {totalPages}
        </span>
        <button
          type="button"
          onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
          disabled={currentPage >= totalPages}
          className="min-h-[44px] rounded-lg bg-gray-100 px-4 text-base disabled:opacity-40"
        >
          Next
        </button>
      </div>
    </div>
  );
}
