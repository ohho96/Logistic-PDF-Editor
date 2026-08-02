package httpapi

import (
	"net/http"

	"github.com/go-chi/chi/v5"
	"github.com/ohho96/logistic-pdf-editor/backend/internal/domain"
	s3client "github.com/ohho96/logistic-pdf-editor/backend/internal/s3client"
)

func (d Deps) driverProfileResponse(w http.ResponseWriter, req *http.Request, driver *domain.DriverRecord) {
	if driver == nil {
		writeError(w, http.StatusNotFound, "Driver not found", "NOT_FOUND")
		return
	}

	response := map[string]any{
		"phoneNumber": driver.PhoneNumber,
		"userId":      driver.UserID,
		"name":        driver.Name,
		"createdAt":   driver.CreatedAt,
		"createdBy":   driver.CreatedBy,
	}
	if driver.Initials != "" {
		response["initials"] = driver.Initials
	}
	if driver.SignatureS3Key != "" {
		response["signatureS3Key"] = driver.SignatureS3Key
		response["signatureUpdatedAt"] = driver.SignatureUpdatedAt
		response["signatureUpdatedBy"] = driver.SignatureUpdatedBy
		url, err := d.S3.GetDownloadURL(req.Context(), driver.SignatureS3Key)
		if err == nil {
			response["signatureUrl"] = url
		}
	}

	writeJSON(w, http.StatusOK, response)
}

func (d Deps) handleGetDriverMe(w http.ResponseWriter, req *http.Request) {
	if d.claims(req).Role != domain.RoleTerminal {
		writeError(w, http.StatusForbidden, "Only drivers can access their profile", "FORBIDDEN")
		return
	}

	driver, err := d.Drivers.GetDriverByUserID(req.Context(), d.claims(req).UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}
	d.driverProfileResponse(w, req, driver)
}

func (d Deps) handleGetDriver(w http.ResponseWriter, req *http.Request) {
	if d.claims(req).Role != domain.RoleDispatcher {
		writeError(w, http.StatusForbidden, "Only dispatchers can view driver profiles", "FORBIDDEN")
		return
	}

	phoneNumber := chi.URLParam(req, "phoneNumber")
	driver, err := d.Drivers.GetDriverByPhone(req.Context(), phoneNumber)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "VALIDATION_ERROR")
		return
	}
	d.driverProfileResponse(w, req, driver)
}

func (d Deps) handlePatchDriver(w http.ResponseWriter, req *http.Request) {
	if d.claims(req).Role != domain.RoleDispatcher {
		writeError(w, http.StatusForbidden, "Only dispatchers can update drivers", "FORBIDDEN")
		return
	}

	phoneNumber := chi.URLParam(req, "phoneNumber")
	var body struct {
		Name     *string `json:"name"`
		Initials *string `json:"initials"`
	}
	if err := decodeJSON(req, &body); err != nil || (body.Name == nil && body.Initials == nil) {
		writeError(w, http.StatusBadRequest, "name or initials required", "VALIDATION_ERROR")
		return
	}

	driver, err := d.Drivers.UpdateDriverProfile(req.Context(), phoneNumber, body.Name, body.Initials)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "VALIDATION_ERROR")
		return
	}
	if driver == nil {
		writeError(w, http.StatusNotFound, "Driver not found", "NOT_FOUND")
		return
	}

	d.driverProfileResponse(w, req, driver)
}

func (d Deps) handlePutDriverSignature(w http.ResponseWriter, req *http.Request) {
	if d.claims(req).Role != domain.RoleDispatcher {
		writeError(w, http.StatusForbidden, "Only dispatchers can upload driver signatures", "FORBIDDEN")
		return
	}

	phoneNumber := chi.URLParam(req, "phoneNumber")
	driver, err := d.Drivers.GetDriverByPhone(req.Context(), phoneNumber)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "VALIDATION_ERROR")
		return
	}
	if driver == nil {
		writeError(w, http.StatusNotFound, "Driver not found", "NOT_FOUND")
		return
	}

	data, err := readUploadFile(req)
	if err != nil || len(data) == 0 {
		writeError(w, http.StatusBadRequest, "PNG file is required", "VALIDATION_ERROR")
		return
	}

	s3Key := s3client.DriverSignatureKey(driver.PhoneNumber)
	if err := d.S3.UploadObject(req.Context(), s3Key, data, "image/png"); err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}

	updated, err := d.Drivers.UpdateDriverSignature(req.Context(), driver.PhoneNumber, s3Key, d.claims(req).UserID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}

	d.driverProfileResponse(w, req, updated)
}

func (d Deps) handleDeleteDriverSignature(w http.ResponseWriter, req *http.Request) {
	if d.claims(req).Role != domain.RoleDispatcher {
		writeError(w, http.StatusForbidden, "Only dispatchers can delete driver signatures", "FORBIDDEN")
		return
	}

	phoneNumber := chi.URLParam(req, "phoneNumber")
	driver, err := d.Drivers.GetDriverByPhone(req.Context(), phoneNumber)
	if err != nil {
		writeError(w, http.StatusBadRequest, err.Error(), "VALIDATION_ERROR")
		return
	}
	if driver == nil {
		writeError(w, http.StatusNotFound, "Driver not found", "NOT_FOUND")
		return
	}

	if driver.SignatureS3Key != "" {
		_ = d.S3.DeleteObject(req.Context(), driver.SignatureS3Key)
	}

	updated, err := d.Drivers.ClearDriverSignature(req.Context(), driver.PhoneNumber)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Internal server error", "INTERNAL_ERROR")
		return
	}

	d.driverProfileResponse(w, req, updated)
}

func (d Deps) handlePlaceDriverSignatureAudit(w http.ResponseWriter, req *http.Request) {
	if d.claims(req).Role != domain.RoleDispatcher {
		writeError(w, http.StatusForbidden, "Only dispatchers can place driver signatures", "FORBIDDEN")
		return
	}

	documentID := chi.URLParam(req, "id")
	var body struct {
		DriverPhoneNumber string `json:"driverPhoneNumber"`
		AnnotationID      string `json:"annotationId"`
	}
	if err := decodeJSON(req, &body); err != nil || body.DriverPhoneNumber == "" || body.AnnotationID == "" {
		writeError(w, http.StatusBadRequest, "driverPhoneNumber and annotationId are required", "VALIDATION_ERROR")
		return
	}

	doc, err := d.Docs.GetDocument(req.Context(), documentID, d.claims(req).UserID)
	if err != nil || doc == nil {
		writeError(w, http.StatusNotFound, "Document not found", "NOT_FOUND")
		return
	}

	_ = d.Docs.AppendAuditLog(req.Context(), documentID, d.claims(req).UserID, domain.AuditSignaturePlacedByDispatcher, map[string]string{
		"driverPhoneNumber": body.DriverPhoneNumber,
		"annotationId":      body.AnnotationID,
	})

	writeJSON(w, http.StatusOK, map[string]bool{"success": true})
}
