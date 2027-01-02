package controller

import (
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// ---- Shared types ----

type SubscriptionPlanDTO struct {
	Plan model.SubscriptionPlan `json:"plan"`
}

type BillingPreferenceRequest struct {
	BillingPreference string `json:"billing_preference"`
}

type SubscriptionBalancePayRequest struct {
	PlanId   int `json:"plan_id"`
	Quantity int `json:"quantity"`
}

// normalizeSubscriptionQuantity normalizes and validates the purchase quantity.
// Only concurrency day passes support buying multiple units per order.
func normalizeSubscriptionQuantity(plan *model.SubscriptionPlan, quantity int) (int, error) {
	if plan == nil {
		return 0, errors.New("invalid plan")
	}
	if !plan.IsConcurrencyDayPass() {
		if quantity > 1 {
			return 0, errors.New("该套餐不支持一次购买多份")
		}
		return 1, nil
	}
	plan.NormalizeDefaults()
	if quantity <= 0 {
		quantity = 1
	}
	if quantity > 1000 {
		return 0, errors.New("单次购买数量过大")
	}
	if plan.MaxQuantityPerOrder > 0 && quantity > plan.MaxQuantityPerOrder {
		return 0, fmt.Errorf("该日卡单次最多购买 %d 份", plan.MaxQuantityPerOrder)
	}
	return quantity, nil
}

func countUserSubscriptionsForLimit(userId int, plan *model.SubscriptionPlan) (int64, error) {
	if plan != nil && plan.IsConcurrencyDayPass() {
		return model.CountUserActiveSubscriptionsByPlan(userId, plan.Id)
	}
	return model.CountUserSubscriptionsByPlan(userId, plan.Id)
}

func validateConcurrencyPassPlan(plan *model.SubscriptionPlan) error {
	if plan == nil || !plan.IsConcurrencyDayPass() {
		return nil
	}
	plan.ConcurrencyGroup = strings.TrimSpace(plan.ConcurrencyGroup)
	if plan.ConcurrencyGroup == "" {
		return errors.New("并发日卡必须配置目标分组")
	}
	if _, ok := ratio_setting.GetGroupRatioCopy()[plan.ConcurrencyGroup]; !ok {
		return fmt.Errorf("并发日卡目标分组不存在（请先在分组定价中创建）: %s", plan.ConcurrencyGroup)
	}
	if plan.ConcurrencyPerUnit <= 0 || plan.ConcurrencyPerUnit > 1000 {
		return errors.New("每份日卡并发数必须在 1-1000 之间")
	}
	if plan.MaxQuantityPerOrder <= 0 || plan.MaxQuantityPerOrder > 1000 {
		return errors.New("单次最大购买数量必须在 1-1000 之间")
	}
	if strings.TrimSpace(plan.UpgradeGroup) != "" || strings.TrimSpace(plan.DowngradeGroup) != "" {
		return errors.New("并发日卡套餐不能设置升级/降级分组（按动态分组授权，不修改用户原分组）")
	}
	if strings.TrimSpace(plan.MeterGroup) != "" || strings.TrimSpace(plan.MeterModels) != "" {
		return errors.New("并发日卡套餐不能同时配置按量 Token 字段")
	}
	return nil
}

// ---- User APIs ----

func GetSubscriptionPlans(c *gin.Context) {
	if !operation_setting.IsPaymentComplianceConfirmed() {
		common.ApiSuccess(c, []SubscriptionPlanDTO{})
		return
	}

	var plans []model.SubscriptionPlan
	if err := model.DB.Where("enabled = ?", true).Order("sort_order desc, id desc").Find(&plans).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	result := make([]SubscriptionPlanDTO, 0, len(plans))
	for _, p := range plans {
		p.NormalizeDefaults()
		result = append(result, SubscriptionPlanDTO{
			Plan: p,
		})
	}
	common.ApiSuccess(c, result)
}

func GetSubscriptionSelf(c *gin.Context) {
	userId := c.GetInt("id")
	settingMap, _ := model.GetUserSetting(userId, false)
	pref := common.NormalizeBillingPreference(settingMap.BillingPreference)

	// Get all subscriptions (including expired)
	allSubscriptions, err := model.GetAllUserSubscriptions(userId)
	if err != nil {
		allSubscriptions = []model.SubscriptionSummary{}
	}

	// Get active subscriptions for backward compatibility
	activeSubscriptions, err := model.GetAllActiveUserSubscriptions(userId)
	if err != nil {
		activeSubscriptions = []model.SubscriptionSummary{}
	}

	common.ApiSuccess(c, gin.H{
		"billing_preference": pref,
		"subscriptions":      activeSubscriptions, // all active subscriptions
		"all_subscriptions":  allSubscriptions,    // all subscriptions including expired
	})
}

func UpdateSubscriptionPreference(c *gin.Context) {
	userId := c.GetInt("id")
	var req BillingPreferenceRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	pref := common.NormalizeBillingPreference(req.BillingPreference)

	user, err := model.GetUserById(userId, true)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	current := user.GetSetting()
	current.BillingPreference = pref
	if err := model.UpdateUserSetting(user.Id, current); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"billing_preference": pref})
}

