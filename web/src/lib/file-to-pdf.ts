import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { bytesToBlob } from "./image-utils";
import { extensionOfFileName, sanitizeFileName } from "./ohho-format";

export const CONVERT_ACCEPT =
  ".jpg,.jpeg,.png,.docx,.xlsx,.xls,.xlsm,.csv,.pdf,image/jpeg,image/png,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv";

export type ConvertibleKind = "image" | "excel" | "word" | "pdf";

export interface ConvertedPdf {
  blob: Blob;
  fileName: string;
}

const PAGE_WIDTH = 612;
const PAGE_HEIGHT = 792;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;

type ExcelModule = typeof import("xlsx");

interface MammothImage {
  contentType: string;
  read: (encoding: "base64") => Promise<string>;
}

interface MammothImageConverter {
  __mammothBrand: "ImageConverter";
}

interface MammothModule {
  convertToHtml: (
    input: { arrayBuffer: ArrayBuffer },
    options?: { convertImage?: MammothImageConverter },
  ) => Promise<{ value: string }>;
  images: {
    imgElement: (
      fn: (image: MammothImage) => Promise<{ src: string }>,
    ) => MammothImageConverter;
  };
}

type PdfBlock =
  | { type: "heading"; level: 1 | 2 | 3; text: string }
  | { type: "paragraph"; text: string }
  | { type: "list"; items: string[] }
  | { type: "table"; rows: string[][] }
  | { type: "image"; dataUrl: string };

export function classifyConvertibleFile(file: File): ConvertibleKind {
  const extension = extensionOfFileName(file.name);
  const type = file.type.toLowerCase();

  if (extension === "doc") {
    throw new Error("Save that Word file as .docx and try again. Older .doc files cannot be converted here.");
  }
  if (extension === "docx" || type.includes("wordprocessingml")) {
    return "word";
  }
  if (
    extension === "xlsx" ||
    extension === "xls" ||
    extension === "xlsm" ||
    extension === "csv" ||
    type.includes("spreadsheet") ||
    type === "text/csv" ||
    type === "application/vnd.ms-excel"
  ) {
    return "excel";
  }
  if (
    extension === "jpg" ||
    extension === "jpeg" ||
    extension === "png" ||
    type === "image/jpeg" ||
    type === "image/jpg" ||
    type === "image/png"
  ) {
    return "image";
  }
  if (extension === "pdf" || type === "application/pdf") {
    return "pdf";
  }
  throw new Error("Use a JPG, PNG, Word (.docx), Excel, CSV, or PDF file");
}

export function pdfNameFromSource(fileName: string): string {
  const safe = sanitizeFileName(fileName);
  const dot = safe.lastIndexOf(".");
  const base = (dot > 0 ? safe.slice(0, dot) : safe) || "document";
  return `${base}.pdf`;
}

export async function convertFileToPdf(file: File): Promise<ConvertedPdf> {
  const kind = classifyConvertibleFile(file);
  const fileName = pdfNameFromSource(file.name);
  if (kind === "pdf") {
    return { blob: file, fileName };
  }
  if (kind === "image") {
    return { blob: await imageToPdf(file), fileName };
  }
  if (kind === "excel") {
    return { blob: await excelToPdf(file), fileName };
  }
  return { blob: await wordToPdf(file), fileName };
}

export async function mergePdfBlobs(blobs: Blob[]): Promise<Blob> {
  if (blobs.length === 0) {
    throw new Error("No PDFs to merge");
  }
  const merged = await PDFDocument.create();
  for (const blob of blobs) {
    let source: PDFDocument;
    try {
      source = await PDFDocument.load(await blob.arrayBuffer(), { ignoreEncryption: true });
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : "Could not read a PDF to merge");
    }
    const pages = await merged.copyPages(source, source.getPageIndices());
    for (const page of pages) {
      merged.addPage(page);
    }
  }
  return pdfBlob(merged);
}

