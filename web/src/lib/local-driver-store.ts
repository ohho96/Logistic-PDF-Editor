import type {
  DriverProfile,
  DriverRecord,
  RegisterDriverRequest,
  UpdateDriverRequest,
} from "@logistic-pdf/shared-types";
import { normalizePhoneNumber } from "./phone-utils";
import { joinDriverName } from "./driver-name";
import {
  gridFromDriverSpreadsheet,
  mergeImportedDrivers,
  parseDriverImportGrid,
  type DriverImportSummary,
} from "./driver-import";
import { mergeStoredDrivers, parseSharedDriverFile, serializeDriverShare } from "./driver-merge";
import {
  OHHO_APP_FOLDER_NAME,
  OHHO_DRIVERS_CSV_FILENAME,
  OHHO_DRIVERS_FILENAME,
  OHHO_DRIVERS_LEGACY_FILENAME,
  blobToDataUrl,
  createEmptyOhhoFile,
  driversToCsv,
  parseOhhoFile,
  serializeOhhoFile,
  storedDriverToProfile,
  type OhhoDriverFile,
  type OhhoFillSheet,
  type OhhoStoredDriver,
  type OhhoStoredSignatureAsset,
} from "./ohho-format";
import {
  clearOhhoWorkspace,
  ensureOhhoWorkspace,
  firstParsableText,
  readTextFilePair,
  writeTextFile,
} from "./ohho-workspace";
import { localDocStore } from "./local-doc-store";
import { localScriptStore } from "./local-script-store";

const LEGACY_LOCAL_STORAGE_KEY = "logistic-pdf-drivers-ohho";
const INDEXED_DB_NAME = "logistic-pdf-local";
const INDEXED_DB_STORE = "handles";
const DIRECTORY_HANDLE_KEY = "ohho96-directory";
const LEGACY_DIRECTORY_HANDLE_KEY = "drivers-directory";
const DISK_FOLDER_LABEL = `Documents/${OHHO_APP_FOLDER_NAME}/${OHHO_DRIVERS_FILENAME}`;

type StoreListener = () => void;

function supportsFileSystemAccess(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function isOhhoAppFolder(handle: FileSystemDirectoryHandle): boolean {
  return handle.name.toLowerCase() === OHHO_APP_FOLDER_NAME.toLowerCase();
}

async function queryDirectoryPermission(
  handle: FileSystemDirectoryHandle,
): Promise<PermissionState> {
  if (typeof handle.queryPermission === "function") {
    return handle.queryPermission({ mode: "readwrite" });
  }
  return "prompt";
}

async function openIndexedDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(INDEXED_DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(INDEXED_DB_STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB open failed"));
  });
}

async function saveDirectoryHandle(handle: FileSystemDirectoryHandle): Promise<void> {
  try {
    const db = await openIndexedDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(INDEXED_DB_STORE, "readwrite");
      tx.objectStore(INDEXED_DB_STORE).put(handle, DIRECTORY_HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error("Failed to save directory handle"));
    });
    db.close();
  } catch (error) {
    console.warn("Could not persist Documents/ohho96 folder handle", error);
  }
}