// validatePlanPurchaseEligibility 校验并规范化套餐的购买资格规则，顺带确认引用的分组存在。
func validatePlanPurchaseEligibility(plan *model.SubscriptionPlan) error {
	normalized, err := model.NormalizePurchaseEligibility(plan.PurchaseEligibility)
	if err != nil {
		return err
	}
	rules, err := model.ParsePurchaseEligibility(normalized)
	if err != nil {
		return err
	}
	groups := ratio_setting.GetGroupRatioCopy()
	for _, rule := range rules {
		if rule.Type == model.PurchaseEligibilityGroupQuota {
			if _, ok := groups[rule.Group]; !ok {
				return fmt.Errorf("购买资格规则引用的分组不存在: %s", rule.Group)
			}
		}
	}
	plan.PurchaseEligibility = normalized
	return nil
}

// subscriptionEligibilityBlocked 返回拦截原因；数据读取失败时不阻塞购买（记日志）。
func subscriptionEligibilityBlocked(userId int, plan *model.SubscriptionPlan) (string, bool) {
	failures, err := model.CheckPurchaseEligibility(userId, plan)
	if err != nil {
		common.SysLog(fmt.Sprintf("subscription eligibility check failed: plan=%d user=%d err=%v", plan.Id, userId, err))
		return "", false
	}
	if len(failures) > 0 {
		return failures[0].Message, true
	}
	return "", false
}

func SubscriptionRequestBalancePay(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}

	userId := c.GetInt("id")
	var req SubscriptionBalancePayRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.PlanId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}

	plan, err := model.GetSubscriptionPlanById(req.PlanId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if reason, blocked := subscriptionEligibilityBlocked(userId, plan); blocked {
		common.ApiErrorMsg(c, reason)
		return
	}

	quantity, err := normalizeSubscriptionQuantity(plan, req.Quantity)
	if err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	if err := model.PurchaseSubscriptionWithBalance(userId, req.PlanId, quantity); err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, nil)
}

// GetSubscriptionPlanEligibility 返回当前用户是否满足某个套餐的购买资格，
// 以及未满足的具体原因，供前端在购买前展示并禁用到支付按钮。
func GetSubscriptionPlanEligibility(c *gin.Context) {
	userId := c.GetInt("id")
	planId, err := strconv.Atoi(c.Param("id"))
	if err != nil || planId <= 0 {
		common.ApiErrorMsg(c, "无效的ID")
		return
	}
	plan, err := model.GetSubscriptionPlanById(planId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	failures, err := model.CheckPurchaseEligibility(userId, plan)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"eligible": len(failures) == 0,
		"failures": failures,
	})
}

// ---- Admin APIs ----

func AdminListSubscriptionPlans(c *gin.Context) {
	var plans []model.SubscriptionPlan
	if err := model.DB.Order("sort_order desc, id desc").Find(&plans).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	result := make([]SubscriptionPlanDTO, 0, len(plans))
	for _, p := range plans {
		p.NormalizeDefaults()
		result = append(result, SubscriptionPlanDTO{
			Plan: p,
		})
	}
	common.ApiSuccess(c, result)
}

type AdminUpsertSubscriptionPlanRequest struct {
	Plan model.SubscriptionPlan `json:"plan"`
}