export async function pdfFromHtml(html: string, title?: string): Promise<Blob> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const cursor = { page: addPage(pdf), y: PAGE_HEIGHT - MARGIN };
  if (title?.trim()) {
    drawWrapped(pdf, cursor, title.trim(), bold, 16, 20);
    cursor.y -= 8;
  }
  await drawBlocks(pdf, cursor, htmlToBlocks(html), font, bold);
  return pdfBlob(pdf);
}

async function imageToPdf(file: File): Promise<Blob> {
  const pdf = await PDFDocument.create();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const image = await embedRasterImage(pdf, bytes, file);
  const page = pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
  const maxWidth = PAGE_WIDTH - MARGIN * 2;
  const maxHeight = PAGE_HEIGHT - MARGIN * 2;
  const scale = Math.min(maxWidth / image.width, maxHeight / image.height, 1);
  const width = image.width * scale;
  const height = image.height * scale;
  page.drawImage(image, {
    x: (PAGE_WIDTH - width) / 2,
    y: (PAGE_HEIGHT - height) / 2,
    width,
    height,
  });
  return pdfBlob(pdf);
}

async function embedRasterImage(pdf: PDFDocument, bytes: Uint8Array, file: File): Promise<PDFImage> {
  const extension = extensionOfFileName(file.name);
  const isJpeg = extension === "jpg" || extension === "jpeg" || file.type.includes("jpeg");
  try {
    return isJpeg ? await pdf.embedJpg(bytes) : await pdf.embedPng(bytes);
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Could not read that image");
  }
}

async function excelToPdf(file: File): Promise<Blob> {
  const excel = await loadExcel();
  let workbook: ReturnType<ExcelModule["read"]>;
  try {
    workbook = excel.read(await file.arrayBuffer(), { type: "array", raw: false });
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Could not read that spreadsheet");
  }
  if (workbook.SheetNames.length === 0) {
    throw new Error("That spreadsheet has no sheets");
  }

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let drew = false;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) {
      continue;
    }
    const raw = excel.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      raw: false,
      defval: "",
      blankrows: false,
    });
    const rows = raw
      .filter((row): row is unknown[] => Array.isArray(row))
      .map((row) => row.map((cell) => cellText(cell)))
      .filter((row) => row.some((cell) => cell.length > 0));
    if (rows.length === 0) {
      continue;
    }
    drew = true;
    const cursor = { page: addPage(pdf), y: PAGE_HEIGHT - MARGIN };
    drawWrapped(pdf, cursor, sheetName, bold, 13, 18);
    cursor.y -= 6;
    drawTable(pdf, cursor, rows, font, bold);
  }

  if (!drew) {
    throw new Error("That spreadsheet is empty");
  }
  return pdfBlob(pdf);
}

async function wordToPdf(file: File): Promise<Blob> {
  const mammoth = await loadMammoth();
  let html: string;
  try {
    const result = await mammoth.convertToHtml(
      { arrayBuffer: await file.arrayBuffer() },
      {
        convertImage: mammoth.images.imgElement(async (image) => {
          const base64 = await image.read("base64");
          return { src: `data:${image.contentType};base64,${base64}` };
        }),
      },
    );
    html = result.value;
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Could not read that Word file");
  }
  if (!html.trim()) {
    throw new Error("That Word file has no text to convert");
  }
  return pdfFromHtml(html);
}

async function loadExcel(): Promise<ExcelModule> {
  try {
    const mod: ExcelModule | { default: ExcelModule } = await import("xlsx");
    if ("read" in mod && typeof mod.read === "function") {
      return mod;
    }
    if ("default" in mod) {
      return mod.default;
    }
    throw new Error("Could not load Excel support");
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Could not load Excel support");
  }
}

async function loadMammoth(): Promise<MammothModule> {
  try {
    const mod: MammothModule | { default: MammothModule } = await import("mammoth");
    if ("convertToHtml" in mod && typeof mod.convertToHtml === "function") {
      return mod;
    }
    if ("default" in mod) {
      return mod.default;
    }
    throw new Error("Could not load Word support");
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Could not load Word support");
  }
}

