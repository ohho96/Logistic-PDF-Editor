import type {
  CreateScriptRequest,
  ScriptSlot,
  SigningScript,
} from "@logistic-pdf/shared-types";
import {
  parseStoredScript,
  serializeStoredScript,
  type OhhoStoredScript,
} from "./ohho-format";
import { localDocStore } from "./local-doc-store";
import {
  getOhhoWorkspace,
  listDirectoryNames,
  firstParsableText,
  readTextFilePair,
  removeFile,
  writeTextFile,
} from "./ohho-workspace";
import {
  buildScriptShare,
  parseScriptShare,
  scriptShareBlob,
  shareFileName,
  templateFileFromShare,
} from "./script-share";

type StoreListener = () => void;

function scriptFileName(scriptId: string): string {
  return `${scriptId}.ohho96`;
}

function toSigningScript(script: OhhoStoredScript): SigningScript {
  const slots = script.slots;
  return {
    scriptId: script.scriptId,
    name: script.name,
    initialDocumentId: script.documentId,
    slots,
    createdAt: script.createdAt,
    createdBy: script.createdBy,
  };
}

export class LocalScriptStore {
  private scripts = new Map<string, OhhoStoredScript>();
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

  async reload(): Promise<void> {
    const { scripts } = getOhhoWorkspace();
    const names = await listDirectoryNames(scripts);
    const next = new Map<string, OhhoStoredScript>();
    for (const name of names) {
      if (!name.endsWith(".ohho96") || name.endsWith(".tmp")) {
        continue;
      }
      const { main, tmp } = await readTextFilePair(scripts, name);
      const parsed = firstParsableText([main, tmp], parseStoredScript);
      if (!parsed) {
        continue;
      }
      next.set(parsed.scriptId, parsed);
    }
    this.scripts = next;
    this.notify();
  }

  listScripts(): SigningScript[] {
    return [...this.scripts.values()]
      .map(toSigningScript)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  getScript(scriptId: string): OhhoStoredScript | undefined {
    return this.scripts.get(scriptId);
  }

  private async persist(script: OhhoStoredScript): Promise<void> {
    const { scripts } = getOhhoWorkspace();
    await writeTextFile(scripts, scriptFileName(script.scriptId), serializeStoredScript(script));
    this.scripts.set(script.scriptId, script);
    this.notify();
  }

  async createScript(input: CreateScriptRequest, createdBy: string): Promise<SigningScript> {
    if (!input.name.trim()) {
      throw new Error("Script name is required");
    }
    if (!input.initialDocumentId) {
      throw new Error("Select a document from doc/");
    }
    if (!localDocStore.getDocument(input.initialDocumentId)) {
      throw new Error("Document not found in doc/");
    }
    if ((input.slots ?? []).length === 0) {
      throw new Error("Mark at least one field on the document");
    }

    const script: OhhoStoredScript = {
      version: 1,
      kind: "script",
      scriptId: crypto.randomUUID(),
      name: input.name.trim(),
      documentId: input.initialDocumentId,
      slots: input.slots ?? [],
      createdAt: new Date().toISOString(),
      createdBy,
    };
    await this.persist(script);
    return toSigningScript(script);
  }

  async updateSlots(scriptId: string, slots: ScriptSlot[]): Promise<SigningScript> {
    const script = this.scripts.get(scriptId);
    if (!script) {
      throw new Error("Script not found");
    }
    const next = { ...script, slots };
    await this.persist(next);
    return toSigningScript(next);
  }

  async renameScript(scriptId: string, name: string): Promise<SigningScript> {
    const script = this.scripts.get(scriptId);
    if (!script) {
      throw new Error("Script not found");
    }
    if (!name.trim()) {
      throw new Error("Script name is required");
    }
    const next = { ...script, name: name.trim() };
    await this.persist(next);
    return toSigningScript(next);
  }

  async duplicateScript(scriptId: string, createdBy: string): Promise<SigningScript> {
    const script = this.scripts.get(scriptId);
    if (!script) {
      throw new Error("Script not found");
    }
    return this.createScript(
      {
        name: `${script.name} copy`,
        initialDocumentId: script.documentId,
        slots: script.slots,
      },
      createdBy,
    );
  }

  async deleteScript(scriptId: string): Promise<void> {
    const script = this.scripts.get(scriptId);
    if (!script) {
      throw new Error("Script not found");
    }
    const { scripts } = getOhhoWorkspace();
    await removeFile(scripts, scriptFileName(scriptId));
    this.scripts.delete(scriptId);
    this.notify();
  }

  async exportShare(scriptId: string): Promise<{ blob: Blob; fileName: string }> {
    const script = this.scripts.get(scriptId);
    if (!script) {
      throw new Error("Script not found");
    }
    const document = localDocStore.getDocument(script.documentId);
    if (!document) {
      throw new Error("Template not found in Templates. Add the PDF or JPG before sharing.");
    }
    const templateFile = await localDocStore.getDocumentFile(script.documentId);
    const pack = await buildScriptShare({
      name: script.name,
      slots: script.slots,
      templateName: document.name,
      templateFile,
    });
    return {
      blob: scriptShareBlob(pack),
      fileName: shareFileName(script.name),
    };
  }

  async importShare(file: File, createdBy: string): Promise<SigningScript> {
    const raw = await file.text();
    const pack = parseScriptShare(raw);
    const template = templateFileFromShare(pack);
    const document = await localDocStore.addDocument(
      template,
      pack.template.name,
      createdBy,
      "Imported with shared script",
    );
    return this.createScript(
      {
        name: pack.name,
        initialDocumentId: document.initialDocumentId,
        slots: pack.slots,
      },
      createdBy,
    );
  }
}

export const localScriptStore = new LocalScriptStore();