// normalizeSubscriptionPlanType 归一化套餐类型并做类型互斥清理（spec 235）。
//
// 背景：之前更新接口的 updateMap 没有 plan_type / priority_enabled 字段，
// 管理员在界面把「按量套餐」改成「优先通行证」后保存，类型根本没有落库，
// 列表里仍然是普通套餐（root cause）。这里统一处理创建与更新两条路径：
//   - 类型只允许 standard / priority_pass
//   - 通行证类型强制清空额度与升级/降级分组
//   - 普通类型清空通行证相关的优先级开关
func normalizeSubscriptionPlanType(plan *model.SubscriptionPlan) error {
	planType := strings.ToLower(strings.TrimSpace(plan.PlanType))
	switch planType {
	case "":
		planType = model.SubscriptionPlanTypeStandard
	case model.SubscriptionPlanTypeStandard, model.SubscriptionPlanTypePriorityPass, model.SubscriptionPlanTypeMeteredToken, model.SubscriptionPlanTypeConcurrencyDay:
	default:
		return errors.New("套餐类型不合法")
	}
	plan.PlanType = planType
	plan.ConcurrencyGroup = strings.TrimSpace(plan.ConcurrencyGroup)

	if plan.PlanType == model.SubscriptionPlanTypePriorityPass || plan.PlanType == model.SubscriptionPlanTypeMeteredToken || plan.PlanType == model.SubscriptionPlanTypeConcurrencyDay {
		// 通行证、按量 Token 和并发日卡套餐都不做分组升降级（日卡按动态分组授权，不修改用户原分组）。
		plan.UpgradeGroup = ""
		plan.DowngradeGroup = ""
	}
	if plan.PlanType == model.SubscriptionPlanTypeMeteredToken {
		// 按量 Token 套餐不参与旧 quota 池；清零旧 quota 字段，避免误扣。
		plan.TotalAmount = 0
		plan.QuotaResetPeriod = model.SubscriptionResetNever
		plan.QuotaResetCustomSeconds = 0
		plan.PriorityEnabled = nil
	}
	if plan.PlanType == model.SubscriptionPlanTypeConcurrencyDay {
		// 并发日卡：零 quota、永久不重置、无按量 token 字段。
		plan.TotalAmount = 0
		plan.QuotaResetPeriod = model.SubscriptionResetNever
		plan.QuotaResetCustomSeconds = 0
		plan.PriorityEnabled = nil
		plan.MeterGroup = ""
		plan.MeterModels = ""
		plan.MeterTokenTotal = 0
		if plan.ConcurrencyPerUnit <= 0 {
			plan.ConcurrencyPerUnit = 1
		}
		if plan.MaxQuantityPerOrder <= 0 {
			plan.MaxQuantityPerOrder = 1
		}
	} else {
		// 非日卡套餐清空并发日卡字段，避免切换类型后残留造成误授权。
		plan.ConcurrencyGroup = ""
		plan.ConcurrencyPerUnit = 1
		plan.MaxQuantityPerOrder = 1
	}
	return nil
}

// validateSubscriptionPlanTypeTransition prevents a concurrency day-pass plan
// from being converted into a metered/quota plan while it still has active
// passes. Day-pass subscriptions are created with amount_total=0 because their
// billing is concurrency-only; once the plan type changes they would enter the
// ordinary subscription billing path and 0 would be interpreted as unlimited
// quota. Converting an unused day-pass plan also requires an explicit positive
// quota so a stale zero cannot turn into unlimited quota by accident.
func validateSubscriptionPlanTypeTransition(existing *model.SubscriptionPlan, next *model.SubscriptionPlan) error {
	if existing == nil || next == nil {
		return nil
	}
	if existing.PlanType != model.SubscriptionPlanTypeConcurrencyDay || next.PlanType == model.SubscriptionPlanTypeConcurrencyDay {
		return nil
	}
	var activeCount int64
	if err := model.DB.Model(&model.UserSubscription{}).
		Where("plan_id = ? AND status = ? AND end_time > ?", existing.Id, "active", common.GetTimestamp()).
		Count(&activeCount).Error; err != nil {
		return err
	}
	if activeCount > 0 {
		return fmt.Errorf("该并发日卡套餐仍有 %d 个生效中的订阅，不能切换套餐类型；已有日卡额度快照为 0，切换后会被当成不限额度。请等日卡到期或取消后再切换，或新建套餐", activeCount)
	}
	switch next.PlanType {
	case model.SubscriptionPlanTypeStandard, model.SubscriptionPlanTypePriorityPass:
		if next.TotalAmount <= 0 {
			return errors.New("从并发日卡切换为额度/通行证套餐时，必须明确填写大于 0 的额度（0 表示不限额度，不能沿用日卡的 0）")
		}
	case model.SubscriptionPlanTypeMeteredToken:
		if next.MeterTokenTotal <= 0 {
			return errors.New("从并发日卡切换为按量 Token 套餐时，按量 Token 总量必须大于 0（0 表示不限额度，不能沿用日卡的 0）")
		}
		if strings.TrimSpace(next.MeterGroup) == "" || strings.TrimSpace(next.MeterModels) == "" {
			return errors.New("从并发日卡切换为按量 Token 套餐时，必须配置按量分组和可用模型")
		}
	}
	return nil
}