function htmlToBlocks(html: string): PdfBlock[] {
  if (typeof DOMParser === "undefined") {
    const text = html
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|h1|h2|h3|tr|li)>/gi, "\n")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/[ \t]+/g, " ")
      .trim();
    return text ? [{ type: "paragraph", text }] : [];
  }

  const document = new DOMParser().parseFromString(html, "text/html");
  const blocks: PdfBlock[] = [];
  collectBlocks(document.body, blocks);
  return blocks;
}

function collectBlocks(root: ParentNode, blocks: PdfBlock[]): void {
  for (const node of Array.from(root.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent?.replace(/\s+/g, " ").trim() ?? "";
      if (text) {
        blocks.push({ type: "paragraph", text });
      }
      continue;
    }
    if (!(node instanceof HTMLElement)) {
      continue;
    }
    const tag = node.tagName.toLowerCase();
    if (tag === "h1" || tag === "h2" || tag === "h3") {
      const text = node.textContent?.replace(/\s+/g, " ").trim() ?? "";
      if (text) {
        blocks.push({ type: "heading", level: tag === "h1" ? 1 : tag === "h2" ? 2 : 3, text });
      }
      continue;
    }
    if (tag === "p") {
      const text = node.textContent?.replace(/\s+/g, " ").trim() ?? "";
      if (text) {
        blocks.push({ type: "paragraph", text });
      }
      continue;
    }
    if (tag === "ul" || tag === "ol") {
      const items = Array.from(node.querySelectorAll(":scope > li"))
        .map((item) => item.textContent?.replace(/\s+/g, " ").trim() ?? "")
        .filter((item) => item.length > 0);
      if (items.length > 0) {
        blocks.push({ type: "list", items });
      }
      continue;
    }
    if (tag === "table") {
      const rows = Array.from(node.querySelectorAll("tr")).map((row) =>
        Array.from(row.querySelectorAll("th,td")).map(
          (cell) => cell.textContent?.replace(/\s+/g, " ").trim() ?? "",
        ),
      );
      if (rows.length > 0) {
        blocks.push({ type: "table", rows });
      }
      continue;
    }
    if (tag === "img") {
      const src = node.getAttribute("src") ?? "";
      if (src.startsWith("data:")) {
        blocks.push({ type: "image", dataUrl: src });
      }
      continue;
    }
    collectBlocks(node, blocks);
  }
}

async function drawBlocks(
  pdf: PDFDocument,
  cursor: { page: PDFPage; y: number },
  blocks: PdfBlock[],
  font: PDFFont,
  bold: PDFFont,
): Promise<void> {
  for (const block of blocks) {
    if (block.type === "heading") {
      const size = block.level === 1 ? 16 : block.level === 2 ? 13 : 12;
      drawWrapped(pdf, cursor, block.text, bold, size, size + 6);
      cursor.y -= 4;
      continue;
    }
    if (block.type === "paragraph") {
      drawWrapped(pdf, cursor, block.text, font, 11, 15);
      cursor.y -= 6;
      continue;
    }
    if (block.type === "list") {
      for (const item of block.items) {
        drawWrapped(pdf, cursor, `• ${item}`, font, 11, 15);
      }
      cursor.y -= 6;
      continue;
    }
    if (block.type === "table") {
      drawTable(pdf, cursor, block.rows, font, bold);
      cursor.y -= 8;
      continue;
    }
    await drawDataUrlImage(pdf, cursor, block.dataUrl);
  }
}

