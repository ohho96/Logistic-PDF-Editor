import { useCallback, useEffect, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import type { PdfRect, ScriptSlot, ScriptSlotKind } from "@logistic-pdf/shared-types";
import { loadPdfDocument, renderPageToCanvas } from "../lib/pdf-loader";
import {
  clientToPdfCoords,
  dragPreviewRect,
  normalizeDragRect,
  resizeRect,
  type ResizeHandle,
} from "../lib/pdf-coords";
import {
  SCRIPT_FIELD_TOOLS,
  defaultPersonForKind,
  isDriverPerson,
  placementLabel,
  scriptFieldLabel,
  slotDisplayLabel,
  slotGroupKey,
  slotPerson,
  slotPrefill,
  type ScriptSlotPerson,
} from "../lib/script-fields";
import { PersonSelect } from "./PersonSelect";
import { SignFillFrame, SignFillFrameLayer } from "./SignFillFrame";

interface ScriptSlotEditorProps {
  fileUrl: string;
  contentType?: string;
  slots: ScriptSlot[];
  onSlotsChange: (slots: ScriptSlot[]) => void;
  fillHeight?: boolean;
}

const RENDER_SCALE = 1.2;
const MIN_SLOT_SIZE = 8;
const MIN_ZOOM = 0.4;
const MAX_ZOOM = 2.5;
const ZOOM_STEP = 0.15;

async function renderImageToCanvas(
  url: string,
  canvas: HTMLCanvasElement,
  scale: number,
): Promise<void> {
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const next = new Image();
    next.onload = () => resolve(next);
    next.onerror = () => reject(new Error("Failed to load image"));
    next.src = url;
  });
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Could not get canvas context");
  }
  canvas.width = image.naturalWidth * scale;
  canvas.height = image.naturalHeight * scale;
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
}

function isImageType(contentType: string | undefined): boolean {
  return (contentType ?? "").startsWith("image/");
}

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