func AdminCreateSubscriptionPlan(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}

	var req AdminUpsertSubscriptionPlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	req.Plan.Id = 0
	if strings.TrimSpace(req.Plan.Title) == "" {
		common.ApiErrorT(c, "Subscription plan title cannot be empty")
		return
	}
	if req.Plan.PriceAmount < 0 {
		common.ApiErrorT(c, "Price cannot be negative")
		return
	}
	if req.Plan.PriceAmount > 9999 {
		common.ApiErrorT(c, "Price cannot exceed 9999")
		return
	}
	if req.Plan.Currency == "" {
		req.Plan.Currency = "USD"
	}
	req.Plan.Currency = "USD"
	if req.Plan.AllowBalancePay == nil {
		req.Plan.AllowBalancePay = common.GetPointer(true)
	}
	if req.Plan.AllowWalletOverflow == nil {
		req.Plan.AllowWalletOverflow = common.GetPointer(true)
	}
	if req.Plan.DurationUnit == "" {
		req.Plan.DurationUnit = model.SubscriptionDurationMonth
	}
	if req.Plan.DurationValue <= 0 && req.Plan.DurationUnit != model.SubscriptionDurationCustom {
		req.Plan.DurationValue = 1
	}
	if req.Plan.MaxPurchasePerUser < 0 {
		common.ApiErrorT(c, "Purchase limit cannot be negative")
		return
	}
	if req.Plan.TotalAmount < 0 {
		common.ApiErrorT(c, "Total quota cannot be negative")
		return
	}
	if req.Plan.MeterTokenTotal < 0 {
		common.ApiErrorMsg(c, "按量 Token 总量不能为负数")
		return
	}
	// 套餐类型归一化与互斥清理（spec 235）。
	if err := normalizeSubscriptionPlanType(&req.Plan); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	if err := validateConcurrencyPassPlan(&req.Plan); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	if err := validatePlanPurchaseEligibility(&req.Plan); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	req.Plan.UpgradeGroup = strings.TrimSpace(req.Plan.UpgradeGroup)
	if req.Plan.UpgradeGroup != "" {
		if _, ok := ratio_setting.GetGroupRatioCopy()[req.Plan.UpgradeGroup]; !ok {
			common.ApiErrorT(c, "Upgrade group does not exist")
			return
		}
	}
	req.Plan.DowngradeGroup = strings.TrimSpace(req.Plan.DowngradeGroup)
	if req.Plan.DowngradeGroup != "" {
		if _, ok := ratio_setting.GetGroupRatioCopy()[req.Plan.DowngradeGroup]; !ok {
			common.ApiErrorT(c, "Downgrade group does not exist")
			return
		}
	}
	req.Plan.QuotaResetPeriod = model.NormalizeResetPeriod(req.Plan.QuotaResetPeriod)
	if req.Plan.QuotaResetPeriod == model.SubscriptionResetCustom && req.Plan.QuotaResetCustomSeconds <= 0 {
		common.ApiErrorT(c, "Custom reset cycle must be greater than 0 seconds")
		return
	}
	req.Plan.NormalizeDefaults()
	err := model.DB.Create(&req.Plan).Error
	if err != nil {
		common.ApiError(c, err)
		return
	}
	model.InvalidateSubscriptionPlanCache(req.Plan.Id)
	model.InvalidateConcurrencyPassGroupCache()
	common.ApiSuccess(c, req.Plan)
}

