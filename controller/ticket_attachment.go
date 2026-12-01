package controller

// 工单附件图片 —— 用户上传，工单详情/后台可见（spec ticket-enhance）：
//   上传：POST /api/ticket/upload （UserAuth，multipart 字段 image）
//   读取：GET  /api/ticket-attachment/:name （公开，带 ETag/304 与 nosniff）
//
// 与公告配图一样落在 /data/avatars 共享可写路径下（三站共享），换目录需同步
// test 容器挂载。安全设计复用公告配图：magic bytes 嗅探、5MB 上限、尺寸校验、
// PNG/JPEG 重编码剥离元数据、服务端随机文件名、读取白名单正则防穿越。

import (
	"encoding/json"
	"fmt"
	"image"
	"image/jpeg"
	"image/png"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"

	"github.com/gin-gonic/gin"
)

const (
	ticketImageMaxBytes = 5 << 20  // 单张 5MB
	ticketImageMaxSide  = 8192
	ticketImageMaxPx    = 64 << 20
	ticketImageMaxCount = 3        // 每工单最多 3 张
)

var (
	ticketImageNameRe = regexp.MustCompile(`^[a-f0-9]{32}\.(png|jpg|gif)$`)
	ticketImageUrlRe  = regexp.MustCompile(`^/api/ticket-attachment/([a-f0-9]{32}\.(?:png|jpg|gif))$`)
)

func ticketImageDir() string {
	dir := filepath.Join(avatarDir(), "ticket-attachments")
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

func ticketImagePath(name string) string {
	return filepath.Join(ticketImageDir(), name)
}

// UploadTicketImage 上传单张工单附件，返回可直接使用的相对 URL。
func UploadTicketImage(c *gin.Context) {
	userId := c.GetInt("id")
	if userId <= 0 {
		common.ApiErrorMsg(c, "请先登录")
		return
	}
	fileHeader, err := c.FormFile("image")
	if err != nil {
		common.ApiErrorMsg(c, "请选择图片文件")
		return
	}
	if fileHeader.Size > ticketImageMaxBytes {
		common.ApiErrorMsg(c, "图片不能超过 5MB")
		return
	}
	f, err := fileHeader.Open()
	if err != nil {
		common.ApiErrorMsg(c, "读取文件失败")
		return
	}
	defer f.Close()

	head := make([]byte, 12)
	if _, err := f.Read(head); err != nil {
		common.ApiErrorMsg(c, "读取文件失败")
		return
	}
	kind := sniffImageType(head)
	if kind == "" {
		common.ApiErrorMsg(c, "仅支持 PNG / JPG / GIF 图片")
		return
	}
	if _, err := f.Seek(0, 0); err != nil {
		common.ApiErrorMsg(c, "读取文件失败")
		return
	}
	cfg, _, err := image.DecodeConfig(f)
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 ||
		cfg.Width > ticketImageMaxSide || cfg.Height > ticketImageMaxSide ||
		cfg.Width*cfg.Height > ticketImageMaxPx {
		common.ApiErrorMsg(c, "图片无法解析或尺寸过大")
		return
	}
	if _, err := f.Seek(0, 0); err != nil {
		common.ApiErrorMsg(c, "读取文件失败")
		return
	}

	ext := kind
	if kind == "jpeg" {
		ext = "jpg"
	}
	name, err := randomImageName(ext)
	if err != nil {
		common.ApiErrorMsg(c, "保存失败")
		return
	}
	target := ticketImagePath(name)
	tmp := target + ".tmp"
	if kind == "gif" {
		if err := copyTo(tmp, f); err != nil {
			common.ApiErrorMsg(c, "保存失败")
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
			common.ApiErrorMsg(c, "图片无法解析")
			return
		}
		out, err := os.Create(tmp)
		if err != nil {
			common.ApiErrorMsg(c, "保存失败")
			return
		}
		if kind == "png" {
			err = png.Encode(out, img)
		} else {
			err = jpeg.Encode(out, img, &jpeg.Options{Quality: 88})
		}
		out.Close()
		if err != nil {
			_ = os.Remove(tmp)
			common.ApiErrorMsg(c, "保存失败")
			return
		}
	}
	_ = os.Chmod(tmp, 0o644)
	if err := os.Rename(tmp, target); err != nil {
		_ = os.Remove(tmp)
		common.ApiErrorMsg(c, "保存失败")
		return
	}

	url := "/api/ticket-attachment/" + name
	logger.LogInfo(c, fmt.Sprintf("ticket image uploaded: user=%d name=%s", userId, name))
	common.ApiSuccess(c, gin.H{"url": url, "name": name})
}

// GetTicketImage 公开读取工单附件，严格白名单 + nosniff + ETag。
func GetTicketImage(c *gin.Context) {
	name := c.Param("name")
	if !ticketImageNameRe.MatchString(name) {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}
	p := ticketImagePath(name)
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

// normalizeTicketImages 校验建单提交的图片 URL：最多 3 张，且必须为本系统附件地址。
func normalizeTicketImages(urls []string) ([]string, bool) {
	if len(urls) > ticketImageMaxCount {
		return nil, false
	}
	out := make([]string, 0, len(urls))
	seen := map[string]bool{}
	for _, u := range urls {
		if !ticketImageUrlRe.MatchString(u) || seen[u] {
			return nil, false
		}
		seen[u] = true
		out = append(out, u)
	}
	return out, true
}

func encodeTicketImages(urls []string) string {
	if len(urls) == 0 {
		return ""
	}
	b, _ := json.Marshal(urls)
	return string(b)
}

func decodeTicketImages(raw string) []string {
	out := []string{}
	if raw == "" {
		return out
	}
	var urls []string
	if json.Unmarshal([]byte(raw), &urls) != nil {
		return out
	}
	for _, u := range urls {
		if ticketImageUrlRe.MatchString(u) {
			out = append(out, u)
		}
	}
	return out
}
