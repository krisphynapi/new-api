package controller

// 用户自定义头像 —— 本地上传模式（spec 036，2026-10-11；由 009 实现重编进 rc.41 代码风格）：
//   上传：POST   /api/user/avatar      （登录态，multipart 字段 avatar）→ 落盘 + 写 users.avatar
//   展示：GET    /api/avatar/:user_id  （公开读，带 ETag/304）
//   删除：DELETE /api/user/avatar      （登录态，删文件 + 清空 users.avatar）
//
// 安全设计（防恶意注入，老板硬要求）：
//   1. 不信任 Content-Type，用 magic bytes 嗅探真实格式（PNG/JPEG/GIF）；
//   2. 上限 5MB；DecodeConfig 先查尺寸，长边 ≤4096 且总像素 ≤24M（防解压炸弹）；
//   3. 解码后重编码 PNG —— EXIF / 图片马 / 多格式混合 payload 在重编码中天然剥离，
//      落盘文件是服务端生成的纯像素 PNG；
//   4. 文件名 = 纯数字 user_id，零用户输入进路径，无穿越面；
//   5. 展示接口只拼数字 ID，输出带 nosniff。
//
// 存储：/data/avatars/<user_id>.png（数据盘）。

import (
	"fmt"
	"image"
	"image/gif"
	"image/jpeg"
	"image/png"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"time"

	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

const (
	avatarMaxBytes  = 5 << 20  // 5MB
	avatarMaxSide   = 4096     // 解码前最长边上限
	avatarMaxPixels = 24 << 20 // 解码后总像素上限（~24M，防解压炸弹）
)

func avatarDir() string {
	dir := "/data/avatars"
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

func avatarPath(userId int) string {
	return filepath.Join(avatarDir(), fmt.Sprintf("%d.png", userId))
}

// sniffImageType 用 magic bytes 判断真实格式，不信任请求头。
func sniffImageType(head []byte) string {
	if len(head) >= 8 && head[0] == 0x89 && head[1] == 'P' && head[2] == 'N' && head[3] == 'G' {
		return "png"
	}
	if len(head) >= 3 && head[0] == 0xFF && head[1] == 0xD8 && head[2] == 0xFF {
		return "jpeg"
	}
	if len(head) >= 6 && string(head[:3]) == "GIF" {
		return "gif"
	}
	return ""
}

// GetUserAvatar 公开读取用户头像（带 ETag/304；无头像 404，前端回退 GitHub / 字母头像）。
func GetUserAvatar(c *gin.Context) {
	userId, err := strconv.Atoi(c.Param("user_id"))
	if err != nil || userId <= 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}
	p := avatarPath(userId)
	st, err := os.Stat(p)
	if err != nil || st.IsDir() {
		c.JSON(http.StatusNotFound, gin.H{"error": "not found"})
		return
	}
	etag := fmt.Sprintf(`"%x-%x"`, st.ModTime().Unix(), st.Size())
	c.Header("ETag", etag)
	c.Header("Cache-Control", "public, max-age=300")
	c.Header("X-Content-Type-Options", "nosniff")
	if c.GetHeader("If-None-Match") == etag {
		c.Status(http.StatusNotModified)
		return
	}
	c.Header("Content-Type", "image/png")
	c.File(p)
}

// UploadUserAvatar 上传头像：校验 → 解码 → 重编码 PNG 落盘 → 写入 users.avatar。
func UploadUserAvatar(c *gin.Context) {
	userId := c.GetInt("id")
	if userId <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "未登录"})
		return
	}
	// gin 默认内存上限 32MB，足以承接 5MB 文件的 multipart
	fileHeader, err := c.FormFile("avatar")
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "请选择图片文件（字段名 avatar）"})
		return
	}
	if fileHeader.Size > avatarMaxBytes {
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
	// 回退文件指针重新完整读取
	if _, err := f.Seek(0, 0); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "读取文件失败"})
		return
	}

	// 先 DecodeConfig 查尺寸（只读图片头，不分配像素内存）
	cfg, _, err := image.DecodeConfig(f)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "图片无法解析，可能已损坏"})
		return
	}
	if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > avatarMaxSide || cfg.Height > avatarMaxSide ||
		cfg.Width*cfg.Height > avatarMaxPixels {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "图片尺寸过大（最长边 ≤4096px）"})
		return
	}
	if _, err := f.Seek(0, 0); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"success": false, "message": "读取文件失败"})
		return
	}

	// 完整解码（GIF 取第一帧）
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

	// 重编码为全新 PNG：剥离一切元数据 / 注入 payload，只保留纯像素。
	tmp := avatarPath(userId) + ".tmp"
	out, err := os.Create(tmp)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}
	if err := png.Encode(out, img); err != nil {
		out.Close()
		os.Remove(tmp)
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}
	out.Close()
	_ = os.Chmod(tmp, 0o644)
	if err := os.Rename(tmp, avatarPath(userId)); err != nil {
		os.Remove(tmp)
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}

	// 写入 users.avatar：带时间戳版本号，绕开浏览器与中间层缓存。
	avatarURL := fmt.Sprintf("/api/avatar/%d?v=%d", userId, time.Now().Unix())
	if err := model.UpdateUserAvatar(userId, avatarURL); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "保存失败"})
		return
	}

	logger.LogInfo(c, fmt.Sprintf("user %d uploaded avatar", userId))
	recordUserOperationAudit(c, userId, "user.avatar_upload", map[string]any{})
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "头像已更新",
		"data":    gin.H{"avatar": avatarURL},
	})
}

// DeleteUserAvatar 删除本地上传头像文件，并清空 users.avatar（恢复 GitHub / 字母头像）。
func DeleteUserAvatar(c *gin.Context) {
	userId := c.GetInt("id")
	if userId <= 0 {
		c.JSON(http.StatusUnauthorized, gin.H{"success": false, "message": "未登录"})
		return
	}
	if err := os.Remove(avatarPath(userId)); err != nil && !os.IsNotExist(err) {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "删除失败"})
		return
	}
	if err := model.UpdateUserAvatar(userId, ""); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": "删除失败"})
		return
	}
	recordUserOperationAudit(c, userId, "user.avatar_reset", map[string]any{})
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "已恢复默认头像"})
}
