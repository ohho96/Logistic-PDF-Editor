package httpapi

import (
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/cors"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/auth"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/cognito"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/config"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/domain"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/phone"
	s3client "github.com/ohho96/logistic-pdf-editor/backend/internal/s3client"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/snapshot"
	snsclient "github.com/ohho96/logistic-pdf-editor/backend/internal/sns"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/store"
)

const maxUploadBytes = 50 << 20

type Deps struct {
	Cfg       *config.Config
	Auth      *auth.Service
	Docs      *store.DocumentsStore
	Drivers   *store.DriversStore
	Invites   *store.InvitesStore
	S3        *s3client.Client
	Cognito   *cognito.Service
	SNS       *snsclient.Client
	Snapshots *snapshot.Manager
}

func NewRouter(deps Deps) http.Handler {
	r := chi.NewRouter()
	r.Use(cors.Handler(cors.Options{
		AllowedOrigins:   []string{"*"},
		AllowedMethods:   []string{"GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"},
		AllowedHeaders:   []string{"Accept", "Authorization", "Content-Type"},
		AllowCredentials: false,
		MaxAge:           300,
	}))

	r.Get("/health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{
			"status":    "ok",
			"timestamp": time.Now().UTC().Format(time.RFC3339),
		})
	})

	if deps.Cfg.IsDevelopment {
		r.Get("/dev/token", func(w http.ResponseWriter, req *http.Request) {
			userID := req.URL.Query().Get("userId")
			if userID == "" {
				userID = "dev-user-1"
			}
			email := req.URL.Query().Get("email")
			if email == "" {
				email = "dev@example.com"
			}
			role := domain.UserRole(req.URL.Query().Get("role"))
			if role != domain.RoleDispatcher && role != domain.RoleTerminal && role != domain.RoleViewer {
				role = domain.RoleDispatcher
			}
			token, err := auth.CreateDevToken(deps.Cfg, userID, email, role)
			if err != nil {
				writeError(w, http.StatusForbidden, err.Error(), "FORBIDDEN")
				return
			}
			writeJSON(w, http.StatusOK, map[string]string{"token": token})
		})
	}

	r.Route("/api/auth", func(ar chi.Router) {
		ar.Post("/phone/start", deps.handlePhoneStart)
		ar.Post("/phone/verify", deps.handlePhoneVerify)
		ar.Get("/invite/{token}", deps.handleValidateInvite)
	})

	r.Route("/api", func(api chi.Router) {
		api.Use(auth.Middleware(deps.Auth))
		api.Get("/documents", deps.handleListDocuments)
		api.Post("/documents", deps.handleCreateDocument)
		api.Get("/documents/{id}", deps.handleGetDocument)
		api.Post("/documents/{id}/versions", deps.handleCreateVersion)
		api.Get("/documents/{id}/versions", deps.handleListVersions)
		api.Post("/documents/{id}/share", deps.handleShareDocument)
		api.Delete("/documents/{id}/share/{targetUserId}", deps.handleRevokeShare)
		api.Get("/documents/{id}/audit", deps.handleGetAudit)
		api.Post("/documents/{id}/snapshots/restore", deps.handleRestoreSnapshot)
		api.Post("/documents/{id}/invite-driver", deps.handleInviteDriver)
		api.Post("/documents/{id}/driver-signature-placed", deps.handlePlaceDriverSignatureAudit)
		api.Get("/ws-token", deps.handleWSToken)
		api.Post("/drivers", deps.handleRegisterDriver)
		api.Get("/drivers", deps.handleListDrivers)
		api.Get("/drivers/me", deps.handleGetDriverMe)
		api.Get("/drivers/{phoneNumber}", deps.handleGetDriver)
		api.Patch("/drivers/{phoneNumber}", deps.handlePatchDriver)
		api.Put("/drivers/{phoneNumber}/signature", deps.handlePutDriverSignature)
		api.Delete("/drivers/{phoneNumber}/signature", deps.handleDeleteDriverSignature)

		if deps.Cfg.IsDevelopment {
			api.Put("/dev-upload/*", deps.handleDevUpload)
			api.Get("/dev-download/*", deps.handleDevDownload)
		}
	})

	return r
}

func (d Deps) claims(req *http.Request) domain.AuthClaims {
	c, _ := auth.ClaimsFromContext(req.Context())
	return c
}

