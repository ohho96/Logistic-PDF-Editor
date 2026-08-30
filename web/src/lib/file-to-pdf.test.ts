import { describe, expect, it } from "vitest";
import {
  classifyConvertibleFile,
  convertFileToPdf,
  mergePdfBlobs,
  pdfFromHtml,
  pdfNameFromSource,
} from "./file-to-pdf";

const TINY_JPEG_BINARY = atob(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAkGBwgHBgkIBwgKCgkLDRYPDQwMDRsUFRAWIB0iIiAdHx8kKDQsJCYxJx8fLT0tMTU3Ojo6Iys/RD84QzQ5OjcBCgoKDQwNGg8PGjclHyU3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3Nzc3N//AABEIAAEAAQMBIgACEQEDEQH/xAAXAAADAQAAAAAAAAAAAAAAAAABAgQAH//EABQBAQAAAAAAAAAAAAAAAAAAAAD/2gAMAwEAAhEDEQA/AL+AD//Z",
);
const TINY_JPEG = new Uint8Array(TINY_JPEG_BINARY.length);
for (let index = 0; index < TINY_JPEG_BINARY.length; index += 1) {
  TINY_JPEG[index] = TINY_JPEG_BINARY.charCodeAt(index);
}

function fileFrom(name: string, bytes: Uint8Array, type: string): File {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new File([copy.buffer], name, { type });
}

describe("classifyConvertibleFile", () => {
  it("classifies office and image types", () => {
    expect(classifyConvertibleFile(new File([], "scan.jpg", { type: "image/jpeg" }))).toBe("image");
    expect(classifyConvertibleFile(new File([], "logo.png", { type: "image/png" }))).toBe("image");
    expect(classifyConvertibleFile(new File([], "letter.docx"))).toBe("word");
    expect(classifyConvertibleFile(new File([], "rates.xlsx"))).toBe("excel");
    expect(classifyConvertibleFile(new File([], "rates.csv", { type: "text/csv" }))).toBe("excel");
    expect(classifyConvertibleFile(new File([], "already.pdf", { type: "application/pdf" }))).toBe(
      "pdf",
    );
  });

  it("rejects older Word .doc and unknown types", () => {
    expect(() => classifyConvertibleFile(new File([], "old.doc"))).toThrow(".docx");
    expect(() => classifyConvertibleFile(new File([], "notes.txt"))).toThrow("JPG");
  });
});

describe("pdfNameFromSource", () => {
  it("keeps a safe base name and uses .pdf", () => {
    expect(pdfNameFromSource("Rate Con 12.docx")).toBe("Rate-Con-12.pdf");
    expect(pdfNameFromSource("scan.JPG")).toBe("scan.pdf");
  });
});

describe("convertFileToPdf", () => {
  it("embeds a JPEG on a letter page", async () => {
    const converted = await convertFileToPdf(fileFrom("pod.jpg", TINY_JPEG, "image/jpeg"));
    expect(converted.fileName).toBe("pod.pdf");
    expect(converted.blob.type).toBe("application/pdf");
    expect(converted.blob.size).toBeGreaterThan(100);
  });

  it("turns a CSV spreadsheet into a PDF", async () => {
    const csv = "Load,Driver\n1001,Ann Driver\n1002,Pat Lee\n";
    const converted = await convertFileToPdf(
      new File([csv], "loads.csv", { type: "text/csv" }),
    );
    expect(converted.fileName).toBe("loads.pdf");
    expect(converted.blob.size).toBeGreaterThan(100);
  });

  it("passes a PDF through", async () => {
    const first = await convertFileToPdf(fileFrom("pod.jpg", TINY_JPEG, "image/jpeg"));
    const bytes = new Uint8Array(await first.blob.arrayBuffer());
    const copy = await convertFileToPdf(fileFrom("same.pdf", bytes, "application/pdf"));
    expect(copy.fileName).toBe("same.pdf");
    expect(copy.blob.size).toBe(first.blob.size);
  });
});

describe("pdfFromHtml", () => {
  it("draws Word-like HTML when DOMParser is unavailable", async () => {
    const blob = await pdfFromHtml("<h1>BOL</h1><p>Container ABC123</p>", "Letter");
    expect(blob.type).toBe("application/pdf");
    expect(blob.size).toBeGreaterThan(100);
  });
});

describe("mergePdfBlobs", () => {
  it("joins two converted PDFs", async () => {
    const one = await convertFileToPdf(fileFrom("a.jpg", TINY_JPEG, "image/jpeg"));
    const two = await convertFileToPdf(new File(["A,B\n1,2\n"], "b.csv", { type: "text/csv" }));
    const merged = await mergePdfBlobs([one.blob, two.blob]);
    expect(merged.size).toBeGreaterThan(one.blob.size);
  });
});
