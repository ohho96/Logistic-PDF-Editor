import type { PointerEvent, ReactNode } from "react";
import type { PdfRect, ScriptSlotKind } from "@logistic-pdf/shared-types";
import { rectToStyle } from "../lib/pdf-coords";
import { scriptFieldLabel } from "../lib/script-fields";

export type SignFillFrameKind = ScriptSlotKind;

/** empty = placement marker, preview = drag preview, filled = initials/signature applied */
export type SignFillFrameVariant = "empty" | "preview" | "filled";

export interface SignFillFrameProps {
  kind: SignFillFrameKind;
  rect: PdfRect;
  scale: number;
  label?: string;
  /** Text shown when kind is initials and variant is filled */
  initials?: string;
  /** Image URL or data URL when kind is signature and variant is filled */
  imageSrc?: string;
  variant?: SignFillFrameVariant;
  /** Allow click/tap to fill this frame */
  interactive?: boolean;
  /** Highlight frame (e.g. pending driver confirmation) */
  highlighted?: boolean;
  onClick?: () => void;
  onPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  onRemove?: () => void;
  className?: string;
}

function frameColors(kind: SignFillFrameKind): {
  border: string;
  bg: string;
  text: string;
  hint: string;
} {
  const hint = scriptFieldLabel(kind);
  switch (kind) {
    case "signature":
      return { border: "border-blue-500", bg: "bg-blue-500/10", text: "text-blue-800", hint };
    case "initials":
      return { border: "border-amber-500", bg: "bg-amber-500/10", text: "text-amber-900", hint };
    case "name":
      return { border: "border-emerald-500", bg: "bg-emerald-500/10", text: "text-emerald-900", hint };
    case "firstName":
      return { border: "border-lime-600", bg: "bg-lime-500/10", text: "text-lime-900", hint };
    case "lastName":
      return { border: "border-green-600", bg: "bg-green-500/10", text: "text-green-900", hint };
    case "date":
      return { border: "border-violet-500", bg: "bg-violet-500/10", text: "text-violet-900", hint };
    case "reference":
      return { border: "border-indigo-500", bg: "bg-indigo-500/10", text: "text-indigo-900", hint };
    case "phone":
      return { border: "border-cyan-500", bg: "bg-cyan-500/10", text: "text-cyan-900", hint };
    case "driverNumber":
      return { border: "border-sky-500", bg: "bg-sky-500/10", text: "text-sky-900", hint };
    case "truckNumber":
      return { border: "border-orange-500", bg: "bg-orange-500/10", text: "text-orange-900", hint };
    case "truckPlate":
      return { border: "border-rose-500", bg: "bg-rose-500/10", text: "text-rose-900", hint };
    case "prefill":
      return { border: "border-slate-600", bg: "bg-slate-500/15", text: "text-slate-900", hint };
    default:
      return { border: "border-gray-500", bg: "bg-gray-500/10", text: "text-gray-800", hint };
  }
}

export function SignFillFrame({
  kind,
  rect,
  scale,
  label,
  initials,
  imageSrc,
  variant = "empty",
  interactive = false,
  highlighted = false,
  onClick,
  onPointerDown,
  onRemove,
  className = "",
}: SignFillFrameProps) {
  const colors = frameColors(kind);
  const displayLabel = label ?? colors.hint;
  const isPreview = variant === "preview";
  const isFilled = variant === "filled";
  const pointerEvents = interactive || Boolean(onRemove) || Boolean(onPointerDown) ? "auto" : "none";
  const displayWidth = rect.width * scale;
  const displayHeight = rect.height * scale;
  const compact = displayWidth < 36 || displayHeight < 18;
  const borderClass = isPreview
    ? `${compact ? "border" : "border-2"} border-dashed ${colors.border}`
    : isFilled
      ? `${compact ? "border" : "border-2"} ${colors.border}`
      : `${compact ? "border" : "border-2"} border-dashed ${colors.border} ${colors.bg}`;

  const ringClass = highlighted ? "ring-2 ring-amber-400 ring-offset-1" : "";

  return (
    <div
      style={{ ...rectToStyle(rect, scale), pointerEvents }}
      className={`overflow-hidden rounded-sm ${borderClass} ${ringClass} ${className}`}
      onPointerDown={onPointerDown}
      onClick={interactive ? onClick : undefined}
      onKeyDown={
        interactive
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onClick?.();
              }
            }
          : undefined
      }
      role={interactive ? "button" : undefined}
      tabIndex={interactive ? 0 : undefined}
      aria-label={
        interactive
          ? `${displayLabel} frame — click to fill`
          : `${displayLabel} frame`
      }
    >
      <div
        className={`relative flex h-full w-full flex-col ${pointerEvents === "none" ? "pointer-events-none" : ""}`}
        style={{ pointerEvents }}
      >
        {isFilled && kind === "signature" && imageSrc ? (
          <img
            src={imageSrc}
            alt={displayLabel}
            className="h-full w-full object-contain p-0.5"
            draggable={false}
          />
        ) : isFilled && kind === "initials" && initials ? (
          <div className="flex h-full w-full items-center justify-center p-1">
            <span
              className={`font-semibold uppercase tracking-widest ${colors.text}`}
              style={{ fontSize: `min(${Math.max(rect.height * scale * 0.55, 12)}px, 100%)` }}
            >
              {initials}
            </span>
          </div>
        ) : (
          <div className={`flex h-full flex-col justify-between ${compact ? "p-0" : "p-1"} ${colors.text}`}>
            {!compact && (
              <span className="truncate text-[10px] font-semibold uppercase tracking-wide opacity-90">
                {displayLabel}
              </span>
            )}
            {interactive && !isPreview && !compact && (
              <span className="text-[10px] opacity-70">Tap to fill</span>
            )}
          </div>
        )}

        {onRemove && (
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            className={`absolute right-0 top-0 font-medium text-red-600 hover:bg-white ${
              compact
                ? "rounded-bl bg-white/80 px-0.5 text-[8px] leading-none"
                : "rounded-bl bg-white/90 px-1 text-[10px] shadow-sm"
            }`}
            aria-label={`Remove ${displayLabel}`}
          >
            ×
          </button>
        )}
      </div>
    </div>
  );
}

/** Overlay layer for stacking SignFillFrame components over a PDF canvas or image. */
export function SignFillFrameLayer({
  children,
  className = "",
}: {
  scale?: number;
  children: ReactNode;
  interactive?: boolean;
  className?: string;
}) {
  return (
    <div className={`absolute inset-0 pointer-events-none ${className}`}>
      {children}
    </div>
  );
}
