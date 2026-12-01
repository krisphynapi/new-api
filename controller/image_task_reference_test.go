/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package controller

import (
	"bytes"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// pngHeader 1x1 PNG 的最小文件头，用于让 http.DetectContentType 识别为图片。
var pngHeader = []byte{
	0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A,
	0x00, 0x00, 0x00, 0x0D, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4,
	0x89, 0x00, 0x00, 0x00, 0x0A, 0x49, 0x44, 0x41,
	0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00,
	0x00, 0x00, 0x00, 0x49, 0x45, 0x4E, 0x44, 0xAE,
	0x42, 0x60, 0x82,
}

func postReferenceImage(t *testing.T, fileName string, content []byte, userId int) *httptest.ResponseRecorder {
	t.Helper()
	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("file", fileName)
	require.NoError(t, err)
	_, err = part.Write(content)
	require.NoError(t, err)
	require.NoError(t, writer.Close())

	recorder := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(recorder)
	c.Request = httptest.NewRequest("POST", "/api/image-tasks/reference", body)
	c.Request.Header.Set("Content-Type", writer.FormDataContentType())
	if userId > 0 {
		c.Set("id", userId)
	}
	UploadImageTaskReference(c)
	return recorder
}

// spec 258：参考图上传要真正落盘并返回可用的自托管 URL。
func TestUploadImageTaskReferenceStoresImage(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	previous := imageTaskFileDirOverride
	imageTaskFileDirOverride = dir
	t.Cleanup(func() { imageTaskFileDirOverride = previous })

	recorder := postReferenceImage(t, "ref.png", pngHeader, 1001)
	body := recorder.Body.String()
	require.Contains(t, body, `"success":true`, body)
	require.Contains(t, body, "/api/image-tasks/file/")

	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	require.Len(t, entries, 1)
	assert.Equal(t, "png", filepath.Ext(entries[0].Name())[1:])
}

func TestUploadImageTaskReferenceRejectsNonImage(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	previous := imageTaskFileDirOverride
	imageTaskFileDirOverride = dir
	t.Cleanup(func() { imageTaskFileDirOverride = previous })

	recorder := postReferenceImage(t, "note.txt", []byte("this is not an image"), 1001)
	assert.Contains(t, recorder.Body.String(), "仅支持")

	entries, err := os.ReadDir(dir)
	require.NoError(t, err)
	assert.Empty(t, entries)
}

func TestUploadImageTaskReferenceRequiresLogin(t *testing.T) {
	gin.SetMode(gin.TestMode)
	dir := t.TempDir()
	previous := imageTaskFileDirOverride
	imageTaskFileDirOverride = dir
	t.Cleanup(func() { imageTaskFileDirOverride = previous })

	recorder := postReferenceImage(t, "ref.png", pngHeader, 0)
	assert.Equal(t, 401, recorder.Code)
}