func (d Deps) handleListDocuments(w http.ResponseWriter, req *http.Request) {
	items, err := d.Docs.ListDocuments(req.Context(), d.claims(req).UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}
	if items == nil {
		items = []domain.DocumentSummary{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (d Deps) handleCreateDocument(w http.ResponseWriter, req *http.Request) {
	title, fileData, err := parseMultipartTitleAndFile(req)
	if err != nil || title == "" {
		writeError(w, http.StatusBadRequest, "Title is required", "VALIDATION_ERROR")
		return
	}

	documentID, versionID, err := d.Docs.CreateDocument(req.Context(), title, d.claims(req).UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}

	s3Key := "documents/" + documentID + "/versions/" + versionID + ".pdf"
	uploadURL, err := d.S3.GetUploadURL(req.Context(), s3Key)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}

	if len(fileData) > 0 {
		_ = d.S3.UploadDevFile(req.Context(), s3Key, fileData)
	}

	writeJSON(w, http.StatusCreated, map[string]string{
		"documentId": documentID,
		"versionId":  versionID,
		"uploadUrl":  uploadURL,
	})
}

func (d Deps) handleGetDocument(w http.ResponseWriter, req *http.Request) {
	documentID := chi.URLParam(req, "id")
	doc, err := d.Docs.GetDocument(req.Context(), documentID, d.claims(req).UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}
	if doc == nil {
		writeError(w, http.StatusNotFound, "Document not found", "NOT_FOUND")
		return
	}

	versions, err := d.Docs.ListVersions(req.Context(), documentID, d.claims(req).UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}

	for _, v := range versions {
		if v.VersionID == doc.ActiveVersionID {
			url, err := d.S3.GetDownloadURL(req.Context(), v.S3Key)
			if err == nil {
				doc.DownloadURL = url
			}
			break
		}
	}

	writeJSON(w, http.StatusOK, doc)
}

func (d Deps) handleCreateVersion(w http.ResponseWriter, req *http.Request) {
	documentID := chi.URLParam(req, "id")
	_, fileData, _ := parseMultipartTitleAndFile(req)

	versionID, s3Key, err := d.Docs.CreateVersion(req.Context(), documentID, d.claims(req).UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}
	if versionID == "" {
		writeError(w, http.StatusForbidden, "Not authorized to upload version", "FORBIDDEN")
		return
	}

	uploadURL, err := d.S3.GetUploadURL(req.Context(), s3Key)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}

	if len(fileData) > 0 {
		_ = d.S3.UploadDevFile(req.Context(), s3Key, fileData)
	}

	writeJSON(w, http.StatusCreated, map[string]string{
		"versionId": versionID,
		"uploadUrl": uploadURL,
	})
}

func (d Deps) handleListVersions(w http.ResponseWriter, req *http.Request) {
	documentID := chi.URLParam(req, "id")
	items, err := d.Docs.ListVersions(req.Context(), documentID, d.claims(req).UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}
	if items == nil {
		items = []domain.DocumentVersion{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (d Deps) handleShareDocument(w http.ResponseWriter, req *http.Request) {
	documentID := chi.URLParam(req, "id")
	var body struct {
		UserID string          `json:"userId"`
		Role   domain.UserRole `json:"role"`
	}
	if err := decodeJSON(req, &body); err != nil || body.UserID == "" || body.Role == "" {
		writeError(w, http.StatusBadRequest, "userId and role required", "VALIDATION_ERROR")
		return
	}

	ok, err := d.Docs.ShareDocument(req.Context(), documentID, d.claims(req).UserID, body.UserID, body.Role)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}
	if !ok {
		writeError(w, http.StatusForbidden, "Not authorized to share", "FORBIDDEN")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"documentId": documentID,
		"userId":     body.UserID,
		"role":       body.Role,
	})
}

func (d Deps) handleRevokeShare(w http.ResponseWriter, req *http.Request) {
	documentID := chi.URLParam(req, "id")
	targetUserID := chi.URLParam(req, "targetUserId")
	ok, err := d.Docs.RevokeShare(req.Context(), documentID, d.claims(req).UserID, targetUserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}
	if !ok {
		writeError(w, http.StatusForbidden, "Not authorized to revoke share", "FORBIDDEN")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (d Deps) handleGetAudit(w http.ResponseWriter, req *http.Request) {
	documentID := chi.URLParam(req, "id")
	limit, _ := strconv.Atoi(req.URL.Query().Get("limit"))
	if limit <= 0 {
		limit = 50
	}
	items, err := d.Docs.GetAuditLog(req.Context(), documentID, d.claims(req).UserID, limit)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}
	if items == nil {
		items = []domain.AuditLogEntry{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (d Deps) handleRestoreSnapshot(w http.ResponseWriter, req *http.Request) {
	documentID := chi.URLParam(req, "id")
	var body struct {
		SnapshotKey string `json:"snapshotKey"`
	}
	if err := decodeJSON(req, &body); err != nil || body.SnapshotKey == "" {
		writeError(w, http.StatusBadRequest, "snapshotKey required", "VALIDATION_ERROR")
		return
	}

	doc, err := d.Docs.GetDocument(req.Context(), documentID, d.claims(req).UserID)
	if err != nil || doc == nil || doc.Role != domain.RoleDispatcher {
		writeError(w, http.StatusForbidden, "Not authorized", "FORBIDDEN")
		return
	}

	if err := d.Snapshots.RestoreSnapshot(req.Context(), documentID, body.SnapshotKey); err != nil {
		writeError(w, http.StatusNotFound, "Snapshot not found", "NOT_FOUND")
		return
	}

	_ = d.Docs.AppendAuditLog(req.Context(), documentID, d.claims(req).UserID, domain.AuditSnapshotRestored, map[string]string{
		"snapshotKey": body.SnapshotKey,
	})
	writeJSON(w, http.StatusOK, map[string]bool{"success": true})
}

func (d Deps) handleWSToken(w http.ResponseWriter, req *http.Request) {
	documentID := req.URL.Query().Get("documentId")
	if documentID == "" {
		writeError(w, http.StatusBadRequest, "documentId query param required", "VALIDATION_ERROR")
		return
	}

	doc, err := d.Docs.GetDocument(req.Context(), documentID, d.claims(req).UserID)
	if err != nil || doc == nil {
		writeError(w, http.StatusForbidden, "No access to document", "FORBIDDEN")
		return
	}

	token := strings.TrimPrefix(req.Header.Get("Authorization"), "Bearer ")
	_ = d.Docs.AppendAuditLog(req.Context(), documentID, d.claims(req).UserID, domain.AuditSessionJoined, map[string]string{})

	writeJSON(w, http.StatusOK, map[string]string{
		"token":     token,
		"expiresAt": auth.TokenExpiresAt(d.Cfg),
		"wsUrl":     d.Cfg.WSURL,
	})
}

func (d Deps) handleRegisterDriver(w http.ResponseWriter, req *http.Request) {
	if d.claims(req).Role != domain.RoleDispatcher {
		writeError(w, http.StatusForbidden, "Only dispatchers can register drivers", "FORBIDDEN")
		return
	}

	var body struct {
		PhoneNumber string `json:"phoneNumber"`
		Name        string `json:"name"`
		Initials    string `json:"initials"`
	}
	if err := decodeJSON(req, &body); err != nil || body.PhoneNumber == "" || body.Name == "" {
		writeError(w, http.StatusBadRequest, "phoneNumber and name are required", "VALIDATION_ERROR")
		return
	}

	phoneNumber, err := phone.NormalizePhoneNumber(body.PhoneNumber)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "REGISTRATION_FAILED")
		return
	}

	existing, _ := d.Drivers.GetDriverByPhone(req.Context(), phoneNumber)
	if existing != nil {
		writeError(w, http.StatusConflict, "Driver already registered", "CONFLICT")
		return
	}

	cognitoUserID, err := d.Cognito.EnsureDriverCognitoUser(req.Context(), phoneNumber, body.Name)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "REGISTRATION_FAILED")
		return
	}

	driver, err := d.Drivers.RegisterDriver(req.Context(), phoneNumber, body.Name, body.Initials, d.claims(req).UserID, &cognitoUserID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "REGISTRATION_FAILED")
		return
	}
	_ = d.Drivers.UpdateDriverUserID(req.Context(), phoneNumber, cognitoUserID)

	writeJSON(w, http.StatusCreated, map[string]string{
		"phoneNumber": driver.PhoneNumber,
		"userId":      driver.UserID,
		"name":        driver.Name,
		"initials":    driver.Initials,
	})
}

func (d Deps) handleListDrivers(w http.ResponseWriter, req *http.Request) {
	if d.claims(req).Role != domain.RoleDispatcher {
		writeError(w, http.StatusForbidden, "Only dispatchers can list drivers", "FORBIDDEN")
		return
	}
	items, err := d.Drivers.ListDrivers(req.Context())
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}
	if items == nil {
		items = []domain.DriverRecord{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": items})
}

func (d Deps) handleInviteDriver(w http.ResponseWriter, req *http.Request) {
	if d.claims(req).Role != domain.RoleDispatcher {
		writeError(w, http.StatusForbidden, "Only dispatchers can invite drivers", "FORBIDDEN")
		return
	}

	documentID := chi.URLParam(req, "id")
	var body struct {
		PhoneNumber string `json:"phoneNumber"`
	}
	if err := decodeJSON(req, &body); err != nil || body.PhoneNumber == "" {
		writeError(w, http.StatusBadRequest, "phoneNumber is required", "VALIDATION_ERROR")
		return
	}

	phoneNumber, err := phone.NormalizePhoneNumber(body.PhoneNumber)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "INVITE_FAILED")
		return
	}

	driver, err := d.Drivers.GetDriverByPhone(req.Context(), phoneNumber)
	if err != nil || driver == nil {
		writeError(w, http.StatusNotFound, "Driver phone number is not registered", "DRIVER_NOT_FOUND")
		return
	}

	doc, err := d.Docs.GetDocument(req.Context(), documentID, d.claims(req).UserID)
	if err != nil || doc == nil {
		writeError(w, http.StatusNotFound, "Document not found", "NOT_FOUND")
		return
	}

	_, _ = d.Docs.ShareDocument(req.Context(), documentID, d.claims(req).UserID, driver.UserID, domain.RoleTerminal)

	cognitoUserID, err := d.Cognito.EnsureDriverCognitoUser(req.Context(), phoneNumber, driver.Name)
	if err == nil && cognitoUserID != driver.UserID {
		_ = d.Drivers.UpdateDriverUserID(req.Context(), phoneNumber, cognitoUserID)
		_, _ = d.Docs.ShareDocument(req.Context(), documentID, d.claims(req).UserID, cognitoUserID, domain.RoleTerminal)
	}

	invite, err := d.Invites.CreateDriverInvite(req.Context(), documentID, phoneNumber, d.claims(req).UserID)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "INVITE_FAILED")
		return
	}

	signURL := d.Invites.BuildSignURL(documentID, invite.InviteID)
	smsMessage := "You have a document to sign: " + doc.Title + ". Open this link on your phone: " + signURL
	_ = d.SNS.SendDriverInviteSMS(req.Context(), phoneNumber, smsMessage)

	_ = d.Docs.AppendAuditLog(req.Context(), documentID, d.claims(req).UserID, domain.AuditDriverInvited, map[string]string{
		"phoneNumber":   phoneNumber,
		"driverUserId":  driver.UserID,
		"inviteId":      invite.InviteID,
	})

	writeJSON(w, http.StatusCreated, map[string]string{
		"documentId": documentID,
		"phoneNumber": phoneNumber,
		"signUrl":     signURL,
		"inviteId":    invite.InviteID,
		"expiresAt":   invite.ExpiresAt,
	})
}

