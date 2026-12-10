package controller

import (
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// Rice 任务中心：完成任务后可领取永久 Rice 额度。
// 目前两个任务都和市场行为挂钩：
//   - market_sell：发布过商品，且该商品产生过已支付订单（2 亿 token）
//   - market_buy：自己买过任意商品（1 亿 token）
// 每个任务每个用户只能领取一次。

type riceTaskDefinition struct {
	Key          string
	RewardTokens int64
}

func riceTaskDefinitions() []riceTaskDefinition {
	return []riceTaskDefinition{
		{Key: "market_sell", RewardTokens: model.RiceTokensFromE(2)},
		{Key: "market_buy", RewardTokens: model.RiceTokensFromE(1)},
	}
}

func riceTaskDefinitionByKey(key string) (riceTaskDefinition, bool) {
	for _, def := range riceTaskDefinitions() {
		if def.Key == key {
			return def, true
		}
	}
	return riceTaskDefinition{}, false
}

// riceTaskCompleted 判断用户是否满足任务条件。
func riceTaskCompleted(userId int64, key string) (bool, error) {
	var count int64
	// 测试商品/测试订单不计入任务，避免站长用自己的测试单刷奖励；
	// 同时排除自买自卖，保证「发布并被购买」「购买商品」都是真实交易。
	switch key {
	case "market_sell":
		err := model.DB.Table("market_orders AS o").
			Joins("JOIN market_products AS p ON p.id = o.product_id").
			Where("p.seller_user_id = ? AND o.status = 1 AND o.user_id <> p.seller_user_id", userId).
			Where("LOWER(p.name) NOT LIKE ? AND p.name NOT LIKE ?", "%test%", "%测试%").
			Count(&count).Error
		return count > 0, err
	case "market_buy":
		err := model.DB.Table("market_orders AS o").
			Joins("JOIN market_products AS p ON p.id = o.product_id").
			Where("o.user_id = ? AND o.status = 1 AND p.seller_user_id <> o.user_id", userId).
			Where("LOWER(p.name) NOT LIKE ? AND p.name NOT LIKE ?", "%test%", "%测试%").
			Count(&count).Error
		return count > 0, err
	default:
		return false, errors.New("unknown rice task")
	}
}

type riceTaskItem struct {
	Key          string `json:"key"`
	RewardTokens int64  `json:"reward_tokens"`
	Completed    bool   `json:"completed"`
	Claimed      bool   `json:"claimed"`
	ClaimedAt    int64  `json:"claimed_at"`
}

// GetRiceTasks GET /api/user/rice/tasks
func GetRiceTasks(c *gin.Context) {
	userId := int64(c.GetInt("id"))
	var claims []model.RiceTaskClaim
	if err := model.DB.Where("user_id = ?", userId).Find(&claims).Error; err != nil {
		common.ApiError(c, err)
		return
	}
	claimMap := make(map[string]model.RiceTaskClaim, len(claims))
	for _, claim := range claims {
		claimMap[claim.TaskKey] = claim
	}

	items := make([]riceTaskItem, 0, len(riceTaskDefinitions()))
	for _, def := range riceTaskDefinitions() {
		completed, err := riceTaskCompleted(userId, def.Key)
		if err != nil {
			common.ApiError(c, err)
			return
		}
		item := riceTaskItem{
			Key:          def.Key,
			RewardTokens: def.RewardTokens,
			Completed:    completed,
		}
		if claim, ok := claimMap[def.Key]; ok {
			item.Claimed = true
			item.ClaimedAt = claim.CreatedAt
		}
		items = append(items, item)
	}

	common.ApiSuccess(c, gin.H{"items": items})
}

// ClaimRiceTask POST /api/user/rice/tasks/:key/claim
func ClaimRiceTask(c *gin.Context) {
	userId := int64(c.GetInt("id"))
	key := strings.TrimSpace(c.Param("key"))
	def, ok := riceTaskDefinitionByKey(key)
	if !ok {
		common.ApiErrorMsg(c, "未知的任务")
		return
	}

	completed, err := riceTaskCompleted(userId, key)
	if err != nil {
		common.ApiError(c, err)
		return
	}
	if !completed {
		common.ApiErrorMsg(c, "任务还未完成")
		return
	}

	var balance model.RiceBalance
	err = model.DB.Transaction(func(tx *gorm.DB) error {
		claim := model.RiceTaskClaim{
			UserId:       userId,
			TaskKey:      key,
			RewardTokens: def.RewardTokens,
		}
		if err := tx.Create(&claim).Error; err != nil {
			return err
		}
		res := tx.Model(&model.RiceBalance{}).
			Where("user_id = ?", userId).
			UpdateColumn("permanent_tokens", gorm.Expr("permanent_tokens + ?", def.RewardTokens))
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			balance = model.RiceBalance{
				UserId:          userId,
				PermanentTokens: def.RewardTokens,
			}
			return tx.Create(&balance).Error
		}
		return tx.Where("user_id = ?", userId).First(&balance).Error
	})
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			common.ApiErrorMsg(c, "该任务奖励已领取")
			return
		}
		common.ApiError(c, err)
		return
	}

	common.ApiSuccess(c, gin.H{
		"key":               key,
		"reward_tokens":     def.RewardTokens,
		"permanent_tokens":  balance.PermanentTokens,
		"already_claimed":   false,
	})
}
