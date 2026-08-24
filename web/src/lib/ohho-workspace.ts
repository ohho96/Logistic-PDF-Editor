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

export async function writeTextFile(
  directory: FileSystemDirectoryHandle,
  fileName: string,
  contents: string,
): Promise<void> {
  const handle = await directory.getFileHandle(fileName, { create: true });
  const writable = await handle.createWritable();
  await writable.write(contents);
  await writable.close();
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

export async function writeBinaryFile(
  directory: FileSystemDirectoryHandle,
  fileName: string,
  data: Blob,
): Promise<void> {
  const handle = await directory.getFileHandle(fileName, { create: true });
  const writable = await handle.createWritable();
  await writable.write(data);
  await writable.close();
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
