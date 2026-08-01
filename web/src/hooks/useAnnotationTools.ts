import { useState, useCallback } from "react";
import type { Annotation, AnnotationType, UserRole } from "@logistic-pdf/shared-types";
import { ROLE_PERMISSIONS, STAMP_LABELS } from "@logistic-pdf/shared-types";
import { addAnnotation } from "@logistic-pdf/shared-types";
import type { YjsSyncProvider } from "../lib/yjs-provider";

export type Tool = "select" | "highlight" | "stamp" | "freehand" | "signature";

interface UseAnnotationToolsOptions {
  provider: YjsSyncProvider | null;
  userId: string;
  role: UserRole;
  currentPage: number;
}

export function useAnnotationTools({
  provider,
  userId,
  role,
  currentPage,
}: UseAnnotationToolsOptions) {
  const [activeTool, setActiveTool] = useState<Tool>("select");
  const [selectedStamp, setSelectedStamp] = useState<string>(STAMP_LABELS[0]);
  const [freehandPoints, setFreehandPoints] = useState<{ x: number; y: number }[]>([]);
  const [isDrawing, setIsDrawing] = useState(false);

  const permissions = ROLE_PERMISSIONS[role];
  const canAnnotate = permissions.canAnnotate;

  const createAnnotation = useCallback(
    (type: AnnotationType, payload: Annotation["payload"], page: number) => {
      if (!provider || !canAnnotate) {
        return;
      }

      const annotation: Annotation = {
        id: crypto.randomUUID(),
        type,
        page,
        authorId: userId,
        createdAt: new Date().toISOString(),
        payload,
      };

      addAnnotation(provider.handles, annotation, userId);
    },
    [provider, userId, canAnnotate],
  );

  const handleHighlight = useCallback(
    (rect: { x: number; y: number; width: number; height: number }) => {
      createAnnotation("highlight", { kind: "highlight", rect, color: "#ffff0080" }, currentPage);
    },
    [createAnnotation, currentPage],
  );

  const handleStamp = useCallback(
    (rect: { x: number; y: number; width: number; height: number }) => {
      createAnnotation(
        "stamp",
        { kind: "stamp", rect, label: selectedStamp, color: "#dc2626" },
        currentPage,
      );
    },
    [createAnnotation, currentPage, selectedStamp],
  );

  const startFreehand = useCallback(
    (point: { x: number; y: number }) => {
      if (!canAnnotate || activeTool !== "freehand") {
        return;
      }
      setIsDrawing(true);
      setFreehandPoints([point]);
    },
    [canAnnotate, activeTool],
  );

  const continueFreehand = useCallback(
    (point: { x: number; y: number }) => {
      if (!isDrawing) {
        return;
      }
      setFreehandPoints((prev) => [...prev, point]);
    },
    [isDrawing],
  );

  const endFreehand = useCallback(() => {
    if (!isDrawing || freehandPoints.length < 2) {
      setIsDrawing(false);
      setFreehandPoints([]);
      return;
    }

    createAnnotation(
      "freehand",
      {
        kind: "freehand",
        points: freehandPoints,
        strokeWidth: 2,
        color: "#000000",
      },
      currentPage,
    );

    setIsDrawing(false);
    setFreehandPoints([]);
  }, [isDrawing, freehandPoints, createAnnotation, currentPage]);

  const handleSignature = useCallback(
    (rect: { x: number; y: number; width: number; height: number }, imageDataUrl: string) => {
      if (!provider || !permissions.canFillForms) {
        return;
      }

      const annotation: Annotation = {
        id: crypto.randomUUID(),
        type: "signature",
        page: currentPage,
        authorId: userId,
        createdAt: new Date().toISOString(),
        payload: {
          kind: "signature",
          rect,
          imageDataUrl,
          signerName: userId,
        },
      };

      addAnnotation(provider.handles, annotation, userId);
    },
    [provider, userId, permissions.canFillForms, currentPage],
  );

  return {
    activeTool,
    setActiveTool,
    selectedStamp,
    setSelectedStamp,
    freehandPoints,
    isDrawing,
    canAnnotate,
    handleHighlight,
    handleStamp,
    startFreehand,
    continueFreehand,
    endFreehand,
    handleSignature,
    stampLabels: STAMP_LABELS,
  };
}
