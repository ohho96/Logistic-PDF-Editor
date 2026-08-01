import * as Y from "yjs";
import type {
  Annotation,
  DocMeta,
  FormFieldValue,
} from "./domain.js";
import { YJS_KEYS } from "./domain.js";

export interface YjsDocumentHandles {
  doc: Y.Doc;
  /**
   * Annotation values are JSON strings for Yrs/YSwift ↔ Yjs interop.
   * Use {@link parseStoredAnnotation} / {@link getAllAnnotations} at read boundaries.
   */
  annotations: Y.Map<string>;
  formFields: Y.Map<FormFieldValue>;
  docMeta: Y.Map<string | DocMeta["status"]>;
}

export function createCollaborativeDoc(): YjsDocumentHandles {
  const doc = new Y.Doc();
  const annotations = doc.getMap<string>(YJS_KEYS.annotations);
  const formFields = doc.getMap<FormFieldValue>(YJS_KEYS.formFields);
  const docMeta = doc.getMap<string | DocMeta["status"]>(YJS_KEYS.docMeta);

  return { doc, annotations, formFields, docMeta };
}

export function initDocMeta(
  handles: YjsDocumentHandles,
  meta: DocMeta,
): void {
  handles.doc.transact(() => {
    handles.docMeta.set("activeVersionId", meta.activeVersionId);
    handles.docMeta.set("title", meta.title);
    handles.docMeta.set("status", meta.status);
  });
}

export function readDocMeta(handles: YjsDocumentHandles): DocMeta | null {
  const activeVersionId = handles.docMeta.get("activeVersionId");
  const title = handles.docMeta.get("title");
  const status = handles.docMeta.get("status");

  if (
    typeof activeVersionId !== "string" ||
    typeof title !== "string" ||
    typeof status !== "string"
  ) {
    return null;
  }

  if (status !== "draft" && status !== "in_transit" && status !== "delivered") {
    return null;
  }

  return {
    activeVersionId,
    title,
    status,
  };
}

export function serializeAnnotation(annotation: Annotation): string {
  return JSON.stringify(annotation);
}

/**
 * Parses an annotation stored in the shared Y.Map.
 * Accepts JSON strings (Yrs/YSwift + current web) and legacy object values.
 */
export function parseStoredAnnotation(raw: unknown): Annotation | null {
  if (typeof raw === "string") {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isAnnotation(parsed)) {
        return null;
      }
      return parsed;
    } catch {
      return null;
    }
  }

  if (isAnnotation(raw)) {
    return raw;
  }

  return null;
}

function isAnnotation(value: unknown): value is Annotation {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    typeof record.type === "string" &&
    typeof record.page === "number" &&
    typeof record.authorId === "string" &&
    typeof record.createdAt === "string" &&
    typeof record.payload === "object" &&
    record.payload !== null
  );
}

export function addAnnotation(
  handles: YjsDocumentHandles,
  annotation: Annotation,
  origin?: unknown,
): void {
  handles.doc.transact(() => {
    handles.annotations.set(annotation.id, serializeAnnotation(annotation));
  }, origin);
}

export function removeAnnotation(
  handles: YjsDocumentHandles,
  annotationId: string,
  origin?: unknown,
): void {
  handles.doc.transact(() => {
    handles.annotations.delete(annotationId);
  }, origin);
}

export function setFormFieldValue(
  handles: YjsDocumentHandles,
  field: FormFieldValue,
  origin?: unknown,
): void {
  handles.doc.transact(() => {
    handles.formFields.set(field.fieldId, field);
  }, origin);
}

export function lockFormField(
  handles: YjsDocumentHandles,
  fieldId: string,
  userId: string,
  origin?: unknown,
): boolean {
  const existing = handles.formFields.get(fieldId);
  if (!existing) {
    return false;
  }

  if (existing.lockedBy && existing.lockedBy !== userId) {
    return false;
  }

  handles.doc.transact(() => {
    handles.formFields.set(fieldId, {
      ...existing,
      lockedBy: userId,
      updatedAt: new Date().toISOString(),
    });
  }, origin);

  return true;
}

export function unlockFormField(
  handles: YjsDocumentHandles,
  fieldId: string,
  userId: string,
  origin?: unknown,
): void {
  const existing = handles.formFields.get(fieldId);
  if (!existing || existing.lockedBy !== userId) {
    return;
  }

  handles.doc.transact(() => {
    const { lockedBy: _, ...rest } = existing;
    handles.formFields.set(fieldId, {
      ...rest,
      updatedAt: new Date().toISOString(),
    });
  }, origin);
}

export function updateDocMetaStatus(
  handles: YjsDocumentHandles,
  status: DocMeta["status"],
  origin?: unknown,
): void {
  handles.doc.transact(() => {
    handles.docMeta.set("status", status);
  }, origin);
}

export function updateActiveVersionId(
  handles: YjsDocumentHandles,
  versionId: string,
  origin?: unknown,
): void {
  handles.doc.transact(() => {
    handles.docMeta.set("activeVersionId", versionId);
  }, origin);
}

export function getAllAnnotations(handles: YjsDocumentHandles): Annotation[] {
  const annotations: Annotation[] = [];
  for (const raw of handles.annotations.values()) {
    const parsed = parseStoredAnnotation(raw);
    if (parsed) {
      annotations.push(parsed);
    }
  }
  return annotations;
}

export function getAllFormFields(handles: YjsDocumentHandles): FormFieldValue[] {
  return Array.from(handles.formFields.values());
}
