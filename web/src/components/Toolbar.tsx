import type { UserRole } from "@logistic-pdf/shared-types";
import { ROLE_PERMISSIONS } from "@logistic-pdf/shared-types";
import type { Tool } from "../hooks/useAnnotationTools";

interface ToolbarProps {
  activeTool: Tool;
  onToolChange: (tool: Tool) => void;
  selectedStamp: string;
  onStampChange: (stamp: string) => void;
  stampLabels: readonly string[];
  role: UserRole;
  syncStatus: "connecting" | "connected" | "disconnected";
  onZoomIn: () => void;
  onZoomOut: () => void;
  currentPage: number;
  totalPages: number;
  onPageChange: (page: number) => void;
  drivers?: { phoneNumber: string; name: string; signatureUrl?: string }[];
  selectedDriverPhone?: string;
  onDriverChange?: (phoneNumber: string) => void;
}

export function Toolbar({
  activeTool,
  onToolChange,
  selectedStamp,
  onStampChange,
  stampLabels,
  role,
  syncStatus,
  onZoomIn,
  onZoomOut,
  currentPage,
  totalPages,
  onPageChange,
  drivers = [],
  selectedDriverPhone = "",
  onDriverChange,
}: ToolbarProps) {
  const permissions = ROLE_PERMISSIONS[role];

  const tools: { id: Tool; label: string; enabled: boolean }[] = [
    { id: "select", label: "Select", enabled: true },
    { id: "highlight", label: "Highlight", enabled: permissions.canAnnotate },
    { id: "stamp", label: "Stamp", enabled: permissions.canAnnotate },
    { id: "freehand", label: "Draw", enabled: permissions.canAnnotate },
    { id: "signature", label: "Sign", enabled: permissions.canFillForms },
    {
      id: "placeDriverSignature",
      label: "Place driver sig",
      enabled: permissions.canFillForms && role === "dispatcher",
    },
  ];

  const statusColor =
    syncStatus === "connected"
      ? "bg-green-500"
      : syncStatus === "connecting"
        ? "bg-yellow-500"
        : "bg-red-500";

  return (
    <div className="flex items-center gap-2 border-b border-gray-200 bg-white px-4 py-2 shadow-sm">
      <div className="flex items-center gap-1">
        {tools.map((tool) => (
          <button
            key={tool.id}
            type="button"
            disabled={!tool.enabled}
            onClick={() => onToolChange(tool.id)}
            className={`rounded px-3 py-1.5 text-sm font-medium transition-colors ${
              activeTool === tool.id
                ? "bg-logistics-500 text-white"
                : "bg-gray-100 text-gray-700 hover:bg-gray-200 disabled:opacity-40"
            }`}
          >
            {tool.label}
          </button>
        ))}
      </div>

      {activeTool === "stamp" && permissions.canAnnotate && (
        <select
          value={selectedStamp}
          onChange={(e) => onStampChange(e.target.value)}
          className="rounded border border-gray-300 px-2 py-1 text-sm"
        >
          {stampLabels.map((label) => (
            <option key={label} value={label}>
              {label}
            </option>
          ))}
        </select>
      )}

      {activeTool === "placeDriverSignature" && role === "dispatcher" && (
        <select
          value={selectedDriverPhone}
          onChange={(e) => onDriverChange?.(e.target.value)}
          className="max-w-[180px] rounded border border-gray-300 px-2 py-1 text-sm"
        >
          <option value="">Select driver...</option>
          {drivers
            .filter((driver) => Boolean(driver.signatureUrl))
            .map((driver) => (
              <option key={driver.phoneNumber} value={driver.phoneNumber}>
                {driver.name}
              </option>
            ))}
        </select>
      )}

      <div className="ml-auto flex items-center gap-3">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
            disabled={currentPage <= 1}
            className="rounded bg-gray-100 px-2 py-1 text-sm hover:bg-gray-200 disabled:opacity-40"
          >
            Prev
          </button>
          <span className="text-sm text-gray-600">
            {currentPage} / {totalPages}
          </span>
          <button
            type="button"
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
            disabled={currentPage >= totalPages}
            className="rounded bg-gray-100 px-2 py-1 text-sm hover:bg-gray-200 disabled:opacity-40"
          >
            Next
          </button>
        </div>

        <button type="button" onClick={onZoomOut} className="rounded bg-gray-100 px-2 py-1 text-sm hover:bg-gray-200">
          -
        </button>
        <button type="button" onClick={onZoomIn} className="rounded bg-gray-100 px-2 py-1 text-sm hover:bg-gray-200">
          +
        </button>

        <div className="flex items-center gap-1.5">
          <div className={`h-2 w-2 rounded-full ${statusColor}`} />
          <span className="text-xs text-gray-500 capitalize">{syncStatus}</span>
        </div>

        <span className="rounded bg-gray-100 px-2 py-0.5 text-xs font-medium capitalize text-gray-600">
          {role}
        </span>
      </div>
    </div>
  );
}