async function loadDirectoryHandle(): Promise<FileSystemDirectoryHandle | null> {
  try {
    const db = await openIndexedDb();
    const handle = await new Promise<FileSystemDirectoryHandle | null>((resolve, reject) => {
      const tx = db.transaction(INDEXED_DB_STORE, "readonly");
      const store = tx.objectStore(INDEXED_DB_STORE);
      const request = store.get(DIRECTORY_HANDLE_KEY);
      request.onsuccess = () => {
        const current = (request.result as FileSystemDirectoryHandle | undefined) ?? null;
        if (current) {
          resolve(current);
          return;
        }
        const legacy = store.get(LEGACY_DIRECTORY_HANDLE_KEY);
        legacy.onsuccess = () =>
          resolve((legacy.result as FileSystemDirectoryHandle | undefined) ?? null);
        legacy.onerror = () => reject(legacy.error ?? new Error("Failed to load directory handle"));
      };
      request.onerror = () => reject(request.error ?? new Error("Failed to load directory handle"));
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}

let pendingLegacyBackup: OhhoDriverFile | null = null;

function takeLegacyBrowserBackup(): OhhoDriverFile | null {
  if (typeof window === "undefined") {
    return null;
  }
  const raw = window.localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
  window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
  if (!raw) {
    return pendingLegacyBackup;
  }
  try {
    const parsed = parseOhhoFile(raw);
    pendingLegacyBackup = parsed.drivers.length > 0 ? parsed : pendingLegacyBackup;
  } catch {
    // Ignore corrupt leftover browser data.
  }
  return pendingLegacyBackup;
}

function consumePendingLegacyBackup(): OhhoDriverFile | null {
  const backup = takeLegacyBrowserBackup();
  pendingLegacyBackup = null;
  return backup;
}

export class FolderSetupCancelledError extends Error {
  constructor() {
    super("Folder setup was cancelled");
    this.name = "FolderSetupCancelledError";
  }
}

export class FolderPermissionDeniedError extends Error {
  constructor() {
    super("Folder permission was not granted");
    this.name = "FolderPermissionDeniedError";
  }
}

export class LocalDriverStore {
  private file: OhhoDriverFile = createEmptyOhhoFile();
  private directoryHandle: FileSystemDirectoryHandle | null = null;
  private savedHandle: FileSystemDirectoryHandle | null = null;
  private persistChain: Promise<void> = Promise.resolve();
  private signatureUrls = new Map<string, string>();
  private listeners = new Set<StoreListener>();
  private storageLabel = "not connected";

  get isFolderConnected(): boolean {
    return this.directoryHandle !== null;
  }

  get hasSavedFolder(): boolean {
    return this.savedHandle !== null;
  }

  get storageLocationLabel(): string {
    return this.storageLabel;
  }

  get supportsDocumentsFolder(): boolean {
    return supportsFileSystemAccess();
  }

  subscribe(listener: StoreListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private resolveSignatureUrl = (assetId: string, imageDataUrl: string): string | undefined => {
    const existing = this.signatureUrls.get(assetId);
    if (existing) {
      return existing;
    }
    const url = URL.createObjectURL(this.dataUrlToBlob(imageDataUrl));
    this.signatureUrls.set(assetId, url);
    return url;
  };

  private dataUrlToBlob(dataUrl: string): Blob {
    const [header, base64 = ""] = dataUrl.split(",");
    const mime = header?.match(/data:(.*?);base64/)?.[1] ?? "image/png";
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new Blob([bytes], { type: mime });
  }

  private revokeSignatureUrls(): void {
    for (const url of this.signatureUrls.values()) {
      URL.revokeObjectURL(url);
    }
    this.signatureUrls.clear();
  }

  private setFile(next: OhhoDriverFile): void {
    this.revokeSignatureUrls();
    this.file = next;
    this.notify();
  }

  private requireFolder(): void {
    if (!this.directoryHandle) {
      throw new Error(`Connect ${DISK_FOLDER_LABEL} before saving driver data`);
    }
  }

  private async ensureOhhoAppFolder(
    selected: FileSystemDirectoryHandle,
  ): Promise<FileSystemDirectoryHandle> {
    if (isOhhoAppFolder(selected)) {
      return selected;
    }
    return selected.getDirectoryHandle(OHHO_APP_FOLDER_NAME, { create: true });
  }

  private async readLegacyDriversFile(
    selected: FileSystemDirectoryHandle,
    appFolder: FileSystemDirectoryHandle,
  ): Promise<OhhoDriverFile | null> {
    const fromAppFolder = await this.readDriverFile(appFolder, OHHO_DRIVERS_LEGACY_FILENAME);
    if (fromAppFolder) {
      return fromAppFolder;
    }
    if (selected === appFolder) {
      return null;
    }
    return (
      (await this.readDriverFile(selected, OHHO_DRIVERS_FILENAME)) ??
      (await this.readDriverFile(selected, OHHO_DRIVERS_LEGACY_FILENAME))
    );
  }

  private async readDriverFile(
    directory: FileSystemDirectoryHandle,
    fileName: string,
  ): Promise<OhhoDriverFile | null> {
    try {
      const handle = await directory.getFileHandle(fileName);
      const file = await handle.getFile();
      if (file.size === 0) {
        return null;
      }
      return parseOhhoFile(await file.text());
    } catch {
      return null;
    }
  }

  private async persistToDisk(): Promise<void> {
    this.requireFolder();
    const directory = this.directoryHandle;
    if (!directory) {
      throw new Error(`Connect ${DISK_FOLDER_LABEL} before saving driver data`);
    }
    const run = this.persistChain.then(() =>
      writeTextFile(directory, OHHO_DRIVERS_FILENAME, serializeOhhoFile(this.file)),
    );
    this.persistChain = run.catch(() => undefined);
    await run;
  }

  async initialize(): Promise<void> {
    takeLegacyBrowserBackup();

    if (!supportsFileSystemAccess()) {
      this.file = createEmptyOhhoFile();
      this.storageLabel = "unsupported browser";
      clearOhhoWorkspace();
      this.notify();
      return;
    }

    const savedHandle = await loadDirectoryHandle();
    this.savedHandle = savedHandle;
    if (!savedHandle) {
      this.file = createEmptyOhhoFile();
      this.storageLabel = "not connected";
      clearOhhoWorkspace();
      this.notify();
      return;
    }

    const permission = await queryDirectoryPermission(savedHandle);
    if (permission !== "granted") {
      this.file = createEmptyOhhoFile();
      this.storageLabel = "permission required";
      clearOhhoWorkspace();
      this.notify();
      return;
    }

    await this.useAppFolder(savedHandle);
  }

  async reconnectSavedFolder(): Promise<void> {
    if (!this.savedHandle) {
      await this.connectDocumentsFolder();
      return;
    }
    if (typeof this.savedHandle.requestPermission === "function") {
      const permission = await this.savedHandle.requestPermission({ mode: "readwrite" });
      if (permission !== "granted") {
        throw new FolderPermissionDeniedError();
      }
    }
    await this.useAppFolder(this.savedHandle);
  }

  async connectDocumentsFolder(): Promise<void> {
    if (!supportsFileSystemAccess()) {
      throw new Error(
        "Use Chrome or Edge on Windows, macOS, or Linux to store files in Documents/ohho96.",
      );
    }

    try {
      const selected = await window.showDirectoryPicker({
        id: "ohho96-documents",
        mode: "readwrite",
        startIn: "documents",
      });
      const appFolder = await this.ensureOhhoAppFolder(selected);
      this.savedHandle = appFolder;
      await saveDirectoryHandle(appFolder);
      await this.useAppFolder(appFolder);
    } catch (error) {
      if (isAbortError(error) || error instanceof FolderSetupCancelledError) {
        throw new FolderSetupCancelledError();
      }
      if (error instanceof DOMException && error.name === "SecurityError") {
        throw new FolderSetupCancelledError();
      }
      throw error;
    }
  }

  private async useAppFolder(directoryHandle: FileSystemDirectoryHandle): Promise<void> {
    const appFolder = await this.ensureOhhoAppFolder(directoryHandle);
    if (appFolder !== directoryHandle) {
      await saveDirectoryHandle(appFolder);
    }

    this.directoryHandle = appFolder;
    this.savedHandle = appFolder;
    await ensureOhhoWorkspace(appFolder);
    const { main, tmp } = await readTextFilePair(appFolder, OHHO_DRIVERS_FILENAME);
    const parsed = firstParsableText([main, tmp], parseOhhoFile);
    if (parsed) {
      this.file = parsed;
      if (firstParsableText([main], parseOhhoFile) === null) {
        await this.persistToDisk();
      }
    } else {
      const migrated = await this.readLegacyDriversFile(directoryHandle, appFolder);
      this.file = migrated ?? consumePendingLegacyBackup() ?? createEmptyOhhoFile();
      if (this.file.drivers.length > 0) {
        await this.persistToDisk();
      }
    }

    await localDocStore.reload().catch((error: unknown) => {
      console.error("Failed to load local doc/ folder", error);
    });
    await localScriptStore.reload().catch((error: unknown) => {
      console.error("Failed to load local scripts/ folder", error);
    });

    this.storageLabel = DISK_FOLDER_LABEL;
    this.notify();
  }

  async importOhhoFile(file: File): Promise<DriverImportSummary> {
    this.requireFolder();
    const incoming = parseSharedDriverFile(await file.text());
    const merged = mergeStoredDrivers(
      this.file.drivers,
      incoming,
      "local",
      new Date().toISOString(),
      () => crypto.randomUUID(),
    );
    this.setFile({
      ...this.file,
      drivers: merged.drivers,
    });
    await this.persistToDisk();
    return {
      added: merged.added,
      updated: merged.updated,
      unchanged: merged.unchanged,
      skipped: [],
    };
  }

  exportOhhoFile(): void {
    const blob = new Blob([serializeDriverShare(this.file.drivers)], { type: "application/json" });
    this.downloadBlob(blob, OHHO_DRIVERS_FILENAME);
  }

  exportCsvFile(): void {
    const blob = new Blob([driversToCsv(this.file.drivers)], { type: "text/csv" });
    this.downloadBlob(blob, OHHO_DRIVERS_CSV_FILENAME);
  }

  async importDriversFromSpreadsheet(file: File, createdBy: string): Promise<DriverImportSummary> {
    this.requireFolder();
    const grid = await gridFromDriverSpreadsheet(file);
    const parsed = parseDriverImportGrid(grid);
    if (parsed.rows.length === 0) {
      const first = parsed.skipped[0];
      throw new Error(
        first
          ? `No drivers imported. ${first.reason} (row ${first.row})`
          : "No drivers imported",
      );
    }

    const merged = mergeImportedDrivers(
      this.file.drivers,
      parsed.rows,
      createdBy,
      new Date().toISOString(),
      () => crypto.randomUUID(),
    );
    this.setFile({
      ...this.file,
      drivers: merged.drivers,
    });
    await this.persistToDisk();
    return {
      added: merged.added,
      updated: merged.updated,
      unchanged: merged.unchanged,
      skipped: parsed.skipped,
    };
  }

  private downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  listDriverRecords(): DriverRecord[] {
    return this.file.drivers.map((driver) => this.toProfile(driver));
  }

  listDriverProfiles(): DriverProfile[] {
    return this.file.drivers.map((driver) => this.toProfile(driver));
  }

  listFillState(): { fillScriptId: string; sheets: OhhoFillSheet[] } {
    return {
      fillScriptId: this.file.fillScriptId,
      sheets: this.file.fills.map((sheet) => ({
        scriptId: sheet.scriptId,
        rows: sheet.rows.map((row) => ({ id: row.id, values: { ...row.values } })),
      })),
    };
  }

  async saveFillState(fillScriptId: string, sheets: OhhoFillSheet[]): Promise<void> {
    this.requireFolder();
    this.file = {
      ...this.file,
      fillScriptId,
      fills: sheets.map((sheet) => ({
        scriptId: sheet.scriptId,
        rows: sheet.rows.map((row) => ({ id: row.id, values: { ...row.values } })),
      })),
    };
    this.notify();
    await this.persistToDisk();
  }

  getDriver(phoneNumber: string): DriverProfile {
    const normalized = normalizePhoneNumber(phoneNumber);
    const driver = this.findDriver(normalized);
    if (!driver) {
      throw new Error("Driver not found");
    }
    return this.toProfile(driver);
  }

  private findDriver(phoneNumber: string): OhhoStoredDriver | undefined {
    return this.file.drivers.find((driver) => driver.phoneNumber === phoneNumber);
  }

  private toProfile(driver: OhhoStoredDriver): DriverProfile {
    return storedDriverToProfile(driver, this.resolveSignatureUrl);
  }

  async registerDriver(
    input: RegisterDriverRequest,
    createdBy: string,
  ): Promise<DriverProfile> {
    this.requireFolder();
    const phoneNumber = normalizePhoneNumber(input.phoneNumber);
    if (this.findDriver(phoneNumber)) {
      throw new Error("That phone number is already in the driver list");
    }

    const driver: OhhoStoredDriver = {
      phoneNumber,
      userId: crypto.randomUUID(),
      driverNumber: input.driverNumber,
      firstName: input.firstName,
      lastName: input.lastName,
      name: joinDriverName(input.firstName, input.lastName, input.name ?? phoneNumber),
      truckNumber: input.truckNumber,
      truckPlate: input.truckPlate,
      partnerNumber: input.partnerNumber,
      createdAt: new Date().toISOString(),
      createdBy,
      assets: [],
    };

    this.setFile({
      ...this.file,
      drivers: [...this.file.drivers, driver],
    });
    await this.persistToDisk();
    return this.toProfile(driver);
  }

  async updateDriver(phoneNumber: string, update: UpdateDriverRequest): Promise<DriverProfile> {
    this.requireFolder();
    const normalized = normalizePhoneNumber(phoneNumber);
    const driver = this.findDriver(normalized);
    if (!driver) {
      throw new Error("Driver not found");
    }

    if (update.driverNumber !== undefined) {
      driver.driverNumber = update.driverNumber;
    }
    if (update.firstName !== undefined) {
      driver.firstName = update.firstName;
    }
    if (update.lastName !== undefined) {
      driver.lastName = update.lastName;
    }
    if (update.firstName !== undefined || update.lastName !== undefined) {
      driver.name = joinDriverName(driver.firstName, driver.lastName, driver.name);
    }
    if (update.truckNumber !== undefined) {
      driver.truckNumber = update.truckNumber;
    }
    if (update.truckPlate !== undefined) {
      driver.truckPlate = update.truckPlate;
    }
    if (update.partnerNumber !== undefined) {
      driver.partnerNumber = update.partnerNumber;
    }

    this.setFile({ ...this.file });
    await this.persistToDisk();
    return this.toProfile(driver);
  }

  async addDriverInitials(
    phoneNumber: string,
    value: string,
    label: string | undefined,
    createdBy: string,
  ): Promise<DriverProfile> {
    this.requireFolder();
    const normalized = normalizePhoneNumber(phoneNumber);
    const driver = this.findDriver(normalized);
    if (!driver) {
      throw new Error("Driver not found");
    }

    driver.assets.push({
      id: crypto.randomUUID(),
      kind: "initials",
      label: label?.trim() || value.trim().toUpperCase(),
      value: value.trim().toUpperCase(),
      createdAt: new Date().toISOString(),
      createdBy,
    });

    this.setFile({ ...this.file });
    await this.persistToDisk();
    return this.toProfile(driver);
  }

  async uploadDriverSignature(
    phoneNumber: string,
    blob: Blob,
    label: string | undefined,
    createdBy: string,
  ): Promise<DriverProfile> {
    this.requireFolder();
    const normalized = normalizePhoneNumber(phoneNumber);
    const driver = this.findDriver(normalized);
    if (!driver) {
      throw new Error("Driver not found");
    }

    const imageDataUrl = await blobToDataUrl(blob);
    const asset: OhhoStoredSignatureAsset = {
      id: crypto.randomUUID(),
      kind: "signature",
      label: label?.trim() || "Signature",
      imageDataUrl,
      createdAt: new Date().toISOString(),
      createdBy,
    };
    driver.assets.push(asset);

    this.setFile({ ...this.file });
    await this.persistToDisk();
    return this.toProfile(driver);
  }

  async deleteDriverAsset(phoneNumber: string, assetId: string): Promise<DriverProfile> {
    this.requireFolder();
    const normalized = normalizePhoneNumber(phoneNumber);
    const driver = this.findDriver(normalized);
    if (!driver) {
      throw new Error("Driver not found");
    }

    const removed = driver.assets.find((asset) => asset.id === assetId);
    if (!removed) {
      throw new Error("Driver asset not found");
    }

    if (removed.kind === "signature") {
      const url = this.signatureUrls.get(removed.id);
      if (url) {
        URL.revokeObjectURL(url);
        this.signatureUrls.delete(removed.id);
      }
    }

    driver.assets = driver.assets.filter((asset) => asset.id !== assetId);
    this.setFile({ ...this.file });
    await this.persistToDisk();
    return this.toProfile(driver);
  }
}

export const localDriverStore = new LocalDriverStore();
