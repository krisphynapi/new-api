package controller

// 公告图片 —— 运营上传、公开读取（2026-11-14，配合「公告支持图片」）：
//   上传：POST /api/option/announcement-image （option.write，multipart 字段 image）
//   展示：GET  /api/announcement-image/:name   （公开，带 ETag/304）
//
// 为什么落在 /data/avatars/announcements/：
//   公告正文存在共享库的 console_setting.announcements / Notice 里，所有站点同库同读；
//   图片文件必须三站都能读到，否则 test 站会看不到生产上传的图。
//   生产与 direct-api 把 data/new-api-paid 整个挂到 /data，test 站单独把
//   data/new-api-paid/avatars 挂到 /data/avatars —— avatars 是当前唯一三站共享的可写路径。
//   换目录必须同步调整 test 容器的挂载，否则图会 404。
//
// 安全设计：
//   1. 不信任 Content-Type，用 magic bytes 嗅探真实格式；
//   2. 上限 5MB；DecodeConfig 先查尺寸（防解压炸弹）；
//   3. PNG / JPEG 解码后重编码 —— EXIF、图片马、多格式混合 payload 在重编码中剥离；
//      GIF 保留原文件以避免丢动画，但 magic / 尺寸 / 体积均已校验；
//   4. 文件名由服务端随机生成（32 位 hex），零用户输入进路径；
//   5. 读取只接受 ^[a-f0-9]{32}\.(png|jpg|gif)$，无穿越面；输出带 nosniff。

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/logger"

	"github.com/gin-gonic/gin"
)

const (
	announcementImageMaxBytes  = 5 << 20  // 5MB
	announcementImageMaxSide   = 8192     // 长边上限（公告常见竖版长截图）
	announcementImageMaxPixels = 64 << 20 // 总像素上限，防解压炸弹
)

var announcementImageNameRe = regexp.MustCompile(`^[a-f0-9]{32}\.(png|jpg|gif)$`)

func announcementImageDir() string {
	dir := filepath.Join(avatarDir(), "announcements")
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

func announcementImagePath(name string) string {
	return filepath.Join(announcementImageDir(), name)
}

func randomImageName(ext string) (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b) + "." + ext, nil
}

// UploadAnnouncementImage 上传公告配图，返回可直接写进 Markdown 的相对 URL。
func UploadAnnouncementImage(c *gin.Context) {
	fileHeader, err := c.FormFile("image")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "请选择图片文件（字段名 image）"})
		return
	}
	if fileHeader.Size > announcementImageMaxBytes {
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
	if cfg.Width <= 0 || cfg.Height <= 0 ||
		cfg.Width > announcementImageMaxSide || cfg.Height > announcementImageMaxSide ||
		cfg.Width*cfg.Height > announcementImageMaxPixels {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "图片尺寸过大（最长边 ≤8192px）"})
		return
	}
	if _, err := f.Seek(0, 0); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "读取文件失败"})
		return
	}

	ext := kind
	if kind == "jpeg" {
		ext = "jpg"
	}
	name, err := randomImageName(ext)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}
	target := announcementImagePath(name)
	tmp := target + ".tmp"

	if kind == "gif" {
		// GIF 保留原文件，避免只留首帧丢掉动画；头部、体积、尺寸都已校验。
		if err := copyTo(tmp, f); err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
			return
		}
	} else {
		var img image.Image
		switch kind {
		case "png":
			img, err = png.Decode(f)
		case "jpeg":
			img, err = jpeg.Decode(f)
		}
		if err != nil || img == nil {
			c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "图片无法解析，可能已损坏"})
			return
		}
		// 重编码剥离元数据 / 注入 payload。
		out, err := os.Create(tmp)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
			return
		}
		if kind == "png" {
			err = png.Encode(out, img)
		} else {
			err = jpeg.Encode(out, img, &jpeg.Options{Quality: 88})
		}
		out.Close()
		if err != nil {
			os.Remove(tmp)
			c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
			return
		}
	}

	_ = os.Chmod(tmp, 0o644)
	if err := os.Rename(tmp, target); err != nil {
		os.Remove(tmp)
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}

	url := "/api/announcement-image/" + name
	logger.LogInfo(c, fmt.Sprintf("announcement image uploaded: %s", name))
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "图片已上传",
		"data":    gin.H{"url": url, "name": name},
	})
}

func copyTo(dst string, src io.Reader) error {
	out, err := os.Create(dst)
	if err != nil {
		return err
	}
	defer out.Close()
	_, err = io.Copy(out, src)
	return err
}

// GetAnnouncementImage 公开读取公告配图。
func GetAnnouncementImage(c *gin.Context) {
	name := c.Param("name")
	if !announcementImageNameRe.MatchString(name) {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}
	p := announcementImagePath(name)
	st, err := os.Stat(p)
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

	switch strings.TrimPrefix(filepath.Ext(name), ".") {
	case "png":
		c.Header("Content-Type", "image/png")
	case "jpg":
		c.Header("Content-Type", "image/jpeg")
	default:
		c.Header("Content-Type", "image/gif")
	}
	c.Header("Last-Modified", st.ModTime().UTC().Format(http.TimeFormat))
	c.File(p)
}
