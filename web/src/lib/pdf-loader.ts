import * as pdfjsLib from "pdfjs-dist";
import pdfWorker from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorker;

export async function loadPdfDocument(url: string): Promise<pdfjsLib.PDFDocumentProxy> {
  const loadingTask = pdfjsLib.getDocument(url);
  return loadingTask.promise;
}

export async function renderPageToCanvas(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  scale: number,
): Promise<pdfjsLib.PageViewport> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale });
  const context = canvas.getContext("2d");

  if (!context) {
    throw new Error("Could not get canvas context");
  }

  canvas.height = viewport.height;
  canvas.width = viewport.width;

  await page.render({
    canvasContext: context,
    viewport,
  }).promise;

  return viewport;
}

export interface PdfFormField {
  name: string;
  page: number;
  rect: { x: number; y: number; width: number; height: number };
  type: "text" | "checkbox" | "radio" | "dropdown" | "signature";
}

export async function extractFormFields(
  pdf: pdfjsLib.PDFDocumentProxy,
): Promise<PdfFormField[]> {
  const fields: PdfFormField[] = [];

  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const annotations = await page.getAnnotations();

    for (const annotation of annotations) {
      if (annotation.subtype !== "Widget") {
        continue;
      }

      const rect = annotation.rect;
      if (!rect || rect.length < 4) {
        continue;
      }

      let type: PdfFormField["type"] = "text";
      if (annotation.fieldType === "Btn") {
        type = annotation.checkBox ? "checkbox" : "radio";
      } else if (annotation.fieldType === "Ch") {
        type = "dropdown";
      } else if (annotation.fieldType === "Sig") {
        type = "signature";
      }

      fields.push({
        name: annotation.fieldName ?? annotation.id ?? `field-${i}-${fields.length}`,
        page: i,
        rect: {
          x: rect[0],
          y: rect[1],
          width: rect[2] - rect[0],
          height: rect[3] - rect[1],
        },
        type,
      });
    }
  }

  return fields;
}
