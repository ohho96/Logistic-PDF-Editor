import type { PdfRect } from "./domain.js";

export type SigningFieldKind = "signature" | "initials";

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
  capture?: SigningFieldCapture;
}

export interface SigningRequest {
  requestId: string;
  publicToken: string;
  documentId: string;
  title: string;
  status: SigningRequestStatus;
  fields: SigningField[];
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
  fields: Array<{
    kind: SigningFieldKind;
    page: number;
    rect: PdfRect;
    label: string;
    required?: boolean;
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
  fields: Array<{
    fieldId: string;
    kind: SigningFieldKind;
    page: number;
    rect: PdfRect;
    label: string;
    required: boolean;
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
