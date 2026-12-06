package controller

import (
	"errors"
	"fmt"
	"image"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/gin-gonic/gin"
)

const (
	refundQRMaxBytes = 5 << 20
	refundQRMaxSide  = 4096
)

var refundQRNameRe = regexp.MustCompile(`^[a-f0-9]{32}\.(png|jpg)$`)

func refundQRDir() string {
	dir := filepath.Join(avatarDir(), "refund-qrcodes")
	_ = os.MkdirAll(dir, 0o700)
	return dir
}

func refundQRPath(name string) string {
	return filepath.Join(refundQRDir(), name)
}

func refundEnabledOrError(c *gin.Context) bool {
	if !operation_setting.GetRefundSetting().Enabled {
		common.ApiErrorMsg(c, "退款功能未启用")
		return false
	}
	return true
}

// GetRefundSettings 返回用户端退款配置（不含敏感/manual 开关）。
func GetRefundSettings(c *gin.Context) {
	s := operation_setting.GetRefundSetting()
	common.ApiSuccess(c, gin.H{
		"enabled":            s.Enabled,
		"ratio_basis_points": s.RatioBasisPoints,
		"deadline_days":      s.DeadlineDays,
		"notice":             s.Notice,
	})
}

// GetRefundEligibleOrders 返回当前用户可用于申请的订单（服务端判定资格）。
func GetRefundEligibleOrders(c *gin.Context) {
	if !refundEnabledOrError(c) {
		return
	}
	rows, err := model.ListEligibleRefundOrders(c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, rows)
}

// UploadRefundQRCode 上传微信收款码，返回私有对象名（不是公开 URL）。
func UploadRefundQRCode(c *gin.Context) {
	userId := c.GetInt("id")
	if userId <= 0 || !refundEnabledOrError(c) {
		return
	}
	fileHeader, err := c.FormFile("image")
	if err != nil {
		common.ApiErrorMsg(c, "请选择图片文件")
		return
	}
	if fileHeader.Size > refundQRMaxBytes {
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
	if kind != "png" && kind != "jpeg" && kind != "jpg" {
		common.ApiErrorMsg(c, "仅支持 PNG / JPG 图片")
		return
	}
	if _, err := f.Seek(0, 0); err != nil {
		common.ApiErrorMsg(c, "读取文件失败")
		return
	}
	if !validateRefundQRImage(f) {
		common.ApiErrorMsg(c, "图片无法解析或尺寸过大")
		return
	}
	name, err := randomImageName(kind)
	if err != nil {
		common.ApiErrorMsg(c, "保存失败")
		return
	}
	target := refundQRPath(name)
	tmp := target + ".tmp"
	if err := copyTo(tmp, f); err != nil {
		common.ApiErrorMsg(c, "保存失败")
		return
	}
	_ = os.Chmod(tmp, 0o600)
	if err := os.Rename(tmp, target); err != nil {
		_ = os.Remove(tmp)
		common.ApiErrorMsg(c, "保存失败")
		return
	}
	logger.LogInfo(c, fmt.Sprintf("refund qrcode uploaded: user=%d name=%s", userId, name))
	common.ApiSuccess(c, gin.H{"object_name": name})
}

func validateRefundQRImage(f multipart.File) bool {
	if _, err := f.Seek(0, 0); err != nil {
		return false
	}
	cfg, _, err := image.DecodeConfig(f)
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > refundQRMaxSide || cfg.Height > refundQRMaxSide {
		return false
	}
	_, err = f.Seek(0, 0)
	return err == nil
}

// GetRefundQRCode 私有读取：本人或具备退款审核权限者可读。
func GetRefundQRCode(c *gin.Context) {
	name := c.Param("name")
	if !refundQRNameRe.MatchString(name) {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "not found"})
		return
	}
	var req model.RefundRequest
	if err := model.DB.Where("qrcode_object_name = ?", name).First(&req).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "not found"})
		return
	}
	userId := c.GetInt("id")
	role := c.GetInt("role")
	allowed := userId > 0 && req.UserId == userId
	if !allowed && userId > 0 && (authz.Can(userId, role, authz.RefundRead) || authz.Can(userId, role, authz.RefundWrite)) {
		allowed = true
	}
	if !allowed {
		c.JSON(http.StatusForbidden, gin.H{"success": false, "message": "forbidden"})
		return
	}
	p := refundQRPath(name)
	st, err := os.Stat(p)
	if err != nil || st.IsDir() {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "not found"})
		return
	}
	c.Header("Cache-Control", "no-store")
	c.Header("X-Content-Type-Options", "nosniff")
	if strings.HasSuffix(name, ".png") {
		c.Header("Content-Type", "image/png")
	} else {
		c.Header("Content-Type", "image/jpeg")
	}
	c.File(p)
}

// ApplyRefund 提交退款申请；不触发任何自动退款或额度变更。
func ApplyRefund(c *gin.Context) {
	if !refundEnabledOrError(c) {
		return
	}
	var req struct {
		TopUpId          int    `json:"topup_id"`
		QrcodeObjectName string `json:"qrcode_object_name"`
		Note             string `json:"note"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	row, err := model.CreateRefundRequest(c.GetInt("id"), req.TopUpId, req.QrcodeObjectName, req.Note)
	if err != nil {
		switch {
		case errors.Is(err, model.ErrRefundTopUpNotFound):
			common.ApiErrorMsg(c, err.Error())
		case errors.Is(err, model.ErrRefundNotEligible):
			common.ApiErrorMsg(c, err.Error())
		case errors.Is(err, model.ErrRefundAlreadyApplied):
			common.ApiErrorMsg(c, err.Error())
		default:
			common.ApiError(c, err)
		}
		return
	}
	model.RecordLog(c.GetInt("id"), model.LogTypeSystem,
		common.NewMessage(fmt.Sprintf("提交退款申请 #%d，订单 %s，申请金额 %.2f", row.Id, row.TradeNo, float64(row.RefundAmountMinor)/100)))
	common.ApiSuccess(c, row)
}

func GetSelfRefundRequests(c *gin.Context) {
	rows, err := model.ListUserRefundRequests(c.GetInt("id"))
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, rows)
}

func CancelRefundRequest(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	if err := model.CancelRefundRequest(id, c.GetInt("id")); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"ok": true})
}

// AdminListRefundRequests 后台列表，需 billing_refund.refund_read。
func AdminListRefundRequests(c *gin.Context) {
	pageInfo := common.GetPageQuery(c)
	rows, total, err := model.ListAllRefundRequests(c.Query("status"), c.Query("keyword"), pageInfo.GetStartIdx(), pageInfo.GetPageSize())
	if err != nil {
		common.ApiError(c, err)
		return
	}
	pageInfo.SetTotal(int(total))
	pageInfo.SetItems(rows)
	common.ApiSuccess(c, pageInfo)
}

// AdminReviewRefundRequest 后台审核，只记录人工处理结果，不做任何自动打款。
func AdminReviewRefundRequest(c *gin.Context) {
	id, err := strconv.ParseInt(c.Param("id"), 10, 64)
	if err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	var req struct {
		Approve   bool   `json:"approve"`
		AdminNote string `json:"admin_note"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	if err := model.ReviewRefundRequest(id, req.Approve, req.AdminNote, c.GetInt("id")); err != nil {
		common.ApiError(c, err)
		return
	}
	model.RecordLog(c.GetInt("id"), model.LogTypeSystem,
		common.NewMessage(fmt.Sprintf("审核退款申请 #%d：approve=%v", id, req.Approve)))
	common.ApiSuccess(c, gin.H{"ok": true})
}
