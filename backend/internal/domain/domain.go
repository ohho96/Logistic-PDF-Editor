package domain

type UserRole string

const (
	RoleDispatcher UserRole = "dispatcher"
	RoleTerminal   UserRole = "terminal"
	RoleViewer     UserRole = "viewer"
)

type DocumentStatus string

const (
	StatusDraft      DocumentStatus = "draft"
	StatusInTransit  DocumentStatus = "in_transit"
	StatusDelivered  DocumentStatus = "delivered"
)

type AuditAction string

const (
	AuditDocumentCreated       AuditAction = "document.created"
	AuditVersionUploaded       AuditAction = "document.version_uploaded"
	AuditDocumentShared        AuditAction = "document.shared"
	AuditShareRevoked          AuditAction = "document.share_revoked"
	AuditSessionJoined         AuditAction = "session.joined"
	AuditSnapshotRestored      AuditAction = "snapshot.restored"
	AuditDriverInvited         AuditAction = "driver.invited"
	AuditDriverRegistered      AuditAction = "driver.registered"
	AuditDriverProfileUpdated  AuditAction = "driver.profile_updated"
	AuditDriverSignatureUpdated AuditAction = "driver.signature_updated"
	AuditSignaturePlacedByDispatcher AuditAction = "signature.placed_by_dispatcher"
)

type DocumentSummary struct {
	DocumentID      string         `json:"documentId"`
	Title           string         `json:"title"`
	Status          DocumentStatus `json:"status"`
	ActiveVersionID string         `json:"activeVersionId"`
	CreatedAt       string         `json:"createdAt"`
	UpdatedAt       string         `json:"updatedAt"`
	CreatedBy       string         `json:"createdBy"`
}

type DocumentDetail struct {
	DocumentSummary
	DownloadURL string   `json:"downloadUrl"`
	Role        UserRole `json:"role"`
}

type DocumentVersion struct {
	VersionID  string `json:"versionId"`
	DocumentID string `json:"documentId"`
	S3Key      string `json:"s3Key"`
	UploadedBy string `json:"uploadedBy"`
	UploadedAt string `json:"uploadedAt"`
	PageCount  *int   `json:"pageCount,omitempty"`
}

type AuditLogEntry struct {
	AuditID    string            `json:"auditId"`
	DocumentID string            `json:"documentId"`
	UserID     string            `json:"userId"`
	Action     AuditAction       `json:"action"`
	Metadata   map[string]string `json:"metadata"`
	Timestamp  string            `json:"timestamp"`
}

type DriverRecord struct {
	PhoneNumber          string `json:"phoneNumber" dynamodbav:"phoneNumber"`
	UserID               string `json:"userId" dynamodbav:"userId"`
	Name                 string `json:"name" dynamodbav:"name"`
	Initials             string `json:"initials,omitempty" dynamodbav:"initials,omitempty"`
	SignatureS3Key       string `json:"signatureS3Key,omitempty" dynamodbav:"signatureS3Key,omitempty"`
	SignatureUpdatedAt   string `json:"signatureUpdatedAt,omitempty" dynamodbav:"signatureUpdatedAt,omitempty"`
	SignatureUpdatedBy   string `json:"signatureUpdatedBy,omitempty" dynamodbav:"signatureUpdatedBy,omitempty"`
	CreatedAt            string `json:"createdAt" dynamodbav:"createdAt"`
	CreatedBy            string `json:"createdBy" dynamodbav:"createdBy"`
}

type DriverInvite struct {
	InviteID       string `json:"inviteId" dynamodbav:"inviteId"`
	DocumentID     string `json:"documentId" dynamodbav:"documentId"`
	PhoneNumber    string `json:"phoneNumber" dynamodbav:"phoneNumber"`
	InvitedBy      string `json:"invitedBy" dynamodbav:"invitedBy"`
	CreatedAt      string `json:"createdAt" dynamodbav:"createdAt"`
	ExpiresAt      string `json:"expiresAt" dynamodbav:"expiresAt"`
	ExpiresAtEpoch int64  `json:"expiresAtEpoch" dynamodbav:"expiresAtEpoch"`
}

type DocumentAccess struct {
	DocumentID string
	UserID     string
	Role       UserRole
}

type AuthClaims struct {
	UserID string
	Email  string
	Role   UserRole
}

type APIError struct {
	Error string `json:"error"`
	Code  string `json:"code"`
}
