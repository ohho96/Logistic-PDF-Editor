import type { CSSProperties } from "react";
import type { PdfRect } from "@logistic-pdf/shared-types";

export function rectToStyle(rect: PdfRect, scale: number): CSSProperties {
  return {
    position: "absolute",
    left: rect.x * scale,
    top: rect.y * scale,
    width: rect.width * scale,
    height: rect.height * scale,
  };
}

export interface PdfCoordSurface {
  width: number;
  height: number;
  getBoundingClientRect(): DOMRect;
}

export function clientToPdfCoords(
  clientX: number,
  clientY: number,
  surface: PdfCoordSurface,
  scale: number,
): { x: number; y: number } {
  const rect = surface.getBoundingClientRect();
  const scaleX = surface.width / rect.width;
  const scaleY = surface.height / rect.height;
  return {
    x: ((clientX - rect.left) * scaleX) / scale,
    y: ((clientY - rect.top) * scaleY) / scale,
  };
}

export function normalizeDragRect(
  start: { x: number; y: number },
  end: { x: number; y: number },
  minSize = 8,
): PdfRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.max(Math.abs(end.x - start.x), minSize),
    height: Math.max(Math.abs(end.y - start.y), minSize),
  };
}

export function dragPreviewRect(
  start: { x: number; y: number },
  end: { x: number; y: number },
): PdfRect {
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y),
  };
}