func (d Deps) handlePhoneStart(w http.ResponseWriter, req *http.Request) {
	var body struct {
		PhoneNumber string `json:"phoneNumber"`
		DocumentID  string `json:"documentId"`
		InviteToken string `json:"inviteToken"`
	}
	if err := decodeJSON(req, &body); err != nil || body.PhoneNumber == "" {
		writeError(w, http.StatusBadRequest, "phoneNumber is required", "VALIDATION_ERROR")
		return
	}

	phoneNumber, err := phone.NormalizePhoneNumber(body.PhoneNumber)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "AUTH_START_FAILED")
		return
	}

	driver, err := d.Drivers.GetDriverByPhone(req.Context(), phoneNumber)
	if err != nil || driver == nil {
		writeError(w, http.StatusNotFound, "Phone number is not registered. Contact your dispatcher.", "DRIVER_NOT_FOUND")
		return
	}

	if body.InviteToken != "" {
		invite, err := d.Invites.GetDriverInvite(req.Context(), body.InviteToken)
		if err != nil || invite == nil || invite.PhoneNumber != phoneNumber {
			writeError(w, http.StatusForbidden, "Invalid invite link", "INVALID_INVITE")
			return
		}
		if body.DocumentID != "" && invite.DocumentID != body.DocumentID {
			writeError(w, http.StatusForbidden, "Invalid invite link", "INVALID_INVITE")
			return
		}
	}

	result, err := d.Cognito.StartPhoneAuth(req.Context(), phoneNumber)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "AUTH_START_FAILED")
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{
		"session":     result.Session,
		"phoneNumber": result.PhoneNumber,
		"message":     "A 6-digit code was sent to your phone.",
	})
}

