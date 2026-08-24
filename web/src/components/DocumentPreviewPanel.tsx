import { useEffect, useRef, useState } from "react";
import type { PDFDocumentProxy } from "pdfjs-dist";
import { loadPdfDocument, renderPageToCanvas } from "../lib/pdf-loader";

interface DocumentPreviewPanelProps {
  title: string;
  fileUrl: string;
  contentType: string;
  onClose: () => void;
}

const RENDER_SCALE = 1.35;

function isImageType(contentType: string): boolean {
  return contentType.startsWith("image/");
}

async function renderImageToCanvas(url: string, canvas: HTMLCanvasElement, scale: number): Promise<void> {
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

export function DocumentPreviewPanel({
  title,
  fileUrl,
  contentType,
  onClose,
}: DocumentPreviewPanelProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [imageReady, setImageReady] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [loadError, setLoadError] = useState<string | null>(null);
  const isImage = isImageType(contentType);
  const pageCount = isImage ? 1 : (pdf?.numPages ?? 1);
  const previewReady = isImage ? imageReady : pdf !== null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    let loaded: PDFDocumentProxy | null = null;
    setLoadError(null);
    setPdf(null);
    setImageReady(false);
    setCurrentPage(1);

    if (isImage) {
      setImageReady(true);
      return () => {
        cancelled = true;
      };
    }

    void loadPdfDocument(fileUrl)
      .then((doc) => {
        if (cancelled) {
          void doc.destroy();
          return;
        }
        loaded = doc;
        setPdf(doc);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Failed to load PDF");
        }
      });

    return () => {
      cancelled = true;
      void loaded?.destroy();
    };
  }, [fileUrl, isImage]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !previewReady) {
      return;
    }
    const applyDisplaySize = (): void => {
      canvas.style.width = "100%";
      canvas.style.height = "auto";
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
  }, [pdf, currentPage, fileUrl, isImage, previewReady]);

  return (
    <aside
      aria-label="Document preview"
      className="flex h-[calc(100vh-7rem)] min-h-[24rem] flex-col overflow-hidden rounded-xl border border-gray-200 bg-white lg:sticky lg:top-4"
    >
      <div className="flex items-start justify-between gap-3 border-b border-gray-200 px-4 py-3">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wide text-gray-500">Preview</p>
          <h2 className="truncate text-sm font-semibold">{title}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50"
        >
          Close
        </button>
      </div>

      {!isImage && pageCount > 1 && (
        <div className="flex items-center justify-center gap-3 border-b border-gray-100 px-4 py-2 text-sm">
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
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-auto bg-gray-100 p-4">
        {loadError && <p className="text-sm text-red-600">{loadError}</p>}
        {!loadError && !previewReady && <p className="text-sm text-gray-500">Loading preview...</p>}
        <canvas
          ref={canvasRef}
          className={`mx-auto shadow ${loadError || !previewReady ? "hidden" : ""}`}
        />
      </div>
    </aside>
  );
}
