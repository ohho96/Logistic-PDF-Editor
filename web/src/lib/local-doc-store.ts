import type { InitialDocument } from "@logistic-pdf/shared-types";
import {
  OHHO_DOC_CATALOG_FILENAME,
  contentTypeForFileName,
  createEmptyDocCatalog,
  extensionOfFileName,
  isAllowedDocumentFile,
  parseDocCatalog,
  sanitizeFileName,
  serializeDocCatalog,
  type OhhoDocCatalog,
  type OhhoStoredDocument,
} from "./ohho-format";
import {
  getOhhoWorkspace,
  listDirectoryNames,
  readBinaryFile,
  readTextFile,
  removeFile,
  writeBinaryFile,
  writeTextFile,
} from "./ohho-workspace";

type StoreListener = () => void;

function toInitialDocument(item: OhhoStoredDocument, objectUrl?: string): InitialDocument {
  return {
    initialDocumentId: item.id,
    name: item.name,
    description: item.description,
    fileName: item.fileName,
    downloadUrl: objectUrl,
    createdAt: item.createdAt,
    createdBy: item.createdBy,
  };
}

export class LocalDocStore {
  private catalog: OhhoDocCatalog = createEmptyDocCatalog();
  private objectUrls = new Map<string, string>();
  private listeners = new Set<StoreListener>();

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private revokeObjectUrls(): void {
    for (const url of this.objectUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.objectUrls.clear();
  }

  async reload(): Promise<void> {
    this.revokeObjectUrls();
    const { root } = getOhhoWorkspace();
    const raw = await readTextFile(root, OHHO_DOC_CATALOG_FILENAME);
    if (!raw) {
      this.catalog = createEmptyDocCatalog();
      await this.persistCatalog();
      this.notify();
      return;
    }
    try {
      this.catalog = parseDocCatalog(raw);
    } catch {
      this.catalog = createEmptyDocCatalog();
    }
    this.notify();
  }

  private async persistCatalog(): Promise<void> {
    const { root } = getOhhoWorkspace();
    await writeTextFile(root, OHHO_DOC_CATALOG_FILENAME, serializeDocCatalog(this.catalog));
  }

  listDocuments(): InitialDocument[] {
    return this.catalog.items.map((item) => toInitialDocument(item));
  }

  listTemplateDocuments(): InitialDocument[] {
    return this.catalog.items
      .filter((item) => !item.sourceDocumentId)
      .map((item) => toInitialDocument(item));
  }

  getDocument(documentId: string): OhhoStoredDocument | undefined {
    return this.catalog.items.find((item) => item.id === documentId);
  }

  async getDocumentFile(documentId: string): Promise<File> {
    const item = this.getDocument(documentId);
    if (!item) {
      throw new Error("Document not found");
    }
    const { doc } = getOhhoWorkspace();
    const file = await readBinaryFile(doc, item.fileName);
    if (!file) {
      throw new Error(`Missing file in doc/: ${item.fileName}`);
    }
    return file;
  }

  async getDocumentObjectUrl(documentId: string): Promise<string> {
    const existing = this.objectUrls.get(documentId);
    if (existing) {
      return existing;
    }
    const file = await this.getDocumentFile(documentId);
    const url = URL.createObjectURL(file);
    this.objectUrls.set(documentId, url);
    return url;
  }

  async addDocument(
    file: File,
    name: string,
    createdBy: string,
    description?: string,
  ): Promise<InitialDocument> {
    if (!isAllowedDocumentFile(file.name, file.type)) {
      throw new Error("Only PDF and JPG files can be saved in doc/");
    }

    const id = crypto.randomUUID();
    const extension = extensionOfFileName(file.name) || (file.type.includes("pdf") ? "pdf" : "jpg");
    const fileName = `${id}_${sanitizeFileName(name)}.${extension}`;
    const { doc } = getOhhoWorkspace();
    await writeBinaryFile(doc, fileName, file);

    const item: OhhoStoredDocument = {
      id,
      name: name.trim(),
      description: description?.trim() || undefined,
      fileName,
      contentType: file.type || contentTypeForFileName(fileName),
      createdAt: new Date().toISOString(),
      createdBy,
    };
    this.catalog = {
      ...this.catalog,
      items: [...this.catalog.items, item],
    };
    await this.persistCatalog();
    this.notify();
    return toInitialDocument(item);
  }

  async deleteDocument(documentId: string): Promise<void> {
    const item = this.getDocument(documentId);
    if (!item) {
      throw new Error("Document not found");
    }
    const { doc } = getOhhoWorkspace();
    const names = await listDirectoryNames(doc);
    if (names.includes(item.fileName)) {
      await removeFile(doc, item.fileName);
    }
    const objectUrl = this.objectUrls.get(documentId);
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
      this.objectUrls.delete(documentId);
    }
    this.catalog = {
      ...this.catalog,
      items: this.catalog.items.filter((candidate) => candidate.id !== documentId),
    };
    await this.persistCatalog();
    this.notify();
  }
}

export const localDocStore = new LocalDocStore();