function drawTable(
  pdf: PDFDocument,
  cursor: { page: PDFPage; y: number },
  rows: string[][],
  font: PDFFont,
  bold: PDFFont,
): void {
  const columnCount = Math.max(1, ...rows.map((row) => row.length));
  const columnWidth = CONTENT_WIDTH / columnCount;
  const size = columnCount > 8 ? 8 : 9;

  rows.forEach((row, rowIndex) => {
    const cells = Array.from({ length: columnCount }, (_, index) => row[index] ?? "");
    const wrapped = cells.map((cell) => wrapText(cell, rowIndex === 0 ? bold : font, size, columnWidth - 8));
    const lineCount = Math.max(1, ...wrapped.map((lines) => lines.length));
    const rowHeight = lineCount * (size + 3) + 8;
    ensureSpace(pdf, cursor, rowHeight);

    cursor.page.drawRectangle({
      x: MARGIN,
      y: cursor.y - rowHeight,
      width: CONTENT_WIDTH,
      height: rowHeight,
      borderColor: rgb(0.75, 0.75, 0.75),
      borderWidth: 0.6,
      color: rowIndex === 0 ? rgb(0.95, 0.96, 0.98) : rgb(1, 1, 1),
    });

    wrapped.forEach((lines, column) => {
      lines.forEach((line, lineIndex) => {
        cursor.page.drawText(line, {
          x: MARGIN + column * columnWidth + 4,
          y: cursor.y - 12 - lineIndex * (size + 3),
          size,
          font: rowIndex === 0 ? bold : font,
          color: rgb(0.12, 0.12, 0.12),
          maxWidth: columnWidth - 8,
        });
      });
    });
    cursor.y -= rowHeight;
  });
}

async function drawDataUrlImage(
  pdf: PDFDocument,
  cursor: { page: PDFPage; y: number },
  dataUrl: string,
): Promise<void> {
  const comma = dataUrl.indexOf(",");
  if (comma === -1) {
    return;
  }
  const header = dataUrl.slice(0, comma);
  const binary = atob(dataUrl.slice(comma + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  let image: PDFImage;
  try {
    image = header.includes("png") ? await pdf.embedPng(bytes) : await pdf.embedJpg(bytes);
  } catch (error) {
    console.error("Could not embed an image from the Word file", error);
    return;
  }
  const scale = Math.min(CONTENT_WIDTH / image.width, 320 / image.height, 1);
  const width = image.width * scale;
  const height = image.height * scale;
  ensureSpace(pdf, cursor, height + 8);
  cursor.page.drawImage(image, {
    x: MARGIN,
    y: cursor.y - height,
    width,
    height,
  });
  cursor.y -= height + 8;
}

function drawWrapped(
  pdf: PDFDocument,
  cursor: { page: PDFPage; y: number },
  text: string,
  font: PDFFont,
  size: number,
  lineHeight: number,
): void {
  const lines = wrapText(text, font, size, CONTENT_WIDTH);
  for (const line of lines) {
    ensureSpace(pdf, cursor, lineHeight);
    cursor.page.drawText(line, {
      x: MARGIN,
      y: cursor.y - size,
      size,
      font,
      color: rgb(0.12, 0.12, 0.12),
    });
    cursor.y -= lineHeight;
  }
}

function wrapText(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const words = text.replace(/\s+/g, " ").trim().split(" ").filter((word) => word.length > 0);
  if (words.length === 0) {
    return [""];
  }
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(next, size) <= maxWidth) {
      current = next;
      continue;
    }
    if (current) {
      lines.push(current);
    }
    if (font.widthOfTextAtSize(word, size) <= maxWidth) {
      current = word;
      continue;
    }
    current = "";
    let chunk = "";
    for (const character of word) {
      const wider = chunk + character;
      if (font.widthOfTextAtSize(wider, size) <= maxWidth) {
        chunk = wider;
        continue;
      }
      if (chunk) {
        lines.push(chunk);
      }
      chunk = character;
    }
    current = chunk;
  }
  if (current) {
    lines.push(current);
  }
  return lines.length > 0 ? lines : [""];
}

function ensureSpace(pdf: PDFDocument, cursor: { page: PDFPage; y: number }, needed: number): void {
  if (cursor.y - needed >= MARGIN) {
    return;
  }
  cursor.page = addPage(pdf);
  cursor.y = PAGE_HEIGHT - MARGIN;
}

function addPage(pdf: PDFDocument): PDFPage {
  return pdf.addPage([PAGE_WIDTH, PAGE_HEIGHT]);
}

function cellText(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (typeof value === "string") {
    return value.trim();
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === "boolean") {
    return value ? "true" : "false";
  }
  return "";
}

async function pdfBlob(pdf: PDFDocument): Promise<Blob> {
  const bytes = await pdf.save();
  return bytesToBlob(bytes, "application/pdf");
}
