package controller

import (
	"bytes"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"

	"github.com/gin-gonic/gin"
)

func vendorIconTestPNG(t *testing.T) []byte {
	img := image.NewRGBA(image.Rect(0, 0, 8, 8))
	for x := 0; x < 8; x++ {
		for y := 0; y < 8; y++ {
			img.Set(x, y, color.RGBA{R: 255, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatalf("encode png: %v", err)
	}
	return buf.Bytes()
}

func vendorIconMultipart(t *testing.T, field, filename string, content []byte) (*bytes.Buffer, string) {
	body := &bytes.Buffer{}
	w := multipart.NewWriter(body)
	fw, err := w.CreateFormFile(field, filename)
	if err != nil {
		t.Fatalf("create form file: %v", err)
	}
	if _, err := fw.Write(content); err != nil {
		t.Fatalf("write: %v", err)
	}
	if err := w.Close(); err != nil {
		t.Fatalf("close writer: %v", err)
	}
	return body, w.FormDataContentType()
}

func vendorIconUpload(t *testing.T, role int, filename string, content []byte) (*httptest.ResponseRecorder, map[string]any) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	body, ct := vendorIconMultipart(t, "icon", filename, content)
	req := httptest.NewRequest(http.MethodPost, "/api/vendors/icon", body)
	req.Header.Set("Content-Type", ct)
	c.Request = req
	c.Set("id", 1)
	c.Set("role", role)
	UploadVendorIcon(c)
	var payload map[string]any
	_ = json.Unmarshal(w.Body.Bytes(), &payload)
	return w, payload
}

func TestUploadVendorIconNonRootForbidden(t *testing.T) {
	w, _ := vendorIconUpload(t, common.RoleAdminUser, "a.png", vendorIconTestPNG(t))
	if w.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for admin, got %d", w.Code)
	}
}

func TestUploadVendorIconRejectsFakeImage(t *testing.T) {
	w, _ := vendorIconUpload(t, common.RoleRootUser, "evil.png", []byte("MZ\x90\x00 this is not an image"))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for fake image, got %d", w.Code)
	}
}

func TestUploadVendorIconAcceptsPNG(t *testing.T) {
	dir := vendorIconDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Skipf("cannot create vendor icon dir: %v", err)
	}
	w, payload := vendorIconUpload(t, common.RoleRootUser, "logo.png", vendorIconTestPNG(t))
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d body=%s", w.Code, w.Body.String())
	}
	data, _ := payload["data"].(map[string]any)
	icon, _ := data["icon"].(string)
	if !strings.HasPrefix(icon, vendorIconURLPrefix) {
		t.Fatalf("unexpected icon url: %q", icon)
	}
	name := strings.TrimPrefix(icon, vendorIconURLPrefix)
	if !vendorIconNamePattern.MatchString(name) {
		t.Fatalf("icon name must be 32-hex, got %q", name)
	}
	if _, err := os.Stat(filepath.Join(dir, name+".png")); err != nil {
		t.Fatalf("icon file missing: %v", err)
	}
	_ = os.Remove(filepath.Join(dir, name+".png"))
}

func TestGetVendorIconRejectsPathTraversal(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Params = gin.Params{{Key: "name", Value: "../../etc/passwd"}}
	GetVendorIcon(c)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for traversal name, got %d", w.Code)
	}
}

func TestGetVendorIconMissingIs404(t *testing.T) {
	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Params = gin.Params{{Key: "name", Value: strings.Repeat("a", 32)}}
	GetVendorIcon(c)
	if w.Code != http.StatusNotFound {
		t.Fatalf("expected 404, got %d", w.Code)
	}
}
