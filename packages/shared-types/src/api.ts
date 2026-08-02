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
  | "driver.invited"
  | "driver.registered"
  | "driver.profile_updated"
  | "driver.signature_updated"
  | "signature.placed_by_dispatcher";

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

export interface DriverRecord {
  phoneNumber: string;
  userId: string;
  name: string;
  initials?: string;
  signatureS3Key?: string;
  signatureUpdatedAt?: string;
  signatureUpdatedBy?: string;
  createdAt: string;
  createdBy: string;
}

export interface DriverProfile extends DriverRecord {
  signatureUrl?: string;
}

export interface RegisterDriverRequest {
  phoneNumber: string;
  name: string;
  initials?: string;
}

export interface UpdateDriverRequest {
  name?: string;
  initials?: string;
}

export interface PlaceDriverSignatureRequest {
  driverPhoneNumber: string;
  annotationId: string;
}

export interface RegisterDriverResponse {
  phoneNumber: string;
  userId: string;
  name: string;
}

export interface InviteDriverRequest {
  phoneNumber: string;
}

export interface InviteDriverResponse {
  documentId: string;
  phoneNumber: string;
  signUrl: string;
  inviteId: string;
  expiresAt: string;
}

export interface PhoneAuthStartRequest {
  phoneNumber: string;
  documentId?: string;
  inviteToken?: string;
}

export interface PhoneAuthStartResponse {
  session: string;
  phoneNumber: string;
  message: string;
}

export interface PhoneAuthVerifyRequest {
  phoneNumber: string;
  code: string;
  session: string;
}

export interface PhoneAuthVerifyResponse {
  token: string;
  refreshToken?: string;
  expiresIn: number;
  userId: string;
  phoneNumber: string;
  role: UserRole;
}

export interface InviteValidationResponse {
  documentId: string;
  phoneNumber: string;
  documentTitle: string;
  valid: boolean;
}
