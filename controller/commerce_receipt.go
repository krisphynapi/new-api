package controller

import (
	"net/http"
	"strconv"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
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
