import { useRef, useEffect, useState, useCallback } from "react";

interface SignaturePadModalProps {
  open: boolean;
  signerName: string;
  onConfirm: (imageDataUrl: string) => void;
  onCancel: () => void;
}

export function SignaturePadModal({
  open,
  signerName,
  onConfirm,
  onCancel,
}: SignaturePadModalProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [hasStroke, setHasStroke] = useState(false);

  useEffect(() => {
    if (!open) {
      setHasStroke(false);
      const canvas = canvasRef.current;
      if (canvas) {
        const ctx = canvas.getContext("2d");
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
      }
    }
  }, [open]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !open) {
      return;
    }

    const resize = (): void => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = rect.width * window.devicePixelRatio;
      canvas.height = rect.height * window.devicePixelRatio;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
        ctx.strokeStyle = "#1e3a8a";
        ctx.lineWidth = 2.5;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
      }
    };

    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [open]);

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

    canvas?.setPointerCapture(e.pointerId);
    setIsDrawing(true);
    const point = getPoint(e);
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

  const handleClear = (): void => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) {
      return;
    }
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    setHasStroke(false);
  };

  const handleConfirm = (): void => {
    const canvas = canvasRef.current;
    if (!canvas || !hasStroke) {
      return;
    }
    onConfirm(canvas.toDataURL("image/png"));
  };

  if (!open) {
    return null;
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-white">
      <div className="border-b border-gray-200 px-4 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <h2 className="text-lg font-semibold text-logistics-700">Sign here</h2>
        <p className="text-sm text-gray-500">Use your finger to draw your signature</p>
        {signerName && (
          <p className="mt-1 text-xs text-gray-400">Signing as {signerName}</p>
        )}
      </div>

      <div className="flex flex-1 flex-col p-4">
        <canvas
          ref={canvasRef}
          className="h-full min-h-[200px] w-full flex-1 touch-none rounded-lg border-2 border-dashed border-gray-300 bg-gray-50"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        />
      </div>

      <div className="flex gap-3 border-t border-gray-200 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={onCancel}
          className="flex-1 rounded-xl border border-gray-300 py-3.5 text-base font-medium text-gray-700"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={handleClear}
          className="rounded-xl border border-gray-300 px-4 py-3.5 text-base font-medium text-gray-700"
        >
          Clear
        </button>
        <button
          type="button"
          onClick={handleConfirm}
          disabled={!hasStroke}
          className="flex-1 rounded-xl bg-logistics-500 py-3.5 text-base font-medium text-white disabled:opacity-40"
        >
          Apply signature
        </button>
      </div>
    </div>
  );
}
