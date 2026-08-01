import type {
  Annotation,
  DocMeta,
  FormFieldValue,
  UserRole,
} from "./domain.js";

export interface CreateDocumentRequest {
  title: string;
}

export interface CreateDocumentResponse {
  documentId: string;
  versionId: string;
  uploadUrl: string;
}

export interface DocumentSummary {
  documentId: string;
  title: string;
  status: DocMeta["status"];
  activeVersionId: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
}

export interface DocumentDetail extends DocumentSummary {
  downloadUrl: string;
  role: UserRole;
}

export interface DocumentVersion {
  versionId: string;
  documentId: string;
  s3Key: string;
  uploadedBy: string;
  uploadedAt: string;
  pageCount?: number;
}

export interface ShareDocumentRequest {
  userId: string;
  role: UserRole;
}

export interface ShareDocumentResponse {
  documentId: string;
  userId: string;
  role: UserRole;
}

export interface AuditLogEntry {
  auditId: string;
  documentId: string;
  userId: string;
  action: AuditAction;
  metadata: Record<string, string>;
  timestamp: string;
}

export type AuditAction =
  | "document.created"
  | "document.version_uploaded"
  | "document.shared"
  | "document.share_revoked"
  | "session.joined"
  | "session.left"
  | "form.submitted"
  | "signature.applied"
  | "snapshot.restored"
  | "signing.request_created"
  | "signing.request_completed"
  | "signing.script_created"
  | "signing.script_updated"
  | "signing.script_deleted"
  | "driver.upserted";

export interface WsTokenResponse {
  token: string;
  expiresAt: string;
  wsUrl: string;
}

export interface ApiError {
  error: string;
  code: string;
}

export interface PaginatedResponse<T> {
  items: T[];
  nextCursor?: string;
}

export interface UploadVersionResponse {
  versionId: string;
  uploadUrl: string;
}

export interface RestoreSnapshotRequest {
  snapshotKey: string;
}

export interface YjsSnapshotMeta {
  documentId: string;
  s3Key: string;
  createdAt: string;
}

export type SerializedAnnotation = Annotation;
export type SerializedFormField = FormFieldValue;
export type SerializedDocMeta = DocMeta;
