import { useRef, useEffect, useState, useCallback } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { Annotation, UserRole } from "@logistic-pdf/shared-types";
import { setFormFieldValue, lockFormField, unlockFormField } from "@logistic-pdf/shared-types";
import type { YjsSyncProvider } from "../lib/yjs-provider";
import type { PdfFormField } from "../lib/pdf-loader";
import { renderPageToCanvas } from "../lib/pdf-loader";
import { AnnotationOverlay } from "./AnnotationOverlay";
import { FormFieldOverlay } from "./FormFieldOverlay";
import type { Tool } from "../hooks/useAnnotationTools";

interface PdfViewerProps {
  pdf: PDFDocumentProxy;
  provider: YjsSyncProvider;
  annotations: Annotation[];
  formValues: Map<string, import("@logistic-pdf/shared-types").FormFieldValue>;
  formFields: PdfFormField[];
  role: UserRole;
  userId: string;
  currentPage: number;
  scale: number;
  activeTool: Tool;
  selectedStamp: string;
  onHighlight: (rect: { x: number; y: number; width: number; height: number }) => void;
  onStamp: (rect: { x: number; y: number; width: number; height: number }) => void;
  onSignature: (rect: { x: number; y: number; width: number; height: number }) => void;
  onPlaceDriverSignature?: (rect: { x: number; y: number; width: number; height: number }) => void;
  freehandPoints: { x: number; y: number }[];
  onStartFreehand: (point: { x: number; y: number }) => void;
  onContinueFreehand: (point: { x: number; y: number }) => void;
  onEndFreehand: () => void;
  isDrawing: boolean;
}

export function PdfViewer({
  pdf,
  provider,
  annotations,
  formValues,
  formFields,
  role,
  userId,
  currentPage,
  scale,
  activeTool,
  freehandPoints,
  onStartFreehand,
  onContinueFreehand,
  onEndFreehand,
  isDrawing,
  onHighlight,
  onStamp,
  onSignature,
  onPlaceDriverSignature,
}: PdfViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dragStart, setDragStart] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    void renderPageToCanvas(pdf, currentPage, canvas, scale).catch(console.error);
  }, [pdf, currentPage, scale]);

  const getPdfCoords = useCallback(
    (clientX: number, clientY: number): { x: number; y: number } | null => {
      const canvas = canvasRef.current;
      if (!canvas) {
        return null;
      }

      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;

      return {
        x: ((clientX - rect.left) * scaleX) / scale,
        y: ((clientY - rect.top) * scaleY) / scale,
      };
    },
    [scale],
  );

  const handlePointerDown = (clientX: number, clientY: number): void => {
    const coords = getPdfCoords(clientX, clientY);
    if (!coords) {
      return;
    }

    if (activeTool === "freehand") {
      onStartFreehand(coords);
      return;
    }

    if (
      activeTool === "highlight" ||
      activeTool === "stamp" ||
      activeTool === "signature" ||
      activeTool === "placeDriverSignature"
    ) {
      setDragStart(coords);
    }
  };

  const handlePointerMove = (clientX: number, clientY: number): void => {
    const coords = getPdfCoords(clientX, clientY);
    if (!coords) {
      return;
    }

    if (isDrawing) {
      onContinueFreehand(coords);
    }
  };

  const handlePointerUp = (clientX: number, clientY: number): void => {
    if (isDrawing) {
      onEndFreehand();
      return;
    }

    if (!dragStart) {
      return;
    }

    const coords = getPdfCoords(clientX, clientY);
    if (!coords) {
      setDragStart(null);
      return;
    }

    const rect = {
      x: Math.min(dragStart.x, coords.x),
      y: Math.min(dragStart.y, coords.y),
      width: Math.abs(coords.x - dragStart.x),
      height: Math.abs(coords.y - dragStart.y),
    };

    if (rect.width < 5 && rect.height < 5) {
      rect.width = 160;
      rect.height = 50;
    }

    switch (activeTool) {
      case "highlight":
        onHighlight(rect);
        break;
      case "stamp":
        onStamp(rect);
        break;
      case "signature":
        onSignature(rect);
        break;
      case "placeDriverSignature":
        onPlaceDriverSignature?.(rect);
        break;
    }

    setDragStart(null);
  };

  const handleFieldChange = (fieldId: string, value: string | boolean) => {
    const field = formFields.find((f) => `${f.page}-${f.name}` === fieldId);
    if (!field) {
      return;
    }

    setFormFieldValue(
      provider.handles,
      {
        fieldId,
        page: field.page,
        name: field.name,
        type: field.type,
        value,
        updatedAt: new Date().toISOString(),
      },
      userId,
    );
  };

  const handleFieldFocus = (fieldId: string) => {
    lockFormField(provider.handles, fieldId, userId, userId);
  };

  const handleFieldBlur = (fieldId: string) => {
    unlockFormField(provider.handles, fieldId, userId, userId);
  };

  return (
    <div className="relative inline-block max-w-full">
      <canvas
        ref={canvasRef}
        onPointerDown={(e) => {
          e.preventDefault();
          canvasRef.current?.setPointerCapture(e.pointerId);
          handlePointerDown(e.clientX, e.clientY);
        }}
        onPointerMove={(e) => handlePointerMove(e.clientX, e.clientY)}
        onPointerUp={(e) => {
          handlePointerUp(e.clientX, e.clientY);
          canvasRef.current?.releasePointerCapture(e.pointerId);
        }}
        onPointerCancel={(e) => {
          handlePointerUp(e.clientX, e.clientY);
          canvasRef.current?.releasePointerCapture(e.pointerId);
        }}
        className="max-w-full shadow-lg touch-none"
        style={{ cursor: activeTool === "select" ? "default" : "crosshair" }}
      />
      <AnnotationOverlay
        annotations={annotations}
        currentPage={currentPage}
        scale={scale}
        freehandPoints={freehandPoints}
      />
      <FormFieldOverlay
        fields={formFields}
        formValues={formValues}
        currentPage={currentPage}
        scale={scale}
        role={role}
        userId={userId}
        onFieldChange={handleFieldChange}
        onFieldFocus={handleFieldFocus}
        onFieldBlur={handleFieldBlur}
      />
    </div>
  );
}