func AdminUpdateSubscriptionPlan(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}

	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	var req AdminUpsertSubscriptionPlanRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if strings.TrimSpace(req.Plan.Title) == "" {
		common.ApiErrorT(c, "Subscription plan title cannot be empty")
		return
	}
	if req.Plan.PriceAmount < 0 {
		common.ApiErrorT(c, "Price cannot be negative")
		return
	}
	if req.Plan.PriceAmount > 9999 {
		common.ApiErrorT(c, "Price cannot exceed 9999")
		return
	}
	req.Plan.Id = id
	if req.Plan.Currency == "" {
		req.Plan.Currency = "USD"
	}
	req.Plan.Currency = "USD"
	if req.Plan.DurationUnit == "" {
		req.Plan.DurationUnit = model.SubscriptionDurationMonth
	}
	if req.Plan.DurationValue <= 0 && req.Plan.DurationUnit != model.SubscriptionDurationCustom {
		req.Plan.DurationValue = 1
	}
	if req.Plan.MaxPurchasePerUser < 0 {
		common.ApiErrorT(c, "Purchase limit cannot be negative")
		return
	}
	if req.Plan.TotalAmount < 0 {
		common.ApiErrorT(c, "Total quota cannot be negative")
		return
	}
	if req.Plan.MeterTokenTotal < 0 {
		common.ApiErrorMsg(c, "按量 Token 总量不能为负数")
		return
	}
	// 套餐类型归一化与互斥清理（spec 235）：更新路径也必须落库 plan_type，
	// 否则在界面改了类型保存后仍然是旧类型。
	var existingPlan model.SubscriptionPlan
	if err := model.DB.Where("id = ?", id).First(&existingPlan).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	// 请求体没有带 plan_type 时沿用库里的现有类型，避免老客户端把通行证套餐误降级成普通套餐。
	if strings.TrimSpace(req.Plan.PlanType) == "" {
		req.Plan.PlanType = existingPlan.PlanType
	}
	if err := normalizeSubscriptionPlanType(&req.Plan); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	if err := validateSubscriptionPlanTypeTransition(&existingPlan, &req.Plan); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	if err := validateConcurrencyPassPlan(&req.Plan); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	if err := validatePlanPurchaseEligibility(&req.Plan); err != nil {
		common.ApiErrorMsg(c, err.Error())
		return
	}
	req.Plan.UpgradeGroup = strings.TrimSpace(req.Plan.UpgradeGroup)
	if req.Plan.UpgradeGroup != "" {
		if _, ok := ratio_setting.GetGroupRatioCopy()[req.Plan.UpgradeGroup]; !ok {
			common.ApiErrorT(c, "Upgrade group does not exist")
			return
		}
	}
	req.Plan.DowngradeGroup = strings.TrimSpace(req.Plan.DowngradeGroup)
	if req.Plan.DowngradeGroup != "" {
		if _, ok := ratio_setting.GetGroupRatioCopy()[req.Plan.DowngradeGroup]; !ok {
			common.ApiErrorT(c, "Downgrade group does not exist")
			return
		}
	}
	req.Plan.QuotaResetPeriod = model.NormalizeResetPeriod(req.Plan.QuotaResetPeriod)
	if req.Plan.QuotaResetPeriod == model.SubscriptionResetCustom && req.Plan.QuotaResetCustomSeconds <= 0 {
		common.ApiErrorT(c, "Custom reset cycle must be greater than 0 seconds")
		return
	}

	err := model.DB.Transaction(func(tx *gorm.DB) error {
		// update plan (allow zero values updates with map)
		updateMap := map[string]any{
			"title":                      req.Plan.Title,
			"subtitle":                   req.Plan.Subtitle,
			"price_amount":               req.Plan.PriceAmount,
			"currency":                   req.Plan.Currency,
			"duration_unit":              req.Plan.DurationUnit,
			"duration_value":             req.Plan.DurationValue,
			"custom_seconds":             req.Plan.CustomSeconds,
			"enabled":                    req.Plan.Enabled,
			"sort_order":                 req.Plan.SortOrder,
			"stripe_price_id":            req.Plan.StripePriceId,
			"creem_product_id":           req.Plan.CreemProductId,
			"waffo_pancake_product_id":   req.Plan.WaffoPancakeProductId,
			"max_purchase_per_user":      req.Plan.MaxPurchasePerUser,
			"total_amount":               req.Plan.TotalAmount,
			"upgrade_group":              req.Plan.UpgradeGroup,
			"downgrade_group":            req.Plan.DowngradeGroup,
			"quota_reset_period":         req.Plan.QuotaResetPeriod,
			"quota_reset_custom_seconds": req.Plan.QuotaResetCustomSeconds,
			"plan_type":                  req.Plan.PlanType,
			"meter_group":                req.Plan.MeterGroup,
			"meter_models":               req.Plan.MeterModels,
			"meter_token_total":          req.Plan.MeterTokenTotal,
			"priority_enabled":           req.Plan.PriorityEnabled,
			"priority_value":             req.Plan.PriorityValue,
			"concurrency_group":          req.Plan.ConcurrencyGroup,
			"concurrency_per_unit":       req.Plan.ConcurrencyPerUnit,
			"max_quantity_per_order":     req.Plan.MaxQuantityPerOrder,
			// spec 260：按支付方式定价（余额仍用 price_amount）
			"payment_prices":       normalizePaymentPrices(req.Plan.PaymentPrices),
			"purchase_eligibility": req.Plan.PurchaseEligibility,
			"updated_at":           common.GetTimestamp(),
		}
		if req.Plan.AllowBalancePay != nil {
			updateMap["allow_balance_pay"] = *req.Plan.AllowBalancePay
		}
		if req.Plan.AllowWalletOverflow != nil {
			updateMap["allow_wallet_overflow"] = *req.Plan.AllowWalletOverflow
		}
		if err := tx.Model(&model.SubscriptionPlan{}).Where("id = ?", id).Updates(updateMap).Error; err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	model.InvalidateSubscriptionPlanCache(id)
	model.InvalidateConcurrencyPassGroupCache()
	common.ApiSuccess(c, nil)
}

type AdminUpdateSubscriptionPlanStatusRequest struct {
	Enabled *bool `json:"enabled"`
}

func AdminUpdateSubscriptionPlanStatus(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}

	id, _ := strconv.Atoi(c.Param("id"))
	if id <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	var req AdminUpdateSubscriptionPlanStatusRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.Enabled == nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if err := model.DB.Model(&model.SubscriptionPlan{}).Where("id = ?", id).Update("enabled", *req.Enabled).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	model.InvalidateSubscriptionPlanCache(id)
	common.ApiSuccess(c, nil)
}

