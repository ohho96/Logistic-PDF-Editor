import {
  OHHO_DOC_FOLDER_NAME,
  OHHO_OUT_FOLDER_NAME,
  OHHO_SCRIPTS_FOLDER_NAME,
} from "./ohho-format";

export interface OhhoFolderHandles {
  root: FileSystemDirectoryHandle;
  doc: FileSystemDirectoryHandle;
  scripts: FileSystemDirectoryHandle;
  out: FileSystemDirectoryHandle;
}

let workspace: OhhoFolderHandles | null = null;

export function getOhhoWorkspace(): OhhoFolderHandles {
  if (!workspace) {
    throw new Error("Documents/ohho96 is not connected");
  }
  return workspace;
}

export function hasOhhoWorkspace(): boolean {
  return workspace !== null;
}

export function clearOhhoWorkspace(): void {
  workspace = null;
}

export async function ensureOhhoWorkspace(
  root: FileSystemDirectoryHandle,
): Promise<OhhoFolderHandles> {
  const doc = await root.getDirectoryHandle(OHHO_DOC_FOLDER_NAME, { create: true });
  const scripts = await root.getDirectoryHandle(OHHO_SCRIPTS_FOLDER_NAME, { create: true });
  const out = await root.getDirectoryHandle(OHHO_OUT_FOLDER_NAME, { create: true });
  workspace = { root, doc, scripts, out };
  return workspace;
}

const writeQueues = new Map<string, Promise<void>>();

function queueWrite(fileName: string, task: () => Promise<void>): Promise<void> {
  const previous = writeQueues.get(fileName) ?? Promise.resolve();
  const next = previous.then(task, task);
  writeQueues.set(
    fileName,
    next.catch(() => undefined),
  );
  return next;
}

export function chooseRecoveredText(main: string | null, tmp: string | null): string | null {
  if (main && main.trim().length > 0) {
    return main;
  }
  if (tmp && tmp.trim().length > 0) {
    return tmp;
  }
  return main;
}

export function firstParsableText<T>(
  candidates: Array<string | null>,
  parse: (raw: string) => T,
): T | null {
  for (const raw of candidates) {
    if (!raw || raw.trim().length === 0) {
      continue;
    }
    try {
      return parse(raw);
    } catch {
      // A mid-save file can be truncated; try the next copy.
    }
  }
  return null;
}

export async function readTextFilePair(
  directory: FileSystemDirectoryHandle,
  fileName: string,
): Promise<{ main: string | null; tmp: string | null }> {
  const main = await readTextFile(directory, fileName);
  const tmp = await readTextFile(directory, tempFileName(fileName));
  return { main, tmp };
}

function tempFileName(fileName: string): string {
  return `${fileName}.tmp`;
}

async function writeHandleContents(
  handle: FileSystemFileHandle,
  data: string | Blob,
): Promise<void> {
  const writable = await handle.createWritable();
  try {
    await writable.write(data);
    await writable.close();
  } catch (error) {
    try {
      await writable.abort();
    } catch {
      // The stream may already be closed.
    }
    throw error;
  }
}

async function writeFileSafely(
  directory: FileSystemDirectoryHandle,
  fileName: string,
  data: string | Blob,
): Promise<void> {
  const expectedSize = typeof data === "string" ? data.length : data.size;
  const tmpName = tempFileName(fileName);
  const tmpHandle = await directory.getFileHandle(tmpName, { create: true });
  await writeHandleContents(tmpHandle, data);
  const tmpFile = await tmpHandle.getFile();
  if (expectedSize > 0 && tmpFile.size === 0) {
    throw new Error(`Could not save ${fileName}`);
  }
  const mainHandle = await directory.getFileHandle(fileName, { create: true });
  await writeHandleContents(mainHandle, data);
  try {
    await directory.removeEntry(tmpName);
  } catch {
    // Keep the temp copy if the browser cannot delete it.
  }
}

export async function writeTextFile(
  directory: FileSystemDirectoryHandle,
  fileName: string,
  contents: string,
): Promise<void> {
  await queueWrite(fileName, () => writeFileSafely(directory, fileName, contents));
}

export async function readTextFile(
  directory: FileSystemDirectoryHandle,
  fileName: string,
): Promise<string | null> {
  try {
    const handle = await directory.getFileHandle(fileName);
    const file = await handle.getFile();
    if (file.size === 0) {
      return "";
    }
    return file.text();
  } catch {
    return null;
  }
}

export async function readRecoveredTextFile(
  directory: FileSystemDirectoryHandle,
  fileName: string,
): Promise<string | null> {
  const { main, tmp } = await readTextFilePair(directory, fileName);
  return chooseRecoveredText(main, tmp);
}

export async function writeBinaryFile(
  directory: FileSystemDirectoryHandle,
  fileName: string,
  data: Blob,
): Promise<void> {
  await queueWrite(fileName, () => writeFileSafely(directory, fileName, data));
}

export async function readBinaryFile(
  directory: FileSystemDirectoryHandle,
  fileName: string,
): Promise<File | null> {
  try {
    const handle = await directory.getFileHandle(fileName);
    return handle.getFile();
  } catch {
    return null;
  }
}

export async function removeFile(
  directory: FileSystemDirectoryHandle,
  fileName: string,
): Promise<void> {
  await directory.removeEntry(fileName);
}

export async function listDirectoryNames(
  directory: FileSystemDirectoryHandle,
): Promise<string[]> {
  const names: string[] = [];
  if (typeof directory.entries !== "function") {
    return names;
  }
  try {
    for await (const [name] of directory.entries()) {
      names.push(name);
    }
  } catch (error) {
    console.error("Failed to list folder entries", error);
  }
  return names;
}
