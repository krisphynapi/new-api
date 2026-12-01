package controller

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/service/authz"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// spec 064：渠道 base_url 与 key 必须**各自独立**按权限打码，
// root 永远看到明文。
func TestSpec064MaskChannelSecretsRespectsPerActionPermissions(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, authz.Init(db))

	const adminID = 9002
	baseURL := "https://upstream.example.com/v1"

	newChannel := func() *model.Channel {
		u := baseURL
		return &model.Channel{Id: 9001, Name: "t", Key: "sk-super-secret", BaseURL: &u}
	}
	ctxFor := func(id, role int) *gin.Context {
		c, _ := gin.CreateTestContext(httptest.NewRecorder())
		c.Set("id", id)
		c.Set("role", role)
		return c
	}

	// 1) 普通管理员、未授予任何渠道查看权 → 两个字段都打码
	ch := newChannel()
	maskChannelSecrets(ctxFor(adminID, common.RoleAdminUser), ch)
	assert.NotEqual(t, "sk-super-secret", ch.Key, "admin without secret_view must NOT see the key")
	assert.NotEqual(t, baseURL, *ch.BaseURL, "admin without base_url_view must NOT see the base_url")

	// 2) 只授予 secret_view → key 明文，base_url 仍打码（"单独可控"的核心证据）
	require.NoError(t, authz.SetUserPermissions(adminID, authz.PermissionsMap{
		authz.ResourceChannel: {authz.ActionSecretView: true},
	}))
	require.NoError(t, authz.ReloadPolicy())
	ch = newChannel()
	maskChannelSecrets(ctxFor(adminID, common.RoleAdminUser), ch)
	assert.Equal(t, "sk-super-secret", ch.Key, "secret_view must reveal the key")
	assert.NotEqual(t, baseURL, *ch.BaseURL, "base_url must STAY masked without base_url_view")

	// 3) 只授予 base_url_view → base_url 明文，key 仍打码（反向证明互不耦合）
	require.NoError(t, authz.SetUserPermissions(adminID, authz.PermissionsMap{
		authz.ResourceChannel: {authz.ActionBaseURLView: true},
	}))
	require.NoError(t, authz.ReloadPolicy())
	ch = newChannel()
	maskChannelSecrets(ctxFor(adminID, common.RoleAdminUser), ch)
	assert.Equal(t, baseURL, *ch.BaseURL, "base_url_view must reveal the base_url")
	assert.NotEqual(t, "sk-super-secret", ch.Key, "key must STAY masked without secret_view")

	// 4) 两个都授予 → 都明文
	require.NoError(t, authz.SetUserPermissions(adminID, authz.PermissionsMap{
		authz.ResourceChannel: {authz.ActionSecretView: true, authz.ActionBaseURLView: true},
	}))
	require.NoError(t, authz.ReloadPolicy())
	ch = newChannel()
	maskChannelSecrets(ctxFor(adminID, common.RoleAdminUser), ch)
	assert.Equal(t, "sk-super-secret", ch.Key)
	assert.Equal(t, baseURL, *ch.BaseURL)

	// 5) root（superuser）永远明文
	ch = newChannel()
	maskChannelSecrets(ctxFor(1, common.RoleRootUser), ch)
	assert.Equal(t, "sk-super-secret", ch.Key, "root must always see the key")
	assert.Equal(t, baseURL, *ch.BaseURL, "root must always see the base_url")
}

// spec 064：改余额默认只有 root 能做 —— 管理员基线里没有 user.quota_write。
func TestSpec064QuotaWriteIsRootOnlyByDefault(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, authz.Init(db))

	// 普通管理员：没有权限
	assert.False(t, authz.Can(9003, common.RoleAdminUser, authz.UserQuotaWrite),
		"admin must NOT be able to adjust balances by default (spec 064)")

	// root：superuser 短路，永远可以
	assert.True(t, authz.Can(1, common.RoleRootUser, authz.UserQuotaWrite),
		"root must always be able to adjust balances")

	// root 单独授予某个管理员后，该管理员才可以
	require.NoError(t, authz.SetUserPermissions(9003, authz.PermissionsMap{
		authz.ResourceUser: {authz.ActionQuotaWrite: true},
	}))
	require.NoError(t, authz.ReloadPolicy())
	assert.True(t, authz.Can(9003, common.RoleAdminUser, authz.UserQuotaWrite),
		"an explicitly granted admin should be able to adjust balances")

	// 撤销后立刻失效
	require.NoError(t, authz.SetUserPermissions(9003, authz.PermissionsMap{
		authz.ResourceUser: {authz.ActionQuotaWrite: false},
	}))
	require.NoError(t, authz.ReloadPolicy())
	assert.False(t, authz.Can(9003, common.RoleAdminUser, authz.UserQuotaWrite))
}

// spec 064：即便客户端把打码占位符原样回传，也不能覆盖真实配置。
func TestSpec064MaskedPlaceholderIsRecognised(t *testing.T) {
	assert.True(t, isMaskedChannelSecret(maskedChannelSecret))
	assert.True(t, isMaskedChannelSecret("  "+maskedChannelSecret+"  "))
	assert.False(t, isMaskedChannelSecret("sk-real-key"))
	assert.False(t, isMaskedChannelSecret(""))
}