func (d Deps) handlePhoneVerify(w http.ResponseWriter, req *http.Request) {
	var body struct {
		PhoneNumber string `json:"phoneNumber"`
		Code        string `json:"code"`
		Session     string `json:"session"`
	}
	if err := decodeJSON(req, &body); err != nil || body.PhoneNumber == "" || body.Code == "" || body.Session == "" {
		writeError(w, http.StatusBadRequest, "phoneNumber, code, and session are required", "VALIDATION_ERROR")
		return
	}

	phoneNumber, err := phone.NormalizePhoneNumber(body.PhoneNumber)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "Verification failed", "AUTH_VERIFY_FAILED")
		return
	}

	driver, err := d.Drivers.GetDriverByPhone(req.Context(), phoneNumber)
	if err != nil || driver == nil {
		writeError(w, http.StatusNotFound, "Driver not found", "DRIVER_NOT_FOUND")
		return
	}

	authResult, err := d.Cognito.VerifyPhoneAuth(req.Context(), phoneNumber, body.Code, body.Session)
	if err != nil {
		writeError(w, http.StatusUnauthorized, err.Error(), "AUTH_VERIFY_FAILED")
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"token":        authResult.Token,
		"refreshToken": authResult.RefreshToken,
		"expiresIn":    authResult.ExpiresIn,
		"userId":       driver.UserID,
		"phoneNumber":  phoneNumber,
		"role":         authResult.Role,
	})
}

