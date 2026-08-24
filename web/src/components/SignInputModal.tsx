import { useRef, useEffect, useState, useCallback } from "react";
import { createPortal } from "react-dom";
import { loadCursiveFont, renderCursiveToDataUrl } from "../lib/sign-renderer";

export type SignInputKind = "signature" | "initials";
export type SignInputMethod = "draw-mouse" | "draw-pencil" | "cursive";

export interface SignInputResult {
  imageDataUrl: string;
  inputMethod: SignInputMethod;
  cursiveText?: string;
}

interface SignInputModalProps {
  open: boolean;
  kind: SignInputKind;
  signerName: string;
  defaultCursiveText?: string;
  onConfirm: (result: SignInputResult) => void;
  onCancel: () => void;
}

type Step = "choose" | "draw" | "cursive";

export function SignInputModal({
  open,
  kind,
  signerName,
  defaultCursiveText = "",
  onConfirm,
  onCancel,
}: SignInputModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [step, setStep] = useState<Step>("choose");
  const [drawMode, setDrawMode] = useState<"draw-mouse" | "draw-pencil">("draw-mouse");
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasStroke, setHasStroke] = useState(false);
  const [usedPencil, setUsedPencil] = useState(false);
  const [cursiveText, setCursiveText] = useState(defaultCursiveText);
  const [cursivePreview, setCursivePreview] = useState("");

  const title = kind === "initials" ? "Add initials" : "Add signature";
  const maxCursiveLength = kind === "initials" ? 6 : 48;

  const resetState = useCallback((): void => {
    setStep("choose");
    setDrawMode("draw-mouse");
    setIsDrawing(false);
    setHasStroke(false);
    setUsedPencil(false);
    setCursiveText(defaultCursiveText);
    setCursivePreview("");
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
  }, [defaultCursiveText]);

  useEffect(() => {
    if (!open) {
      resetState();
    }
  }, [open, resetState]);

  useEffect(() => {
    if (open) {
      setCursiveText(defaultCursiveText);
    }
  }, [open, defaultCursiveText]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !open || step !== "draw") {
      return;
    }

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * window.devicePixelRatio;
      canvas.height = rect.height * window.devicePixelRatio;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
        ctx.strokeStyle = "#000000";
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
      }
    };

    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [open, step]);

  useEffect(() => {
    if (!open || step !== "cursive") {
      return;
    }

    let cancelled = false;
    void loadCursiveFont().then(() => {
      if (cancelled || !cursiveText.trim()) {
        setCursivePreview("");
        return;
      }
      setCursivePreview(
        renderCursiveToDataUrl(cursiveText.trim(), {
          width: kind === "initials" ? 320 : 640,
          height: kind === "initials" ? 120 : 160,
          kind,
        }),
      );
    });

    return () => {
      cancelled = true;
    };
  }, [open, step, cursiveText, kind]);

  const getPoint = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
      const canvas = canvasRef.current;
      if (!canvas) {
        return { x: 0, y: 0 };
      }
      const rect = canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    },
    [],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    e.preventDefault();
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!ctx) {
      return;
    }

    if (e.pointerType === "pen") {
      setUsedPencil(true);
    }

    canvas?.setPointerCapture(e.pointerId);
    setIsDrawing(true);
    const point = getPoint(e);
    const pressure = e.pressure > 0 ? e.pressure : 0.5;
    ctx.lineWidth = 1.5 + pressure * 3.5;
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!isDrawing) {
      return;
    }
    e.preventDefault();
    const ctx = canvasRef.current?.getContext("2d");
    if (!ctx) {
      return;
    }
    const point = getPoint(e);
    const pressure = e.pressure > 0 ? e.pressure : 0.5;
    ctx.lineWidth = 1.5 + pressure * 3.5;
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    setHasStroke(true);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!isDrawing) {
      return;
    }
    canvasRef.current?.releasePointerCapture(e.pointerId);
    setIsDrawing(false);
  };

  const handleClearDraw = (): void => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      return;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasStroke(false);
    setUsedPencil(false);
  };

  const handleConfirmDraw = (): void => {
    const canvas = canvasRef.current;
    if (!canvas || !hasStroke) {
      return;
    }
    const inputMethod: SignInputMethod =
      drawMode === "draw-pencil" || usedPencil ? "draw-pencil" : "draw-mouse";
    onConfirm({ imageDataUrl: canvas.toDataURL("image/png"), inputMethod });
  };

  const handleConfirmCursive = (): void => {
    const trimmed = cursiveText.trim();
    if (!trimmed) {
      return;
    }
    const imageDataUrl = renderCursiveToDataUrl(trimmed, {
      width: kind === "initials" ? 320 : 640,
      height: kind === "initials" ? 120 : 160,
      kind,
    });
    if (!imageDataUrl) {
      return;
    }
    onConfirm({ imageDataUrl, inputMethod: "cursive", cursiveText: trimmed });
  };

  if (!open) {
    return null;
  }

  return createPortal(
    <div className="fixed inset-0 z-[100] flex h-[100dvh] max-h-[100dvh] flex-col overflow-hidden bg-white">
      <div className="shrink-0 border-b border-gray-200 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <h2 className="text-lg font-semibold text-logistics-700">{title}</h2>
        {signerName && (
          <p className="mt-1 text-xs text-gray-400">For {signerName}</p>
        )}
        {step === "choose" && (
          <p className="mt-1 text-sm text-gray-500">
            Choose how you want to enter your {kind === "initials" ? "initials" : "signature"}.
          </p>
        )}
        {step === "draw" && (
          <p className="mt-1 text-sm text-gray-500">
            {drawMode === "draw-pencil"
              ? "Draw with your Apple Pencil or stylus."
              : "Draw with your mouse or trackpad."}
            {usedPencil && drawMode === "draw-mouse" ? " (Apple Pencil detected)" : ""}
          </p>
        )}
        {step === "cursive" && (
          <p className="mt-1 text-sm text-gray-500">Type your name and preview the cursive style.</p>
        )}
      </div>

      {step === "choose" && (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
          <button
            type="button"
            onClick={() => {
              setDrawMode("draw-mouse");
              setStep("draw");
            }}
            className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-left hover:border-logistics-300 hover:bg-logistics-50"
          >
            <p className="font-semibold text-logistics-800">Draw with mouse</p>
            <p className="mt-1 text-sm text-gray-600">
              Use a mouse or trackpad to draw digitally on the pad.
            </p>
          </button>
          <button
            type="button"
            onClick={() => {
              setDrawMode("draw-pencil");
              setStep("draw");
            }}
            className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-left hover:border-logistics-300 hover:bg-logistics-50"
          >
            <p className="font-semibold text-logistics-800">Draw with Apple Pencil</p>
            <p className="mt-1 text-sm text-gray-600">
              Best on iPad — supports pressure-sensitive strokes from pencil or stylus.
            </p>
          </button>
          <button
            type="button"
            onClick={() => setStep("cursive")}
            className="rounded-xl border border-gray-200 bg-gray-50 p-4 text-left hover:border-logistics-300 hover:bg-logistics-50"
          >
            <p className="font-semibold text-logistics-800">Cursive font</p>
            <p className="mt-1 text-sm text-gray-600">
              Type your {kind === "initials" ? "initials" : "name"} and apply an elegant script style.
            </p>
          </button>
        </div>
      )}

      {step === "draw" && (
        <div className="flex min-h-0 flex-1 flex-col p-4">
          <canvas
            ref={canvasRef}
            className="min-h-0 w-full flex-1 touch-none rounded-lg border-2 border-dashed border-gray-300 bg-gray-50"
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={handlePointerUp}
          />
        </div>
      )}

      {step === "cursive" && (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          <label className="block">
            <span className="text-sm font-medium text-gray-700">
              {kind === "initials" ? "Initials" : "Full name"}
            </span>
            <input
              type="text"
              value={cursiveText}
              onChange={(e) =>
                setCursiveText(
                  kind === "initials"
                    ? e.target.value.toUpperCase().slice(0, maxCursiveLength)
                    : e.target.value.slice(0, maxCursiveLength),
                )
              }
              placeholder={kind === "initials" ? "e.g. JD" : "e.g. John Doe"}
              className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-base"
              autoFocus
            />
          </label>
          <div className="rounded-lg border border-dashed border-gray-300 bg-gray-50 p-6">
            <p className="mb-3 text-xs font-medium uppercase tracking-wide text-gray-500">Preview</p>
            {cursivePreview ? (
              <img
                src={cursivePreview}
                alt="Cursive preview"
                className="mx-auto max-h-24 max-w-full object-contain"
              />
            ) : (
              <p className="text-center text-sm text-gray-400">Enter text to preview</p>
            )}
          </div>
        </div>
      )}

      <div className="flex shrink-0 gap-3 border-t border-gray-200 bg-white p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => {
            if (step === "choose") {
              onCancel();
              return;
            }
            resetState();
          }}
          className="flex-1 rounded-xl border border-gray-300 py-3.5 text-base font-medium text-gray-700"
        >
          {step === "choose" ? "Cancel" : "Back"}
        </button>
        {step === "draw" && (
          <>
            <button
              type="button"
              onClick={handleClearDraw}
              className="rounded-xl border border-gray-300 px-4 py-3.5 text-base font-medium text-gray-700"
            >
              Reset
            </button>
            <button
              type="button"
              onClick={handleConfirmDraw}
              disabled={!hasStroke}
              className="flex-1 rounded-xl bg-logistics-500 py-3.5 text-base font-medium text-white disabled:opacity-40"
            >
              Save
            </button>
          </>
        )}
        {step === "cursive" && (
          <button
            type="button"
            onClick={handleConfirmCursive}
            disabled={!cursiveText.trim()}
            className="flex-1 rounded-xl bg-logistics-500 py-3.5 text-base font-medium text-white disabled:opacity-40"
          >
            Save
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
