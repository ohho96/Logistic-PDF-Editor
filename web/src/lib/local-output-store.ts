import type { FilledCopy } from "@logistic-pdf/shared-types";
import { sanitizeFileName } from "./ohho-format";
import {
  getOhhoWorkspace,
  listDirectoryNames,
  readBinaryFile,
  writeBinaryFile,
} from "./ohho-workspace";

export async function saveFilledCopy(fileName: string, blob: Blob): Promise<string> {
  const { out } = getOhhoWorkspace();
  const safeName = sanitizeFileName(fileName);
  await writeBinaryFile(out, safeName, blob);
  return safeName;
}

export async function listFilledCopies(): Promise<FilledCopy[]> {
  const { out } = getOhhoWorkspace();
  const names = await listDirectoryNames(out);
  const copies: FilledCopy[] = [];
  for (const name of names) {
    const file = await readBinaryFile(out, name);
    if (!file || file.size === 0) {
      continue;
    }
    copies.push({
      fileName: name,
      modifiedAt: new Date(file.lastModified).toISOString(),
    });
  }
  return copies.sort((left, right) => right.modifiedAt.localeCompare(left.modifiedAt)).slice(0, 20);
}

export async function getFilledCopyFile(fileName: string): Promise<File> {
  const { out } = getOhhoWorkspace();
  const file = await readBinaryFile(out, fileName);
  if (!file) {
    throw new Error(`Missing file in out/: ${fileName}`);
  }
  return file;
}