export function ScriptSlotEditor({
  fileUrl,
  contentType,
  slots,
  onSlotsChange,
  fillHeight = false,
}: ScriptSlotEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const slotsRef = useRef(slots);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const movingRef = useRef<{ id: string; offsetX: number; offsetY: number } | null>(null);
  const resizingRef = useRef<{
    id: string;
    handle: ResizeHandle;
    origin: PdfRect;
  } | null>(null);
  slotsRef.current = slots;
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [imageReady, setImageReady] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [markKind, setMarkKind] = useState<ScriptSlotKind>("signature");
  const [placePerson, setPlacePerson] = useState<ScriptSlotPerson>(() =>
    defaultPersonForKind("signature"),
  );
  const [repeatValue, setRepeatValue] = useState(true);
  const [prefillDraft, setPrefillDraft] = useState("");
  const [zoom, setZoom] = useState(1);
  const [previewRect, setPreviewRect] = useState<PdfRect | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const isImage = isImageType(contentType);
  const pageCount = isImage ? 1 : (pdf?.numPages ?? 1);
  const previewReady = isImage ? imageReady : pdf !== null;
  const selected = slots.find((slot) => slot.id === selectedId);
  const usedPeople = slots.map((slot) => slotPerson(slot));

  useEffect(() => {
    let cancelled = false;
    setLoadError(null);
    setPdf(null);
    setImageReady(false);

    if (isImage) {
      setCurrentPage(1);
      setImageReady(true);
      return () => {
        cancelled = true;
      };
    }

    void loadPdfDocument(fileUrl)
      .then((doc) => {
        if (!cancelled) {
          setPdf(doc);
          setCurrentPage(1);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Failed to load PDF");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [fileUrl, isImage]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !previewReady) {
      return;
    }
    const applyDisplaySize = (): void => {
      canvas.style.width = `${(canvas.width / RENDER_SCALE) * zoom}px`;
      canvas.style.height = `${(canvas.height / RENDER_SCALE) * zoom}px`;
    };
    if (isImage) {
      void renderImageToCanvas(fileUrl, canvas, RENDER_SCALE)
        .then(applyDisplaySize)
        .catch((err: unknown) => {
          setLoadError(err instanceof Error ? err.message : "Failed to load image");
        });
      return;
    }
    if (!pdf) {
      return;
    }
    void renderPageToCanvas(pdf, currentPage, canvas, RENDER_SCALE)
      .then(applyDisplaySize)
      .catch((err: unknown) => {
        setLoadError(err instanceof Error ? err.message : "Failed to render PDF");
      });
  }, [pdf, currentPage, fileUrl, isImage, previewReady, zoom]);

  useEffect(() => {
    const node = scrollerRef.current;
    if (!node) {
      return;
    }
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) {
        return;
      }
      event.preventDefault();
      const delta = event.deltaY > 0 ? -ZOOM_STEP : ZOOM_STEP;
      setZoom((value) => clampZoom(value + delta));
    };
    node.addEventListener("wheel", onWheel, { passive: false });
    return () => node.removeEventListener("wheel", onWheel);
  }, [previewReady, loadError]);

  const getPdfCoords = useCallback((clientX: number, clientY: number): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return null;
    }
    return clientToPdfCoords(clientX, clientY, canvas, RENDER_SCALE);
  }, []);

  const updateSlot = (slotId: string, patch: Partial<ScriptSlot>): void => {
    const next = slotsRef.current.map((slot) => (slot.id === slotId ? { ...slot, ...patch } : slot));
    slotsRef.current = next;
    onSlotsChange(next);
  };

  const applySlotSize = (slotId: string, widthRaw: string, heightRaw: string): void => {
    const width = Number(widthRaw);
    const height = Number(heightRaw);
    if (!Number.isFinite(width) || !Number.isFinite(height)) {
      return;
    }
    updateSlot(slotId, {
      width: Math.max(MIN_SLOT_SIZE, width),
      height: Math.max(MIN_SLOT_SIZE, height),
    });
  };

  const applyPrefill = (slotId: string, value: string): void => {
    const current = slotsRef.current.find((slot) => slot.id === slotId);
    if (!current) {
      return;
    }
    const key = slotGroupKey(current);
    const trimmed = value.trim();
    const next = slotsRef.current.map((slot): ScriptSlot => {
      if (slotGroupKey(slot) !== key) {
        return slot;
      }
      if (!trimmed) {
        const { prefill: _removed, ...rest } = slot;
        return rest;
      }
      return { ...slot, prefill: trimmed };
    });
    slotsRef.current = next;
    onSlotsChange(next);
  };

  const addSlot = (rect: PdfRect): void => {
    const display = placementLabel(markKind, placePerson);
    const trimmed = prefillDraft.trim();
    const slot: ScriptSlot = {
      id: crypto.randomUUID(),
      kind: markKind,
      page: currentPage,
      x: rect.x,
      y: rect.y,
      width: rect.width,
      height: rect.height,
      label: display,
      driverIndex: placePerson,
      ...(!repeatValue ? { ref: crypto.randomUUID() } : {}),
      ...(trimmed ? { prefill: trimmed } : {}),
    };
    if (repeatValue && !trimmed) {
      const key = slotGroupKey(slot);
      const peer = slotsRef.current.find((item) => slotGroupKey(item) === key);
      const peerValue = peer ? slotPrefill(peer) : "";
      if (peerValue) {
        slot.prefill = peerValue;
      }
    }
    const next = [...slotsRef.current, slot];
    slotsRef.current = next;
    onSlotsChange(next);
    setSelectedId(slot.id);
    if (repeatValue && slotPrefill(slot)) {
      applyPrefill(slot.id, slotPrefill(slot));
    }
  };

  const removeSlot = (slotId: string): void => {
    const next = slotsRef.current.filter((slot) => slot.id !== slotId);
    slotsRef.current = next;
    onSlotsChange(next);
    if (selectedId === slotId) {
      setSelectedId(null);
    }
  };

  const handlePointerDown = (clientX: number, clientY: number): void => {
    const coords = getPdfCoords(clientX, clientY);
    if (!coords) {
      return;
    }
    movingRef.current = null;
    resizingRef.current = null;
    dragStartRef.current = coords;
    setPreviewRect(null);
    setSelectedId(null);
  };

  const handlePointerMove = (clientX: number, clientY: number): void => {
    const resizing = resizingRef.current;
    if (resizing) {
      const coords = getPdfCoords(clientX, clientY);
      if (!coords) {
        return;
      }
      updateSlot(resizing.id, resizeRect(resizing.origin, resizing.handle, coords, MIN_SLOT_SIZE));
      return;
    }
    const moving = movingRef.current;
    if (moving) {
      const coords = getPdfCoords(clientX, clientY);
      if (!coords) {
        return;
      }
      updateSlot(moving.id, {
        x: coords.x - moving.offsetX,
        y: coords.y - moving.offsetY,
      });
      return;
    }
    const dragStart = dragStartRef.current;
    if (!dragStart) {
      return;
    }
    const coords = getPdfCoords(clientX, clientY);
    if (!coords) {
      return;
    }
    setPreviewRect(dragPreviewRect(dragStart, coords));
  };

  const handlePointerUp = (clientX: number, clientY: number): void => {
    if (movingRef.current || resizingRef.current) {
      movingRef.current = null;
      resizingRef.current = null;
      return;
    }
    const dragStart = dragStartRef.current;
    dragStartRef.current = null;
    if (!dragStart) {
      return;
    }
    const coords = getPdfCoords(clientX, clientY);
    if (!coords) {
      setPreviewRect(null);
      return;
    }

    addSlot(normalizeDragRect(dragStart, coords, MIN_SLOT_SIZE));
    setPreviewRect(null);
  };

  const startMove = (event: ReactPointerEvent<HTMLDivElement>, slot: ScriptSlot): void => {
    event.stopPropagation();
    event.preventDefault();
    const coords = getPdfCoords(event.clientX, event.clientY);
    if (!coords) {
      return;
    }
    dragStartRef.current = null;
    resizingRef.current = null;
    movingRef.current = {
      id: slot.id,
      offsetX: coords.x - slot.x,
      offsetY: coords.y - slot.y,
    };
    setSelectedId(slot.id);
    surfaceRef.current?.setPointerCapture(event.pointerId);
  };

  const startResize = (
    event: ReactPointerEvent<HTMLButtonElement>,
    slot: ScriptSlot,
    handle: ResizeHandle,
  ): void => {
    event.stopPropagation();
    event.preventDefault();
    dragStartRef.current = null;
    movingRef.current = null;
    resizingRef.current = {
      id: slot.id,
      handle,
      origin: { x: slot.x, y: slot.y, width: slot.width, height: slot.height },
    };
    setSelectedId(slot.id);
    surfaceRef.current?.setPointerCapture(event.pointerId);
  };

  const pageSlots = slots.filter((slot) => slot.page === currentPage);

  if (loadError) {
    return <p className="text-sm text-red-600">{loadError}</p>;
  }

  if (!previewReady) {
    return (
      <div className={fillHeight ? "flex h-full min-h-0 items-center justify-center" : undefined}>
        <p className="text-sm text-gray-500">Loading preview...</p>
      </div>
    );
  }

  return (
    <div className={fillHeight ? "flex h-full min-h-0 flex-col gap-3" : "flex flex-col gap-3"}>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        <span className="text-sm font-medium text-gray-700">Place a field:</span>
        {SCRIPT_FIELD_TOOLS.map((tool) => (
          <button
            key={tool.kind}
            type="button"
            onClick={() => {
              setMarkKind(tool.kind);
              setPlacePerson(defaultPersonForKind(tool.kind));
            }}
            className={`rounded px-2.5 py-1 text-xs font-medium ${
              markKind === tool.kind ? tool.activeClass : tool.idleClass
            }`}
          >
            {tool.label}
          </button>
        ))}
      </div>

      <div className="flex shrink-0 flex-wrap items-end gap-3 rounded-lg border border-gray-200 bg-white p-3 text-sm">
        <label>
          <span className="block text-xs font-medium text-gray-500">Person</span>
          <PersonSelect
            value={placePerson}
            onChange={setPlacePerson}
            usedPeople={usedPeople}
            className="mt-1 rounded border border-gray-300 px-2 py-1"
          />
        </label>
        <p className="pb-1 text-xs text-gray-500">
          Box label:{" "}
          <span className="font-medium text-gray-700">
            {placementLabel(markKind, placePerson)}
          </span>
        </p>
        <label className="flex items-center gap-2 pb-1">
          <input
            type="checkbox"
            checked={repeatValue}
            onChange={(e) => setRepeatValue(e.target.checked)}
          />
          <span>Repeat (same value on every box)</span>
        </label>
        {markKind === "prefill" && (
          <label className="min-w-[16rem] flex-1">
            <span className="block text-xs font-medium text-gray-500">Pre-filled value</span>
            <input
              type="text"
              value={prefillDraft}
              onChange={(e) => setPrefillDraft(e.target.value)}
              placeholder="Company name, MC#, X, …"
              className="mt-1 w-full rounded border border-gray-300 px-2 py-1"
            />
          </label>
        )}
      </div>
      {markKind === "prefill" && (
        <p className="shrink-0 text-xs text-gray-500">
          Pre-filled boxes are stamped on every Fill and do not appear as Fill columns. Turn Repeat
          off to place different constants.
        </p>
      )}

      <div className="flex shrink-0 flex-wrap items-center gap-2 text-sm">
        <button
          type="button"
          onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
          disabled={currentPage <= 1}
          className="rounded border border-gray-300 px-2 py-1 disabled:opacity-40"
        >
          Prev
        </button>
        <span>
          Page {currentPage} / {pageCount}
        </span>
        <button
          type="button"
          onClick={() => setCurrentPage((page) => Math.min(pageCount, page + 1))}
          disabled={currentPage >= pageCount}
          className="rounded border border-gray-300 px-2 py-1 disabled:opacity-40"
        >
          Next
        </button>
        <span className="mx-2 h-4 w-px bg-gray-300" />
        <button
          type="button"
          onClick={() => setZoom((value) => clampZoom(value - ZOOM_STEP))}
          className="rounded border border-gray-300 px-2 py-1"
        >
          −
        </button>
        <span className="min-w-[3.5rem] text-center">{Math.round(zoom * 100)}%</span>
        <button
          type="button"
          onClick={() => setZoom((value) => clampZoom(value + ZOOM_STEP))}
          className="rounded border border-gray-300 px-2 py-1"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => setZoom(1)}
          className="rounded border border-gray-300 px-2 py-1"
        >
          Reset
        </button>
        <span className="text-xs text-gray-500">
          Drag empty area to place · drag a box to move · drag handles to resize · Ctrl/⌘ + scroll
          to zoom · {slots.length}{" "}
          field(s)
        </span>
      </div>

      <div
        className={`flex min-h-0 flex-col gap-3 lg:flex-row ${
          fillHeight ? "flex-1 overflow-y-auto lg:overflow-hidden" : ""
        }`}
      >
        <div
          ref={scrollerRef}
          className={`overflow-auto rounded-lg border border-gray-200 bg-gray-100 p-4 ${
            fillHeight ? "min-h-[50vh] flex-1 lg:min-h-0" : "min-h-[70vh]"
          }`}
        >
          <div
            ref={surfaceRef}
            className="relative inline-block touch-none"
            style={{ cursor: "crosshair" }}
            onPointerDown={(e) => {
              if (e.button !== 0) {
                return;
              }
              e.preventDefault();
              surfaceRef.current?.setPointerCapture(e.pointerId);
              handlePointerDown(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => handlePointerMove(e.clientX, e.clientY)}
            onPointerUp={(e) => {
              handlePointerUp(e.clientX, e.clientY);
              if (surfaceRef.current?.hasPointerCapture(e.pointerId)) {
                surfaceRef.current.releasePointerCapture(e.pointerId);
              }
            }}
            onPointerCancel={(e) => {
              handlePointerUp(e.clientX, e.clientY);
              if (surfaceRef.current?.hasPointerCapture(e.pointerId)) {
                surfaceRef.current.releasePointerCapture(e.pointerId);
              }
            }}
          >
            <canvas ref={canvasRef} className="pointer-events-none shadow" />
            <SignFillFrameLayer>
              {pageSlots.map((slot) => (
                <SignFillFrame
                  key={slot.id}
                  kind={slot.kind}
                  rect={slot}
                  scale={zoom}
                  label={slotDisplayLabel(slot)}
                  variant="empty"
                  highlighted={slot.id === selectedId}
                  className="cursor-move"
                  onPointerDown={(event) => startMove(event, slot)}
                  onResizeStart={(handle, event) => startResize(event, slot, handle)}
                  onRemove={() => removeSlot(slot.id)}
                />
              ))}
              {previewRect && (
                <SignFillFrame
                  kind={markKind}
                  rect={previewRect}
                  scale={zoom}
                  label={placementLabel(markKind, placePerson)}
                  variant="preview"
                />
              )}
            </SignFillFrameLayer>
          </div>
        </div>

        <aside className="flex w-full shrink-0 flex-col gap-3 lg:h-full lg:min-h-0 lg:w-80 lg:overflow-y-auto">
          {selected ? (
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm">
              <p className="font-medium text-blue-900">Field options</p>
              <div className="mt-2 flex flex-wrap items-end gap-3">
                <label>
                  <span className="block text-xs text-blue-800">Person</span>
                  <PersonSelect
                    value={slotPerson(selected)}
                    usedPeople={usedPeople}
                    onChange={(person) => {
                      const next = slotsRef.current.map((slot): ScriptSlot => {
                        if (slot.id !== selected.id) {
                          return slot;
                        }
                        const { typeOnFill: _typed, ...rest } = slot;
                        return {
                          ...(isDriverPerson(person) ? slot : rest),
                          driverIndex: person,
                          label: placementLabel(slot.kind, person),
                        };
                      });
                      slotsRef.current = next;
                      onSlotsChange(next);
                    }}
                    className="mt-1 rounded border border-blue-200 px-2 py-1"
                  />
                </label>
                {isDriverPerson(slotPerson(selected)) && selected.kind !== "driverNumber" && (
                  <label
                    className="flex items-center gap-2 pb-1"
                    title="Leave this box for the dispatcher to type, instead of filling it from the Drivers list."
                  >
                    <input
                      type="checkbox"
                      checked={selected.typeOnFill === true}
                      onChange={(e) => {
                        // Linked boxes share one Fill column, so they share this too.
                        const key = slotGroupKey(selected);
                        const next = slotsRef.current.map((slot): ScriptSlot => {
                          if (slotGroupKey(slot) !== key) {
                            return slot;
                          }
                          const { typeOnFill: _typed, ...rest } = slot;
                          return e.target.checked ? { ...rest, typeOnFill: true } : rest;
                        });
                        slotsRef.current = next;
                        onSlotsChange(next);
                      }}
                    />
                    <span className="text-blue-900">Type on Fill</span>
                  </label>
                )}
                <label>
                  <span className="block text-xs text-blue-800">Width</span>
                  <input
                    type="number"
                    min={MIN_SLOT_SIZE}
                    step="0.5"
                    value={Math.round(selected.width * 10) / 10}
                    onChange={(e) => applySlotSize(selected.id, e.target.value, String(selected.height))}
                    className="mt-1 w-20 rounded border border-blue-200 px-2 py-1"
                  />
                </label>
                <label>
                  <span className="block text-xs text-blue-800">Height</span>
                  <input
                    type="number"
                    min={MIN_SLOT_SIZE}
                    step="0.5"
                    value={Math.round(selected.height * 10) / 10}
                    onChange={(e) => applySlotSize(selected.id, String(selected.width), e.target.value)}
                    className="mt-1 w-20 rounded border border-blue-200 px-2 py-1"
                  />
                </label>
                {selected.kind === "prefill" && (
                  <label className="min-w-[12rem] flex-1">
                    <span className="block text-xs text-blue-800">Pre-filled value</span>
                    <input
                      type="text"
                      value={selected.prefill ?? ""}
                      onChange={(e) => applyPrefill(selected.id, e.target.value)}
                      placeholder="Stamped on every fill"
                      className="mt-1 w-full rounded border border-blue-200 px-2 py-1"
                    />
                  </label>
                )}
                <button
                  type="button"
                  onClick={() => removeSlot(selected.id)}
                  className="rounded bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700"
                >
                  Delete
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-3 text-sm text-gray-500">
              Click a placed box or a field in the list to edit it.
            </div>
          )}

          {slots.length > 0 ? (
            <ul className="min-h-0 space-y-1 overflow-y-auto text-xs text-gray-600">
              {slots.map((slot) => (
                <li key={slot.id}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(slot.id);
                      setCurrentPage(slot.page);
                    }}
                    className={`flex w-full items-center justify-between rounded px-2 py-1.5 text-left ${
                      slot.id === selectedId ? "bg-blue-100" : "bg-gray-50"
                    }`}
                  >
                    <span>
                      {slotDisplayLabel(slot)} · page {slot.page}
                    </span>
                    <span className="text-gray-400">{scriptFieldLabel(slot.kind)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-gray-500">No fields yet. Drag on the document to place one.</p>
          )}
        </aside>
      </div>
    </div>
  );
}
