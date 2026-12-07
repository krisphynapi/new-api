/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package controller

// Market 素材通道。
//
// 图片（公开可读）：沿用公告图那套 —— magic bytes 嗅探、5MB、长边 8192、
// 总像素 64MP、PNG/JPEG 解码后重编码剥 EXIF、32 位随机文件名、读取正则白名单。
// 文件（私有）：只允许 zip/pdf/7z/txt，200MB，落 /data/market-files（0700），
// HTTP 层没有直读路由，下载必须过签名。

import (
	"crypto/sha256"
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

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

const (
	marketImageMaxBytes  = 5 << 20
	marketImageMaxSide   = 8192
	marketImageMaxPixels = 64 << 20
	marketFileMaxBytes   = 200 << 20
	marketStockImportMax = 2000
)

var (
	marketImageNameRe = regexp.MustCompile(`^[a-f0-9]{32}\.(png|jpg|gif)$`)
	marketFileNameRe  = regexp.MustCompile(`^[a-f0-9]{32}\.(zip|pdf|7z|txt)$`)
)

func marketImageDir() string {
	dir := filepath.Join(avatarDir(), "market")
	_ = os.MkdirAll(dir, 0o755)
	return dir
}

func marketImagePath(name string) string {
	return filepath.Join(marketImageDir(), name)
}

func marketFileDir() string {
	dir := "/data/market-files"
	_ = os.MkdirAll(dir, 0o700)
	return dir
}

func marketFilePath(name string) string {
	return filepath.Join(marketFileDir(), name)
}

// UploadMarketImage POST /api/market/admin/image（multipart，字段名 image）
func UploadMarketImage(c *gin.Context) {
	fileHeader, err := c.FormFile("image")
	if err != nil {
		common.ApiErrorMsg(c, "请选择图片文件（字段名 image）")
		return
	}
	if fileHeader.Size > marketImageMaxBytes {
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
	if err != nil {
		common.ApiErrorMsg(c, "图片无法解析，可能已损坏")
		return
	}
	if cfg.Width <= 0 || cfg.Height <= 0 ||
		cfg.Width > marketImageMaxSide || cfg.Height > marketImageMaxSide ||
		cfg.Width*cfg.Height > marketImageMaxPixels {
		common.ApiErrorMsg(c, "图片尺寸过大（最长边 ≤8192px）")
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
	target := marketImagePath(name)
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
			common.ApiErrorMsg(c, "图片无法解析，可能已损坏")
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

	common.ApiSuccess(c, gin.H{"url": "/api/market-image/" + name, "name": name})
}

// GetMarketImage GET /api/market-image/:name（公开）
func GetMarketImage(c *gin.Context) {
	name := c.Param("name")
	if !marketImageNameRe.MatchString(name) {
		c.Status(http.StatusNotFound)
		return
	}
	p := marketImagePath(name)
	st, err := os.Stat(p)
	if err != nil || st.IsDir() {
		c.Status(http.StatusNotFound)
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
	c.File(p)
}

// UploadMarketFile POST /api/market/admin/file（multipart，字段名 file）
func UploadMarketFile(c *gin.Context) {
	fileHeader, err := c.FormFile("file")
	if err != nil {
		common.ApiErrorMsg(c, "请选择文件（字段名 file）")
		return
	}
	if fileHeader.Size <= 0 || fileHeader.Size > marketFileMaxBytes {
		common.ApiErrorMsg(c, "文件大小需在 1 字节到 200MB 之间")
		return
	}
	ext := strings.ToLower(strings.TrimPrefix(filepath.Ext(fileHeader.Filename), "."))
	switch ext {
	case "zip", "pdf", "7z", "txt":
	default:
		common.ApiErrorMsg(c, "仅支持 zip / pdf / 7z / txt")
		return
	}

	f, err := fileHeader.Open()
	if err != nil {
		common.ApiErrorMsg(c, "读取文件失败")
		return
	}
	defer f.Close()

	head := make([]byte, 8)
	n, _ := io.ReadFull(f, head)
	head = head[:n]
	switch ext {
	case "zip":
		if !(len(head) >= 4 && head[0] == 'P' && head[1] == 'K' && head[2] == 3 && head[3] == 4) {
			common.ApiErrorMsg(c, "文件内容不是合法的 zip")
			return
		}
	case "pdf":
		if !(len(head) >= 4 && string(head[:4]) == "%PDF") {
			common.ApiErrorMsg(c, "文件内容不是合法的 pdf")
			return
		}
	case "7z":
		if !(len(head) >= 6 && string(head[:6]) == "7z\xBC\xAF\x27\x1C") {
			common.ApiErrorMsg(c, "文件内容不是合法的 7z")
			return
		}
	}
	if _, err := f.Seek(0, 0); err != nil {
		common.ApiErrorMsg(c, "读取文件失败")
		return
	}

	name, err := randomImageName(ext)
	if err != nil {
		common.ApiErrorMsg(c, "保存失败")
		return
	}
	target := marketFilePath(name)
	tmp := target + ".tmp"

	h := sha256.New()
	out, err := os.Create(tmp)
	if err != nil {
		common.ApiErrorMsg(c, "保存失败")
		return
	}
	if _, err := io.Copy(io.MultiWriter(out, h), f); err != nil {
		out.Close()
		_ = os.Remove(tmp)
		common.ApiErrorMsg(c, "保存失败")
		return
	}
	out.Close()
	_ = os.Chmod(tmp, 0o600)
	if err := os.Rename(tmp, target); err != nil {
		_ = os.Remove(tmp)
		common.ApiErrorMsg(c, "保存失败")
		return
	}

	common.ApiSuccess(c, gin.H{
		"key":   name,
		"name":  fileHeader.Filename,
		"size":  fileHeader.Size,
		"sha256": hex.EncodeToString(h.Sum(nil)),
	})
}
