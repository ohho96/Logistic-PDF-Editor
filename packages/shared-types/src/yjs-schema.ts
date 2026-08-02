import * as Y from "yjs";
import type {
  Annotation,
  DocMeta,
  FormFieldValue,
} from "./domain.js";
import { YJS_KEYS } from "./domain.js";

export interface YjsDocumentHandles {
  doc: Y.Doc;
  annotations: Y.Map<Annotation>;
  formFields: Y.Map<FormFieldValue>;
  docMeta: Y.Map<string | DocMeta["status"]>;
}

export function createCollaborativeDoc(): YjsDocumentHandles {
  const doc = new Y.Doc();
  const annotations = doc.getMap<Annotation>(YJS_KEYS.annotations);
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

export function addAnnotation(
  handles: YjsDocumentHandles,
  annotation: Annotation,
  origin?: unknown,
): void {
  handles.doc.transact(() => {
    handles.annotations.set(annotation.id, annotation);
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

export function updateAnnotation(
  handles: YjsDocumentHandles,
  annotationId: string,
  updater: (annotation: Annotation) => Annotation,
  origin?: unknown,
): void {
  const existing = handles.annotations.get(annotationId);
  if (!existing) {
    return;
  }

  handles.doc.transact(() => {
    handles.annotations.set(annotationId, updater(existing));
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
  return Array.from(handles.annotations.values());
}

export function getAllFormFields(handles: YjsDocumentHandles): FormFieldValue[] {
  return Array.from(handles.formFields.values());
}