type AdminBindSubscriptionRequest struct {
	UserId int `json:"user_id"`
	PlanId int `json:"plan_id"`
}

func AdminBindSubscription(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}

	var req AdminBindSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.UserId <= 0 || req.PlanId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if authz.SelfGrantBlocked(c, req.UserId) {
		common.ApiErrorMsg(c, authz.SelfGrantMessage())
		return
	}
	msg, err := model.AdminBindSubscription(req.UserId, req.PlanId, "")
	if err != nil {
		common.ApiError(c, err)
		return
	}
	subscriptionChangeSuccess(c, msg)
}

// subscriptionChangeSuccess replies to an admin subscription change. notice
// tells the admin how the user's group changes, when it does.
func subscriptionChangeSuccess(c *gin.Context, notice *common.Message) {
	if notice == nil {
		common.ApiSuccess(c, nil)
		return
	}
	data := notice.Fields()
	data["message"] = notice.Error()
	common.ApiSuccess(c, data)
}

// ---- Admin: user subscription management ----

func AdminListUserSubscriptions(c *gin.Context) {
	userId, _ := strconv.Atoi(c.Param("id"))
	if userId <= 0 {
		common.ApiErrorT(c, "Invalid user ID")
		return
	}
	subs, err := model.GetAllUserSubscriptions(userId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, subs)
}

