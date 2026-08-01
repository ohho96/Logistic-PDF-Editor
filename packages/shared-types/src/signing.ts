import type { PdfRect } from "./domain.js";

export type SigningFieldKind = "signature" | "initials";

/** What the driver does on a guided script step. */
export type SigningScriptStepAction = "read" | "signature" | "initials";

export type SigningRequestStatus =
  | "pending"
  | "in_progress"
  | "completed"
  | "expired";

export interface Driver {
  driverId: string;
  driverNumber: string;
  name: string;
  phoneNumber: string;
  truckNumber: string;
  plateNumber: string;
  createdAt: string;
  updatedAt: string;
}

export interface SignatureAsset {
  assetId: string;
  driverId: string;
  kind: SigningFieldKind;
  /** Durable storage key; may be empty in pure-dev memory mode. */
  s3Key: string;
  /** Convenience payload for clients (dev + download-backed). */
  imageDataUrl: string;
  createdAt: string;
}

export interface SigningFieldCapture {
  imageDataUrl: string;
  assetId: string;
  capturedAt: string;
}

export interface SigningField {
  fieldId: string;
  kind: SigningFieldKind;
  page: number;
  rect: PdfRect;
  label: string;
  required: boolean;
  /** Short explanation shown to the driver for this mark. */
  instruction?: string;
  /** Display / wizard order (ascending). */
  order?: number;
  /** Links this field to a script step snapshot. */
  scriptStepId?: string;
  capture?: SigningFieldCapture;
}

/**
 * Reusable dispatcher-authored guide that walks drivers through
 * what they are reading, initialing, and signing.
 */
export interface SigningScriptStep {
  stepId: string;
  order: number;
  title: string;
  /** Plain-language explanation of what this step means. */
  body: string;
  action: SigningScriptStepAction;
  /** Suggested label when placing the mark on a PDF. */
  fieldLabel?: string;
}

export interface SigningScript {
  scriptId: string;
  name: string;
  description: string;
  steps: SigningScriptStep[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface CreateSigningScriptBody {
  name: string;
  description?: string;
  steps: Array<{
    title: string;
    body: string;
    action: SigningScriptStepAction;
    fieldLabel?: string;
  }>;
}

export interface UpdateSigningScriptBody {
  name?: string;
  description?: string;
  steps?: Array<{
    stepId?: string;
    title: string;
    body: string;
    action: SigningScriptStepAction;
    fieldLabel?: string;
  }>;
}

/** Snapshot of a script step attached to a signing request. */
export interface SigningGuideStep {
  stepId: string;
  order: number;
  title: string;
  body: string;
  action: SigningScriptStepAction;
  /** Present when the step requires a signature or initials mark. */
  fieldId?: string;
}

export interface SigningRequest {
  requestId: string;
  publicToken: string;
  documentId: string;
  title: string;
  status: SigningRequestStatus;
  fields: SigningField[];
  /** Ordered guide steps (script snapshot or generated from fields). */
  steps: SigningGuideStep[];
  scriptId?: string;
  scriptName?: string;
  createdBy: string;
  createdAt: string;
  expiresAt: string;
  completedAt?: string;
  driverId?: string;
}

export interface CreateDriverRequest {
  driverNumber: string;
  name: string;
  phoneNumber: string;
  truckNumber: string;
  plateNumber: string;
}

export interface CreateSigningRequestBody {
  title?: string;
  /** Optional reusable script to snapshot into the request. */
  scriptId?: string;
  fields: Array<{
    kind: SigningFieldKind;
    page: number;
    rect: PdfRect;
    label: string;
    required?: boolean;
    instruction?: string;
    order?: number;
    scriptStepId?: string;
  }>;
  /** Hours until the public link expires. Defaults to 72. */
  expiresInHours?: number;
}

export interface CreateSigningRequestResponse {
  requestId: string;
  publicToken: string;
  publicUrlPath: string;
  expiresAt: string;
}

export interface PublicSigningSession {
  requestId: string;
  title: string;
  status: SigningRequestStatus;
  expiresAt: string;
  documentId: string;
  documentDownloadUrl: string;
  scriptName?: string;
  steps: Array<{
    stepId: string;
    order: number;
    title: string;
    body: string;
    action: SigningScriptStepAction;
    fieldId?: string;
    completed: boolean;
  }>;
  fields: Array<{
    fieldId: string;
    kind: SigningFieldKind;
    page: number;
    rect: PdfRect;
    label: string;
    required: boolean;
    instruction?: string;
    order?: number;
    scriptStepId?: string;
    completed: boolean;
  }>;
}

export interface DriverProfileInput {
  driverNumber: string;
  name: string;
  phoneNumber: string;
  truckNumber: string;
  plateNumber: string;
}

export interface SubmitSigningRequestBody {
  driver: DriverProfileInput;
  captures: Array<{
    fieldId: string;
    imageDataUrl: string;
    /** Reuse a previously saved asset instead of a new drawing. */
    reuseAssetId?: string;
  }>;
}

export interface SubmitSigningResponse {
  requestId: string;
  status: SigningRequestStatus;
  driverId: string;
  savedAssetIds: string[];
}

export interface DriverLookupRequest {
  driverNumber: string;
  phoneNumber: string;
}

export interface DriverLookupResponse {
  found: boolean;
  driver?: Pick<Driver, "driverId" | "driverNumber" | "name" | "truckNumber" | "plateNumber">;
  assets: Array<Pick<SignatureAsset, "assetId" | "kind" | "imageDataUrl" | "createdAt">>;
}
