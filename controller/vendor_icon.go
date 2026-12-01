package controller

// 供应商自定义图标（spec 068 · 2026-10-13）：
//   上传：POST /api/vendors/icon   （AdminAuth，controller 内再要求 root，multipart 字段 icon）
//   展示：GET  /api/vendor/icon/:name（公开读，带 ETag/304）
//
// 安全设计沿用用户头像（controller/user_avatar.go）：
//   1. 不信任 Content-Type，用 magic bytes 嗅探真实格式（PNG/JPEG/GIF）；
//   2. 上限 5MB；DecodeConfig 先查尺寸，长边 ≤4096 且总像素 ≤24M（防解压炸弹）；
//   3. 解码后重编码 PNG —— EXIF / 图片马 / 多格式混合 payload 在重编码中天然剥离；
//   4. 文件名 = 32 位随机 hex（crypto/rand），零用户输入进路径，无穿越面；
//   5. 展示接口只接受合法 hex 名，输出带 nosniff。
//
// 存储（spec 193 起）：数据库表 vendor_icons（name / data / updated_at），
// 这样生产容器与测试容器连同一个库就能看到同一份图标。
// 兼容：数据库里没有时仍会回退读取旧的容器本地文件 /data/vendor-icons/<32hex>.png。
// 返回值 data.icon（"/api/vendor/icon/<32hex>"）由前端写入 vendors.icon，
// 前端渲染时「像图片路径 → <img>，否则当 lobe 图标名」向后兼容既有数据。

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"image"
	"image/gif"
	"image/jpeg"
	"image/png"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

const (
	vendorIconMaxBytes  = 5 << 20  // 5MB
	vendorIconMaxSide   = 4096     // 最长边上限
	vendorIconMaxPixels = 24 << 20 // 总像素上限（防解压炸弹）
	vendorIconURLPrefix = "/api/vendor/icon/"
)

var vendorIconNamePattern = regexp.MustCompile(`^[0-9a-f]{32}$`)

func vendorIconDir() string {
	dir := "/data/vendor-icons"
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

func randomVendorIconName() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}

// GetVendorIcon 公开读取供应商自定义图标（带 ETag/304；无图标 404，前端回退 lobe/字母图标）。
//
// 优先读数据库（多容器共享），数据库里没有再回退旧的容器本地文件。
func GetVendorIcon(c *gin.Context) {
	name := c.Param("name")
	if !vendorIconNamePattern.MatchString(name) {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}

	if data, updatedAt, ok := model.GetVendorIcon(name); ok {
		etag := fmt.Sprintf(`"db-%x-%x"`, updatedAt, len(data))
		c.Header("ETag", etag)
		c.Header("Cache-Control", "public, max-age=86400")
		c.Header("X-Content-Type-Options", "nosniff")
		if c.GetHeader("If-None-Match") == etag {
			c.Status(http.StatusNotModified)
			return
		}
		c.Header("Content-Type", "image/png")
		c.Data(http.StatusOK, "image/png", data)
		return
	}

	p := filepath.Join(vendorIconDir(), name+".png")
	st, err := os.Stat(p)
	if err != nil || st.IsDir() {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}
	etag := fmt.Sprintf(`"%x-%x"`, st.ModTime().Unix(), st.Size())
	c.Header("ETag", etag)
	c.Header("Cache-Control", "public, max-age=86400")
	c.Header("X-Content-Type-Options", "nosniff")
	if c.GetHeader("If-None-Match") == etag {
		c.Status(http.StatusNotModified)
		return
	}
	c.Header("Content-Type", "image/png")
	c.File(p)
}

// UploadVendorIcon 上传供应商自定义图标：校验 → 解码 → 重编码 PNG 落盘 → 返回可写入 vendors.icon 的路径。
func UploadVendorIcon(c *gin.Context) {
	if c.GetInt("role") < common.RoleRootUser {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "仅超级管理员可上传供应商图标"})
		return
	}

	fileHeader, err := c.FormFile("icon")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "请选择图片文件（字段名 icon）"})
		return
	}
	if fileHeader.Size > vendorIconMaxBytes {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "图片不能超过 5MB"})
		return
	}
	f, err := fileHeader.Open()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "读取文件失败"})
		return
	}
	defer f.Close()

	head := make([]byte, 12)
	if _, err := f.Read(head); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "读取文件失败"})
		return
	}
	kind := sniffImageType(head)
	if kind == "" {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "仅支持 PNG / JPG / GIF 图片"})
		return
	}
	if _, err := f.Seek(0, 0); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "读取文件失败"})
		return
	}

	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "图片无法解析，可能已损坏"})
		return
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > vendorIconMaxSide || cfg.Height > vendorIconMaxSide ||
		cfg.Width*cfg.Height > vendorIconMaxPixels {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "图片尺寸过大（最长边 ≤4096px）"})
		return
	}
	if _, err := f.Seek(0, 0); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "读取文件失败"})
		return
	}

	var img image.Image
	switch kind {
	case "png":
		img, err = png.Decode(f)
	case "jpeg":
		img, err = jpeg.Decode(f)
	case "gif":
		img, err = gif.Decode(f)
	}
	if err != nil || img == nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "图片无法解析，可能已损坏"})
		return
	}

	name, err := randomVendorIconName()
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}
	// 重编码成 PNG 字节：先落库（主存储），再尽力写一份本地文件（旧版本回滚兼容）。
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}
	pngBytes := buf.Bytes()
	now := time.Now().Unix()
	dbSaved := true
	if err := model.SaveVendorIcon(name, pngBytes, now); err != nil {
		// 数据库不可用（单元测试或异常启动）时降级为只写本地文件，不阻断上传。
		dbSaved = false
		logger.LogWarn(c, "vendor icon database save failed: "+err.Error())
	}
	finalPath := filepath.Join(vendorIconDir(), name+".png")
	tmp := finalPath + ".tmp"
	fileSaved := false
	if out, err := os.Create(tmp); err == nil {
		if _, err := out.Write(pngBytes); err == nil {
			out.Close()
			_ = os.Chmod(tmp, 0o644)
			if err := os.Rename(tmp, finalPath); err == nil {
				fileSaved = true
			} else {
				_ = os.Remove(tmp)
			}
		} else {
			out.Close()
			_ = os.Remove(tmp)
		}
	}
	if !dbSaved && !fileSaved {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}

	iconURL := vendorIconURLPrefix + name
	logger.LogInfo(c, fmt.Sprintf("admin %d uploaded vendor icon %s", c.GetInt("id"), name))
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "图标已上传",
		"data":    gin.H{"icon": iconURL},
	})
}
