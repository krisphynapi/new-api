package controller

import (
	"bytes"
	"image"
	_ "image/jpeg"
	_ "image/png"
	"net/http"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

type receiptSummary struct {
	AmountFen int64 `json:"amount_fen"`
	Count     int64 `json:"count"`
	CanWrite  bool  `json:"can_write"`
}

func canWriteReceipts(c *gin.Context) bool {
	return authz.Can(c.GetInt("id"), c.GetInt("role"), authz.BillingOrderWrite)
}

func AdminListReceipts(c *gin.Context) {
	start, startErr := strconv.ParseInt(c.DefaultQuery("start", "0"), 10, 64)
	end, endErr := strconv.ParseInt(c.DefaultQuery("end", strconv.FormatInt(common.GetTimestamp(), 10)), 10, 64)
	page, pageErr := strconv.Atoi(c.DefaultQuery("p", "1"))
	if startErr != nil || endErr != nil || pageErr != nil || start < 0 || end < start || page < 1 || page > 1000000 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	const size = 20
	var rows []model.CommerceReceipt
	if err := model.DB.Omit("Image").Where("received_at BETWEEN ? AND ?", start, end).
		Order("received_at DESC, id DESC").Offset((page - 1) * size).Limit(size + 1).Find(&rows).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"items": rows[:min(len(rows), size)], "more": len(rows) > size})
}

func AdminCreateReceipt(c *gin.Context) {
	const limit = 5 << 20
	var input struct {
		Submission string `json:"submission"`
		AmountFen  int64  `json:"amount_fen"`
		Method     string `json:"method"`
		ReceivedAt int64  `json:"received_at"`
		Note       string `json:"note"`
		Image      []byte `json:"image"`
	}
	c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, 7<<20)
	if err := common.DecodeJson(c.Request.Body, &input); err != nil {
		common.ApiErrorT(c, "Invalid request")
		return
	}
	now := common.GetTimestamp()
	key, err := uuid.Parse(input.Submission)
	note := strings.TrimSpace(input.Note)
	if err != nil || key.Version() != 4 || input.AmountFen <= 0 || input.AmountFen > 9999999999 ||
		(input.Method != "wechat" && input.Method != "alipay" && input.Method != "other") ||
		input.ReceivedAt <= 0 || input.ReceivedAt > now || utf8.RuneCountInString(note) > 300 || strings.ContainsRune(note, 0) {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if len(input.Image) > 0 {
		cfg, format, err := image.DecodeConfig(bytes.NewReader(input.Image))
		if err != nil || len(input.Image) > limit || (format != "jpeg" && format != "png") ||
			cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > 16000000/cfg.Height {
			common.ApiErrorT(c, "Invalid receipt image")
			return
		}
		if _, _, err := image.Decode(bytes.NewReader(input.Image)); err != nil {
			common.ApiErrorT(c, "Invalid receipt image")
			return
		}
	}
	receipt := model.CommerceReceipt{Submission: key.String(), AmountFen: input.AmountFen, Method: input.Method,
		ReceivedAt: input.ReceivedAt, Note: note, CreatedBy: c.GetInt("id"), CreatedAt: now, HasImage: len(input.Image) > 0, Image: input.Image}
	if err := model.DB.Create(&receipt).Error; err != nil {
		var existing model.CommerceReceipt
		if model.DB.Where("submission = ? AND created_by = ?", receipt.Submission, receipt.CreatedBy).First(&existing).Error == nil {
			if existing.AmountFen == receipt.AmountFen && existing.Method == receipt.Method && existing.ReceivedAt == receipt.ReceivedAt && existing.Note == receipt.Note && existing.VoidedAt == 0 && bytes.Equal(existing.Image, receipt.Image) {
				common.ApiSuccess(c, existing.ID)
				return
			}
			common.ApiErrorT(c, "Invalid parameters")
			return
		}
		common.ApiErrorT(c, "Failed to save")
		return
	}
	common.ApiSuccess(c, receipt.ID)
}

func AdminReceiptImage(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	var receipt model.CommerceReceipt
	if id <= 0 || model.DB.Select("image").Where("id = ? AND has_image = ?", id, true).Take(&receipt).Error != nil {
		c.Status(http.StatusNotFound)
		return
	}
	c.Header("Cache-Control", "private, no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	c.Data(http.StatusOK, http.DetectContentType(receipt.Image), receipt.Image)
}

func AdminVoidReceipt(c *gin.Context) {
	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	result := model.DB.Model(&model.CommerceReceipt{}).Where("id = ? AND voided_at = 0", id).
		Updates(map[string]any{"voided_at": common.GetTimestamp(), "voided_by": c.GetInt("id")})
	if result.Error != nil || result.RowsAffected != 1 {
		common.ApiErrorT(c, "Failed to save")
		return
	}
	common.ApiSuccess(c, id)
}
