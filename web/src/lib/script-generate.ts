import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { ScriptSlot } from "@logistic-pdf/shared-types";
import { dataUrlToBytes, bytesToBlob } from "./image-utils";
import { extensionOfFileName } from "./ohho-format";
import { loadPdfDocument } from "./pdf-loader";
import { generatedFileName } from "./script-fields";
import { getScriptFont, isSignKind, loadScriptFonts, type ScriptFontId } from "./script-fonts";
import { renderCursiveToDataUrl } from "./sign-renderer";

export interface GenerateSignedDocumentInput {
  file: File;
  scriptName: string;
  slots: ScriptSlot[];
  values: Record<string, string>;
  fonts: Record<string, ScriptFontId>;
}

export interface GeneratedDocument {
  blob: Blob;
  fileName: string;
}

function isPdfFile(file: File): boolean {
  if (file.type === "application/pdf") {
    return true;
  }
  return extensionOfFileName(file.name) === "pdf";
}

function outputExtension(file: File): string {
  if (isPdfFile(file)) {
    return "pdf";
  }
  const extension = extensionOfFileName(file.name);
  if (extension === "jpeg") {
    return "jpg";
  }
  return extension || "jpg";
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Failed to load image"));
    image.src = src;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error("Failed to create image file"));
          return;
        }
        resolve(blob);
      },
      type,
      quality,
    );
  });
}

function renderSignPng(
  value: string,
  slot: ScriptSlot,
  fontId: string,
): string {
  const font = getScriptFont(fontId);
  const scale = Math.max(
    3,
    200 / Math.max(slot.width, 1),
    64 / Math.max(slot.height, 1),
  );
  return renderCursiveToDataUrl(value, {
    width: Math.max(1, Math.round(slot.width * scale)),
    height: Math.max(1, Math.round(slot.height * scale)),
    kind: slot.kind === "initials" ? "initials" : "signature",
    fontFamily: font.css,
    fontWeight: font.weight,
  });
}

function fitFontSize(text: string, maxWidth: number, maxHeight: number, font: PDFFont): number {
  let size = Math.min(maxHeight * 0.55, 18);
  const width = font.widthOfTextAtSize(text, size);
  if (width > maxWidth && width > 0) {
    size *= maxWidth / width;
  }
  return Math.max(6, size);
}

async function stampPdfSlot(
  pdfDoc: PDFDocument,
  page: PDFPage,
  slot: ScriptSlot,
  value: string,
  fontId: string,
  textFont: PDFFont,
  viewportWidth: number,
  viewportHeight: number,
): Promise<void> {
  const { width: pageWidth, height: pageHeight } = page.getSize();
  const x = (slot.x / viewportWidth) * pageWidth;
  const width = (slot.width / viewportWidth) * pageWidth;
  const height = (slot.height / viewportHeight) * pageHeight;
  const y = pageHeight - ((slot.y + slot.height) / viewportHeight) * pageHeight;

  if (isSignKind(slot.kind)) {
    const png = renderSignPng(value, slot, fontId);
    if (!png) {
      return;
    }
    const image = await pdfDoc.embedPng(dataUrlToBytes(png));
    page.drawImage(image, { x, y, width, height });
    return;
  }

  try {
    const size = fitFontSize(value, Math.max(width - 4, 8), height, textFont);
    page.drawText(value, {
      x: x + 2,
      y: y + height * 0.22,
      size,
      font: textFont,
      color: rgb(0.07, 0.07, 0.07),
      maxWidth: Math.max(width - 4, 8),
    });
  } catch {
    const png = renderSignPng(value, { ...slot, kind: "signature" }, "arial");
    if (!png) {
      return;
    }
    const image = await pdfDoc.embedPng(dataUrlToBytes(png));
    page.drawImage(image, { x, y, width, height });
  }
}

async function generatePdf(file: File, input: GenerateSignedDocumentInput): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const preview = await loadPdfDocument(url);
    const pdfDoc = await PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    const textFont = await pdfDoc.embedFont(StandardFonts.Helvetica);

    for (const slot of input.slots) {
      const value = input.values[slot.id]?.trim();
      if (!value) {
        continue;
      }
      if (slot.page < 1 || slot.page > pdfDoc.getPageCount()) {
        throw new Error(`Script field is on missing page ${slot.page}`);
      }
      const jsPage = await preview.getPage(slot.page);
      const viewport = jsPage.getViewport({ scale: 1 });
      await stampPdfSlot(
        pdfDoc,
        pdfDoc.getPage(slot.page - 1),
        slot,
        value,
        input.fonts[slot.id] ?? "dancing-script",
        textFont,
        viewport.width,
        viewport.height,
      );
    }

    const bytes = await pdfDoc.save();
    return bytesToBlob(bytes, "application/pdf");
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function generateJpeg(file: File, input: GenerateSignedDocumentInput): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const source = await loadImage(url);
    const canvas = document.createElement("canvas");
    canvas.width = source.naturalWidth;
    canvas.height = source.naturalHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not create image canvas");
    }
    ctx.drawImage(source, 0, 0);

    for (const slot of input.slots) {
      const value = input.values[slot.id]?.trim();
      if (!value) {
        continue;
      }
      if (isSignKind(slot.kind)) {
        const png = renderSignPng(value, slot, input.fonts[slot.id] ?? "dancing-script");
        if (!png) {
          continue;
        }
        const overlay = await loadImage(png);
        ctx.drawImage(overlay, slot.x, slot.y, slot.width, slot.height);
        continue;
      }
      ctx.font = `${Math.max(10, Math.floor(slot.height * 0.55))}px Arial, Helvetica, sans-serif`;
      ctx.fillStyle = "#111827";
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(value, slot.x + 4, slot.y + slot.height / 2, Math.max(slot.width - 8, 8));
    }

    return canvasToBlob(canvas, "image/jpeg", 0.92);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function generateSignedDocument(
  input: GenerateSignedDocumentInput,
): Promise<GeneratedDocument> {
  await loadScriptFonts();
  const blob = isPdfFile(input.file)
    ? await generatePdf(input.file, input)
    : await generateJpeg(input.file, input);
  return {
    blob,
    fileName: generatedFileName(
      input.scriptName,
      input.slots,
      input.values,
      outputExtension(input.file),
    ),
  };
}

export function downloadGeneratedFile(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