type AdminCreateUserSubscriptionRequest struct {
	PlanId int `json:"plan_id"`
	// Quota 管理员自定义额度（单位与套餐额度一致，-1 或缺省表示用套餐额度）（spec 237）。
	Quota *int64 `json:"quota"`
}

type AdminResetSubscriptionRequest struct {
	PlanId           int   `json:"plan_id"`
	AdvanceResetTime *bool `json:"advance_reset_time"`
}

func resolveAdvanceResetTime(value *bool) bool {
	if value == nil {
		return true
	}
	return *value
}

func recordSubscriptionResetUserLogs(c *gin.Context, result *model.SubscriptionResetResult, adminInfo *model.AuditAdminInfo) {
	if result == nil || result.ResetCount == 0 {
		return
	}
	const action = "subscription.user_quota_reset"
	params := map[string]any{"plan_id": result.PlanId, "plan_title": result.PlanTitle}
	operation := model.AuditOperation{Action: action, Params: params}
	content := auditContentEN(action, params)
	for _, userId := range result.AffectedUserIds {
		model.RecordLogWithAdminInfo(userId, model.LogTypeManage, content, adminInfo, &operation, c)
	}
}

// AdminCreateUserSubscription creates a new user subscription from a plan (no payment).
func AdminCreateUserSubscription(c *gin.Context) {
	if !requirePaymentCompliance(c) {
		return
	}

	userId, _ := strconv.Atoi(c.Param("id"))
	if userId <= 0 {
		common.ApiErrorT(c, "Invalid user ID")
		return
	}
	if authz.SelfGrantBlocked(c, userId) {
		common.ApiErrorMsg(c, authz.SelfGrantMessage())
		return
	}
	var req AdminCreateUserSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.PlanId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	var quotaOverride int64 = -1
	if req.Quota != nil && *req.Quota >= 0 {
		quotaOverride = *req.Quota
	}
	msg, err := model.AdminBindSubscription(userId, req.PlanId, "", quotaOverride)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	subscriptionChangeSuccess(c, msg)
}

func AdminResetUserSubscriptionsByPlan(c *gin.Context) {
	userId, _ := strconv.Atoi(c.Param("id"))
	if userId <= 0 {
		common.ApiErrorT(c, "Invalid user ID")
		return
	}
	var req AdminResetSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	if req.PlanId <= 0 {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	advanceResetTime := resolveAdvanceResetTime(req.AdvanceResetTime)
	result, err := model.AdminResetUserSubscriptionsByPlan(userId, req.PlanId, advanceResetTime)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordSubscriptionResetUserLogs(c, result, auditOperatorInfo(c))
	recordManageAuditFor(c, userId, "subscription.user_plan_reset", map[string]any{
		"target_user_id":     userId,
		"plan_id":            result.PlanId,
		"plan_title":         result.PlanTitle,
		"reset_count":        result.ResetCount,
		"user_count":         result.UserCount,
		"advance_reset_time": result.AdvanceResetTime,
	})
	common.ApiSuccess(c, result)
}

func AdminResetPlanSubscriptions(c *gin.Context) {
	planId, _ := strconv.Atoi(c.Param("id"))
	if planId <= 0 {
		common.ApiErrorT(c, "Invalid ID")
		return
	}
	var req AdminResetSubscriptionRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		common.ApiErrorT(c, "Invalid parameters")
		return
	}
	advanceResetTime := resolveAdvanceResetTime(req.AdvanceResetTime)
	result, err := model.AdminResetPlanSubscriptions(planId, advanceResetTime)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	recordSubscriptionResetUserLogs(c, result, auditOperatorInfo(c))
	common.SysLog(common.LogText("admin reset subscription plan %d quota: reset_count=%d user_count=%d advance_reset_time=%t",
		result.PlanId, result.ResetCount, result.UserCount, result.AdvanceResetTime))
	recordManageAudit(c, "subscription.plan_reset", map[string]any{
		"plan_id":            result.PlanId,
		"plan_title":         result.PlanTitle,
		"reset_count":        result.ResetCount,
		"user_count":         result.UserCount,
		"advance_reset_time": result.AdvanceResetTime,
	})
	common.ApiSuccess(c, result)
}

