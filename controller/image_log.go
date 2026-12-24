package controller

import (
	"fmt"
	"net/http"
	"os"

	"github.com/QuantumNous/new-api/service"
	"github.com/gin-gonic/gin"
)

// GetImageLogFile serves a stored drawing-log preview. Names are content hashes
// (32 lowercase hex + .jpg), so the file is immutable and safe to cache; unknown
// or expired names simply return 404.
func GetImageLogFile(c *gin.Context) {
	path, ok := service.ImageLogPreviewPath(c.Param("name"))
	if !ok {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}
	st, err := os.Stat(path)
	if err != nil || st.IsDir() {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}
	etag := fmt.Sprintf(`"%x-%x"`, st.ModTime().Unix(), st.Size())
	c.Header("ETag", etag)
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	c.Header("X-Content-Type-Options", "nosniff")
	if c.GetHeader("If-None-Match") == etag {
		c.Status(http.StatusNotModified)
		return
	}
	c.Header("Content-Type", "image/jpeg")
	c.File(path)
}
