import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

interface SignaturePadProps {
  label: string;
  mode: "signature" | "initials";
  /** Optional plain-language explanation shown above the pad. */
  instruction?: string;
  onCancel: () => void;
  onSave: (imageDataUrl: string) => void;
  seedImageDataUrl?: string;
}

export function SignaturePad({
  label,
  mode,
  instruction,
  onCancel,
  onSave,
  seedImageDataUrl,
}: SignaturePadProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [drawing, setDrawing] = useState(false);
  const [hasInk, setHasInk] = useState(Boolean(seedImageDataUrl));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return;
    }

    const ratio = window.devicePixelRatio || 1;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    canvas.width = width * ratio;
    canvas.height = height * ratio;

    const ctx = canvas.getContext("2d");
    if (!ctx) {
      return;
    }

    ctx.scale(ratio, ratio);
    ctx.lineWidth = mode === "initials" ? 2.5 : 2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#0f172a";
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);

    if (seedImageDataUrl) {
      const image = new Image();
      image.onload = () => {
        ctx.drawImage(image, 0, 0, width, height);
        setHasInk(true);
      };
      image.src = seedImageDataUrl;
    }
  }, [mode, seedImageDataUrl]);

  const pointFromEvent = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) {
      return null;
    }
    const rect = canvas.getBoundingClientRect();
    return {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    const point = pointFromEvent(event);
    if (!canvas || !ctx || !point) {
      return;
    }

    canvas.setPointerCapture(event.pointerId);
    setDrawing(true);
    setHasInk(true);
    ctx.beginPath();
    ctx.moveTo(point.x, point.y);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing) {
      return;
    }
    const ctx = canvasRef.current?.getContext("2d");
    const point = pointFromEvent(event);
    if (!ctx || !point) {
      return;
    }
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
  };

  const handlePointerUp = () => {
    setDrawing(false);
  };

  const clear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      return;
    }
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.clientWidth, canvas.clientHeight);
    setHasInk(false);
  };

  const save = () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasInk) {
      return;
    }
    onSave(canvas.toDataURL("image/png"));
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/55 p-3 sm:items-center">
      <div className="w-full max-w-lg rounded-2xl bg-white p-4 shadow-2xl">
        <div className="mb-3">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-700">
            {mode === "initials" ? "Initials" : "Signature"}
          </p>
          <h2 className="font-display text-2xl text-slate-900">{label}</h2>
          {instruction ? (
            <p className="mt-2 text-sm leading-relaxed text-slate-600">{instruction}</p>
          ) : (
            <p className="text-sm text-slate-500">Draw with your finger or stylus.</p>
          )}
        </div>

        <canvas
          ref={canvasRef}
          className="h-48 w-full touch-none rounded-xl border border-slate-200 bg-white"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        />

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 rounded-xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-700"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={clear}
            className="rounded-xl border border-slate-200 px-4 py-3 text-sm font-medium text-slate-700"
          >
            Clear
          </button>
          <button
            type="button"
            onClick={save}
            disabled={!hasInk}
            className="flex-1 rounded-xl bg-amber-600 px-4 py-3 text-sm font-semibold text-white disabled:opacity-40"
          >
            Use this
          </button>
        </div>
      </div>
    </div>
  );
}