// AdminInvalidateUserSubscription cancels a user subscription immediately.
func AdminInvalidateUserSubscription(c *gin.Context) {
	subId, _ := strconv.Atoi(c.Param("id"))
	if subId <= 0 {
		common.ApiErrorT(c, "Invalid subscription ID")
		return
	}
	msg, err := model.AdminInvalidateUserSubscription(subId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	subscriptionChangeSuccess(c, msg)
}

type AdminAdjustSubscriptionQuotaRequest struct {
	// Delta 额度增减量：正数增加、负数扣减。
	Delta int64 `json:"delta"`
}

// AdminAdjustUserSubscriptionQuota 调整订阅额度（spec 237）。
func AdminAdjustUserSubscriptionQuota(c *gin.Context) {
	subId, _ := strconv.Atoi(c.Param("id"))
	if subId <= 0 {
		common.ApiErrorMsg(c, "无效的订阅ID")
		return
	}
	var req AdminAdjustSubscriptionQuotaRequest
	if err := c.ShouldBindJSON(&req); err != nil || req.Delta == 0 {
		common.ApiErrorMsg(c, "参数错误")
		return
	}
	// spec 339：不能给自己名下的订阅调额度。
	var owner model.UserSubscription
	if err := model.DB.Select("user_id").Where("id = ?", subId).First(&owner).Error; err == nil &&
		authz.SelfGrantBlocked(c, owner.UserId) {
		common.ApiErrorMsg(c, authz.SelfGrantMessage())
		return
	}
	total, err := model.AdminAdjustUserSubscriptionQuota(subId, req.Delta)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{"amount_total": total})
}

// AdminDeleteUserSubscription hard-deletes a user subscription.
func AdminDeleteUserSubscription(c *gin.Context) {
	subId, _ := strconv.Atoi(c.Param("id"))
	if subId <= 0 {
		common.ApiErrorT(c, "Invalid subscription ID")
		return
	}
	msg, err := model.AdminDeleteUserSubscription(subId)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	subscriptionChangeSuccess(c, msg)
}

// normalizePaymentPrices 归一化「按支付方式定价」JSON（spec 260）。
//
// 只保留合法的 方式 -> 正数价格；空串/非法 JSON 归一为空串（表示未配置，
// 各方式回退基准价）。余额键会被剔除：余额支付固定用 price_amount。
func normalizePaymentPrices(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	var prices map[string]float64
	if err := common.UnmarshalJsonStr(trimmed, &prices); err != nil {
		return ""
	}
	cleaned := make(map[string]float64, len(prices))
	for key, value := range prices {
		method := strings.ToLower(strings.TrimSpace(key))
		if method == "" || method == "balance" || value < 0 {
			continue
		}
		cleaned[method] = value
	}
	if len(cleaned) == 0 {
		return ""
	}
	encoded, err := common.Marshal(cleaned)
	if err != nil {
		return ""
	}
	return string(encoded)
}

// AdminListSubscriptionOrders 后台「订单管理」：查看全站订阅订单（spec 261）。
//
// 仅 root 可见（路由层 AdminAuth + RootAuth + 权限 billing.read 三重把关）。
// 支持按状态、支付方式、套餐、时间范围筛选，以及订单号/用户名/邮箱关键字搜索。
func AdminListSubscriptionOrders(c *gin.Context) {
	page, _ := strconv.Atoi(c.DefaultQuery("page", "1"))
	pageSize, _ := strconv.Atoi(c.DefaultQuery("page_size", "20"))
	planId, _ := strconv.Atoi(c.DefaultQuery("plan_id", "0"))
	start, _ := strconv.ParseInt(c.DefaultQuery("start", "0"), 10, 64)
	end, _ := strconv.ParseInt(c.DefaultQuery("end", "0"), 10, 64)

	orders, total, err := model.ListSubscriptionOrders(model.SubscriptionOrderQuery{
		Page:     page,
		PageSize: pageSize,
		Status:   c.Query("status"),
		Provider: c.Query("provider"),
		PlanId:   planId,
		Keyword:  c.Query("keyword"),
		Start:    start,
		End:      end,
	})
	if err != nil {
		common.ApiError(c, err)
		return
	}
	common.ApiSuccess(c, gin.H{
		"items":     orders,
		"total":     total,
		"page":      page,
		"page_size": pageSize,
	})
}
