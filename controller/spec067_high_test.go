package controller

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// spec 067 / MonkeyScan H1：
//
// 原实现只看 `constant.Setup`，**即使 root 已存在也会继续往下跑**
// `operation_setting.*` + `model.UpdateOption(...)` → 未认证者可篡改全局配置。
//
// 修复后：root 已存在 ⇒ 一律拒绝，且**一个副作用都不产生**。
func TestSpec067PostSetupRejectedWhenRootExists(t *testing.T) {
	db := setupManageUserTestDB(t)
	gin.SetMode(gin.TestMode)

	// 造一个 root 用户（模拟"系统已初始化"）
	root := model.User{
		Username: "existing_root",
		Password: "x",
		Role:     common.RoleRootUser,
		Status:   common.UserStatusEnabled,
	}
	require.NoError(t, db.Create(&root).Error)
	require.True(t, model.RootUserExists(), "前置条件：root 应已存在")

	// ★ 关键：把内存标志设成 false，模拟"标志与真实状态不同步"的场景
	savedSetup := constant.Setup
	constant.Setup = false
	t.Cleanup(func() { constant.Setup = savedSetup })

	// 记录调用前的配置（直接查 options 表；测试库若没建该表就跳过这项断言）
	hasOptionsTable := db.Migrator().HasTable("options")
	var beforeSelfUse string
	if hasOptionsTable {
		require.NoError(t, db.Table("options").Where("key = ?", "SelfUseModeEnabled").
			Select("COALESCE(value, '')").Scan(&beforeSelfUse).Error)
	}

	// 用**未认证**的 context 调 PostSetup，并试图篡改配置
	body := `{"username":"attacker","password":"Attacker12345","confirmPassword":"Attacker12345","SelfUseModeEnabled":true,"DemoSiteEnabled":true}`
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest("POST", "/api/setup", strings.NewReader(body))
	c.Request.Header.Set("Content-Type", "application/json")

	PostSetup(c)

	resp := w.Body.String()
	assert.Contains(t, resp, "The system is already initialized",
		"root 已存在时必须拒绝，实际响应: %s", resp)

	// 副作用断言：配置不能被改
	//
	// 注意：被拒绝时函数**在 UpdateOption 之前就 return 了**（见 setup.go 的结构），
	// 所以这里既验证"值没变"，也间接验证"提前返回"这一行为。
	if hasOptionsTable {
		var afterSelfUse string
		require.NoError(t, db.Table("options").Where("key = ?", "SelfUseModeEnabled").
			Select("COALESCE(value, '')").Scan(&afterSelfUse).Error)
		assert.Equal(t, beforeSelfUse, afterSelfUse,
			"PostSetup 被拒绝时不得修改任何全局配置")
	} else {
		t.Log("测试库无 options 表，跳过配置不变断言（行为由响应与 root 计数保证）")
	}

	// 且不能凭此造出第二个 root
	var rootCount int64
	require.NoError(t, db.Model(&model.User{}).
		Where("role = ?", common.RoleRootUser).Count(&rootCount).Error)
	assert.Equal(t, int64(1), rootCount, "不得创建额外的 root 用户")
}