func (d Deps) handleValidateInvite(w http.ResponseWriter, req *http.Request) {
	inviteID := chi.URLParam(req, "token")
	if inviteID == "" {
		writeError(w, http.StatusBadRequest, "token required", "VALIDATION_ERROR")
		return
	}

	invite, err := d.Invites.GetDriverInvite(req.Context(), inviteID)
	if err != nil || invite == nil {
		writeError(w, http.StatusNotFound, "Invite expired or not found", "NOT_FOUND")
		return
	}

	doc, _ := d.Docs.GetDocument(req.Context(), invite.DocumentID, invite.InvitedBy)
	title := "Document"
	if doc != nil {
		title = doc.Title
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"documentId":    invite.DocumentID,
		"phoneNumber":   invite.PhoneNumber,
		"documentTitle": title,
		"valid":         true,
	})
}

func (d Deps) handleDevUpload(w http.ResponseWriter, req *http.Request) {
	s3Key := strings.TrimPrefix(chi.URLParam(req, "*"), "/")
	s3Key, _ = urlPathUnescape(s3Key)
	data, err := readUploadFile(req)
	if err == nil && len(data) > 0 {
		_ = d.S3.UploadDevFile(req.Context(), s3Key, data)
	}
	writeJSON(w, http.StatusOK, map[string]bool{"success": true})
}

func (d Deps) handleDevDownload(w http.ResponseWriter, req *http.Request) {
	s3Key := strings.TrimPrefix(chi.URLParam(req, "*"), "/")
	s3Key, _ = urlPathUnescape(s3Key)
	data, ok := d.S3.GetDevFile(s3Key)
	if !ok {
		writeError(w, http.StatusNotFound, "File not found", "NOT_FOUND")
		return
	}
	w.Header().Set("Content-Type", d.S3.ContentTypeForKey(s3Key))
	_, _ = w.Write(data)
}

func parseMultipartTitleAndFile(req *http.Request) (title string, fileData []byte, err error) {
	ct := req.Header.Get("Content-Type")
	if strings.HasPrefix(ct, "multipart/form-data") {
		if err := req.ParseMultipartForm(maxUploadBytes); err != nil {
			return "", nil, err
		}
		title = req.FormValue("title")
		file, _, err := req.FormFile("file")
		if err == nil && file != nil {
			defer file.Close()
			fileData, err = io.ReadAll(io.LimitReader(file, maxUploadBytes))
			if err != nil {
				return title, nil, err
			}
		}
		return title, fileData, nil
	}

	var body struct {
		Title string `json:"title"`
	}
	if err := decodeJSON(req, &body); err != nil {
		return "", nil, err
	}
	return body.Title, nil, nil
}

func readUploadFile(req *http.Request) ([]byte, error) {
	if err := req.ParseMultipartForm(maxUploadBytes); err != nil {
		return nil, err
	}
	file, _, err := req.FormFile("file")
	if err != nil {
		return nil, err
	}
	defer file.Close()
	return io.ReadAll(io.LimitReader(file, maxUploadBytes))
}

func urlPathUnescape(s string) (string, error) {
	return url.PathUnescape(s)
}
