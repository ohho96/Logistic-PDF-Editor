export type UserRole = "dispatcher" | "terminal" | "viewer";

export type DocumentStatus = "draft" | "in_transit" | "delivered";

export type AnnotationType = "highlight" | "stamp" | "freehand" | "signature";

export type FormFieldType = "text" | "checkbox" | "radio" | "dropdown" | "signature";

export interface PdfRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface HighlightPayload {
  kind: "highlight";
  rect: PdfRect;
  color: string;
}

export interface StampPayload {
  kind: "stamp";
  rect: PdfRect;
  label: string;
  color: string;
}

export interface FreehandPayload {
  kind: "freehand";
  points: Point[];
  strokeWidth: number;
  color: string;
}

export interface SignaturePayload {
  kind: "signature";
  rect: PdfRect;
  imageDataUrl?: string;
  vectorPath?: Point[];
  signerName: string;
  driverPhoneNumber?: string;
  placedByDispatcher?: boolean;
  pendingDriverConfirmation?: boolean;
  confirmedAt?: string;
  confirmedBy?: string;
}

export type AnnotationPayload =
  | HighlightPayload
  | StampPayload
  | FreehandPayload
  | SignaturePayload;

export interface Annotation {
  id: string;
  type: AnnotationType;
  page: number;
  authorId: string;
  createdAt: string;
  payload: AnnotationPayload;
}

export interface FormFieldValue {
  fieldId: string;
  page: number;
  name: string;
  type: FormFieldType;
  value: string | boolean;
  lockedBy?: string;
  updatedAt: string;
}

export interface DocMeta {
  activeVersionId: string;
  title: string;
  status: DocumentStatus;
}

export interface AwarenessState {
  userId: string;
  displayName: string;
  role: UserRole;
  cursor?: { page: number; x: number; y: number };
  selectedAnnotationId?: string;
}

export const YJS_KEYS = {
  annotations: "annotations",
  formFields: "formFields",
  docMeta: "docMeta",
} as const;

export const STAMP_LABELS = [
  "Received",
  "Damaged",
  "Hold",
  "Delivered",
  "In Transit",
] as const;

export type StampLabel = (typeof STAMP_LABELS)[number];

export const ROLE_PERMISSIONS: Record<
  UserRole,
  {
    canAnnotate: boolean;
    canFillForms: boolean;
    canShare: boolean;
    canUploadVersion: boolean;
  }
> = {
  dispatcher: {
    canAnnotate: true,
    canFillForms: true,
    canShare: true,
    canUploadVersion: true,
  },
  terminal: {
    canAnnotate: true,
    canFillForms: true,
    canShare: false,
    canUploadVersion: false,
  },
  viewer: {
    canAnnotate: false,
    canFillForms: false,
    canShare: false,
    canUploadVersion: false,
  },
};
