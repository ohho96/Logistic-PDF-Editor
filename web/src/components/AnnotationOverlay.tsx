import type { Annotation, PdfRect } from "@logistic-pdf/shared-types";

interface AnnotationOverlayProps {
  annotations: Annotation[];
  currentPage: number;
  scale: number;
  freehandPoints?: { x: number; y: number }[];
}

function rectToStyle(rect: PdfRect, scale: number): React.CSSProperties {
  return {
    position: "absolute",
    left: rect.x * scale,
    top: rect.y * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  };
}

export function AnnotationOverlay({
  annotations,
  currentPage,
  scale,
  freehandPoints = [],
}: AnnotationOverlayProps) {
  const pageAnnotations = annotations.filter((a) => a.page === currentPage);

  return (
    <div className="pointer-events-none absolute inset-0">
      {pageAnnotations.map((annotation) => {
        switch (annotation.payload.kind) {
          case "highlight":
            return (
              <div
                key={annotation.id}
                style={{
                  ...rectToStyle(annotation.payload.rect, scale),
                  backgroundColor: annotation.payload.color,
                }}
                className="rounded-sm"
              />
            );

          case "stamp":
            return (
              <div
                key={annotation.id}
                style={rectToStyle(annotation.payload.rect, scale)}
                className="flex items-center justify-center rounded border-2 border-red-600 font-bold text-red-600 opacity-80"
              >
                {annotation.payload.label}
              </div>
            );

          case "freehand":
            return (
              <svg
                key={annotation.id}
                className="absolute inset-0 h-full w-full"
                style={{ overflow: "visible" }}
              >
                <polyline
                  points={annotation.payload.points
                    .map((p) => `${p.x * scale},${p.y * scale}`)
                    .join(" ")}
                  fill="none"
                  stroke={annotation.payload.color}
                  strokeWidth={annotation.payload.strokeWidth * scale}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            );

          case "signature":
            return (
              <div
                key={annotation.id}
                style={rectToStyle(annotation.payload.rect, scale)}
                className={
                  annotation.payload.pendingDriverConfirmation && !annotation.payload.confirmedAt
                    ? "rounded ring-2 ring-amber-400"
                    : undefined
                }
              >
                {annotation.payload.imageDataUrl ? (
                  <img
                    src={annotation.payload.imageDataUrl}
                    alt={`Signature by ${annotation.payload.signerName}`}
                    className="h-full w-full object-contain"
                  />
                ) : null}
              </div>
            );

          default:
            return null;
        }
      })}

      {freehandPoints.length > 1 && (
        <svg className="absolute inset-0 h-full w-full" style={{ overflow: "visible" }}>
          <polyline
            points={freehandPoints.map((p) => `${p.x * scale},${p.y * scale}`).join(" ")}
            fill="none"
            stroke="#000000"
            strokeWidth={2 * scale}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </div>
  );
}
