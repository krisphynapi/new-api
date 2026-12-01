package model

import (
	"fmt"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// makeUsage 往 quota_data 写一条小时对齐的用量记录。
func makeUsage(t *testing.T, userId int, group, model string, hoursAgo int64, quota, tokens, reqs int) {
	t.Helper()
	ts := time.Now().Unix() - hoursAgo*3600
	ts -= ts % 3600
	require.NoError(t, DB.Create(&QuotaData{
		UserID: userId, Username: "u", ModelName: model, UseGroup: group,
		CreatedAt: ts, Quota: quota, TokenUsed: tokens, Count: reqs,
	}).Error)
}

func TestNormalizePurchaseEligibilityExtended(t *testing.T) {
	// 新规则全类型都能规范化，且保留新字段
	raw := `{"match":"any","rules":[` +
		`{"type":"window_group_tokens","group":"vip","min":1000},` + // 应报错（未知类型）
		`{"type":"group_tokens","group":"vip","window_hours":24,"min":1000},` +
		`{"type":"total_tokens","window_hours":168,"min":5000,"max":100000},` +
		`{"type":"model_tokens","model":"cn:glm-5.3","min":100,"not":true},` +
		`{"type":"quota_balance","min":5},` +
		`{"type":"active_days","window_hours":720,"min":3},` +
		`{"type":"token_count","max":10}` +
		`]}`
	_, err := NormalizePurchaseEligibility(raw)
	assert.Error(t, err, "未知类型必须拒绝")

	good := `{"match":"any","rules":[` +
		`{"type":"group_tokens","group":"vip","window_hours":24,"min":1000},` +
		`{"type":"total_tokens","window_hours":168,"min":5000,"max":100000},` +
		`{"type":"model_tokens","model":"cn:glm-5.3","min":100,"not":true},` +
		`{"type":"quota_balance","min":5},` +
		`{"type":"active_days","window_hours":720,"min":3},` +
		`{"type":"token_count","max":10}]}`
	normalized, err := NormalizePurchaseEligibility(good)
	require.NoError(t, err)
	assert.Contains(t, normalized, `"match":"any"`)
	assert.Equal(t, PurchaseEligibilityMatchAny, ParsePurchaseEligibilityMatch(normalized))
	rules, err := ParsePurchaseEligibility(normalized)
	require.NoError(t, err)
	require.Len(t, rules, 6)
	assert.Equal(t, 24, rules[0].WindowHours)
	assert.Equal(t, float64(100000), rules[1].Max)
	assert.True(t, rules[2].Not)

	// 校验边界
	cases := []string{
		`{"rules":[{"type":"group_tokens","min":1}]}`,
		`{"rules":[{"type":"model_quota","min":1}]}`,
		`{"rules":[{"type":"total_tokens","min":5,"max":2}]}`,
		`{"rules":[{"type":"total_tokens","window_hours":999999,"min":1}]}`,
		`{"rules":[{"type":"total_tokens","window_hours":-1,"min":1}]}`,
		`{"rules":[{"type":"total_tokens","min":-1}]}`,
	}
	for _, c := range cases {
		_, err := NormalizePurchaseEligibility(c)
		assert.Error(t, err, c)
	}
}

func TestCheckPurchaseEligibilityWindowedGroupTokens(t *testing.T) {
	db := setupEligibilityTestDB(t)
	now := common.GetTimestamp()
	user := &User{Username: "window-user", CreatedAt: now - 30*86400, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(user).Error)

	// 最近 2 小时 vip 分组 3000 token；30 天前另有 9000 token（不该计入 24h 窗口）
	makeUsage(t, user.Id, "vip", "m1", 2, 0, 3000, 3)
	makeUsage(t, user.Id, "vip", "m1", 720, 0, 9000, 9)
	makeUsage(t, user.Id, "default", "m2", 1, 0, 50000, 50)

	// 24h 内 vip >= 2000：通过
	plan := &SubscriptionPlan{Title: "p", PurchaseEligibility: `{"rules":[{"type":"group_tokens","group":"vip","window_hours":24,"min":2000}]}`}
	failures, err := CheckPurchaseEligibility(user.Id, plan)
	require.NoError(t, err)
	assert.Empty(t, failures)

	// 24h 内 vip >= 5000：不通过（3000），且 current 必须是 3000 而非 12000
	plan.PurchaseEligibility = `{"rules":[{"type":"group_tokens","group":"vip","window_hours":24,"min":5000}]}`
	failures, err = CheckPurchaseEligibility(user.Id, plan)
	require.NoError(t, err)
	require.Len(t, failures, 1)
	assert.Equal(t, float64(3000), failures[0].Current)
	assert.Equal(t, "vip", failures[0].Group)

	// 不限时间：累计 12000，通过
	plan.PurchaseEligibility = `{"rules":[{"type":"group_tokens","group":"vip","min":12000}]}`
	failures, err = CheckPurchaseEligibility(user.Id, plan)
	require.NoError(t, err)
	assert.Empty(t, failures)
}

func TestCheckPurchaseEligibilityTotalAndModel(t *testing.T) {
	db := setupEligibilityTestDB(t)
	now := common.GetTimestamp()
	user := &User{Username: "total-user", CreatedAt: now - 10*86400, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(user).Error)

	makeUsage(t, user.Id, "vip", "cn:glm-5.3", 1, int(2*common.QuotaPerUnit), 1000, 10)
	makeUsage(t, user.Id, "default", "cn:deepseek-v4.1-flash", 2, int(3*common.QuotaPerUnit), 2000, 20)
	makeUsage(t, user.Id, "vip", "cn:glm-5.3", 500, int(50*common.QuotaPerUnit), 99999, 99)

	// 全站 24h token = 3000；不限时间 = 102999
	p := &SubscriptionPlan{Title: "p", PurchaseEligibility: `{"rules":[{"type":"total_tokens","window_hours":24,"min":3000,"max":4000}]}`}
	f, err := CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	assert.Empty(t, f, "全站 24h token 应落在 3000~4000")

	// 区间上限：max=2500 应失败
	p.PurchaseEligibility = `{"rules":[{"type":"total_tokens","window_hours":24,"min":1000,"max":2500}]}`
	f, err = CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	require.Len(t, f, 1)
	assert.Equal(t, float64(2500), f[0].Max)

	// 模型维度：cn:glm-5.3 累计 quota = 52（含 30 天前那笔）
	p.PurchaseEligibility = `{"rules":[{"type":"model_quota","model":"cn:glm-5.3","min":52}]}`
	f, err = CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	assert.Empty(t, f)

	// 模型维度 + 24h 窗口：只有 2
	p.PurchaseEligibility = `{"rules":[{"type":"model_quota","model":"cn:glm-5.3","window_hours":24,"min":3}]}`
	f, err = CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	require.Len(t, f, 1)
	assert.Equal(t, float64(2), f[0].Current)

	// 请求数：全站 24h = 30
	p.PurchaseEligibility = `{"rules":[{"type":"total_requests","window_hours":24,"min":30,"max":30}]}`
	f, err = CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	assert.Empty(t, f)
}

func TestCheckPurchaseEligibilityNotAndMatchAny(t *testing.T) {
	db := setupEligibilityTestDB(t)
	now := common.GetTimestamp()
	user := &User{Username: "not-user", CreatedAt: now - 10*86400, Status: common.UserStatusEnabled, Quota: int(10 * common.QuotaPerUnit)}
	require.NoError(t, db.Create(user).Error)
	makeUsage(t, user.Id, "vip", "m", 1, 0, 1000, 10)

	// not：token 用量「不超过 500」取反 => 实际 1000，通过
	p := &SubscriptionPlan{Title: "p", PurchaseEligibility: `{"rules":[{"type":"total_tokens","window_hours":24,"min":0,"max":500,"not":true}]}`}
	f, err := CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	assert.Empty(t, f)

	// 不加 not：1000 > 500，失败
	p.PurchaseEligibility = `{"rules":[{"type":"total_tokens","window_hours":24,"min":0,"max":500}]}`
	f, err = CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	require.Len(t, f, 1)
	assert.Equal(t, float64(1000), f[0].Current)

	// match=any：一条通过即放行
	p.PurchaseEligibility = `{"match":"any","rules":[` +
		`{"type":"total_tokens","window_hours":24,"min":99999},` +
		`{"type":"quota_balance","min":5}]}`
	f, err = CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	assert.Empty(t, f)

	// match=all（默认）：全部失败都返回
	p.PurchaseEligibility = `{"rules":[` +
		`{"type":"total_tokens","window_hours":24,"min":99999},` +
		`{"type":"quota_balance","min":99999}]}`
	f, err = CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	assert.Len(t, f, 2)
}

func TestCheckPurchaseEligibilityAccountRules(t *testing.T) {
	db := setupEligibilityTestDB(t)
	// token_count 规则需要 tokens 表；公共 setup 未迁移它，这里单独补上。
	require.NoError(t, db.AutoMigrate(&Token{}))
	now := common.GetTimestamp()
	user := &User{Username: "acct-user", CreatedAt: now - 10*86400, Status: common.UserStatusEnabled, Quota: int(7 * common.QuotaPerUnit)}
	require.NoError(t, db.Create(user).Error)
	for i := range 3 {
		require.NoError(t, db.Create(&Token{
			UserId: user.Id, Name: fmt.Sprintf("k%d", i), Key: fmt.Sprintf("key-%d", i),
		}).Error)
	}
	// 两天有消费
	makeUsage(t, user.Id, "vip", "m", 1, 10, 10, 1)
	makeUsage(t, user.Id, "vip", "m", 26, 10, 10, 1)

	p := &SubscriptionPlan{Title: "p"}
	// 余额
	p.PurchaseEligibility = `{"rules":[{"type":"quota_balance","min":7}]}`
	f, err := CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	assert.Empty(t, f)

	// key 数量
	p.PurchaseEligibility = `{"rules":[{"type":"token_count","min":3,"max":3}]}`
	f, err = CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	assert.Empty(t, f)

	// 活跃天数 >= 2
	p.PurchaseEligibility = `{"rules":[{"type":"active_days","window_hours":720,"min":2}]}`
	f, err = CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	assert.Empty(t, f)
}

func TestCheckPurchaseEligibilityLegacyConfigStillWorks(t *testing.T) {
	db := setupEligibilityTestDB(t)
	now := common.GetTimestamp()
	user := &User{Username: "legacy", CreatedAt: now - 10*86400, Status: common.UserStatusEnabled}
	require.NoError(t, db.Create(user).Error)
	require.NoError(t, DB.Create(&QuotaData{
		UserID: user.Id, UseGroup: "vip", Quota: int(12 * common.QuotaPerUnit),
	}).Error)
	// 没有 match 字段的旧配置，语义必须与旧版一致
	p := &SubscriptionPlan{Title: "p", PurchaseEligibility: `{"rules":[{"type":"group_quota","group":"vip","min":10},{"type":"registered_days","min":7}]}`}
	f, err := CheckPurchaseEligibility(user.Id, p)
	require.NoError(t, err)
	assert.Empty(t, f)
	assert.Equal(t, PurchaseEligibilityMatchAll, ParsePurchaseEligibilityMatch(p.PurchaseEligibility))
}
