package middleware

import (
	"encoding/json"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/stretchr/testify/assert"
)

// 回归：管理员/root 在游乐场切分组时，不应被 UserUsableGroups 白名单挡住。
// 之前只校验白名单，导致「下拉看得到、一选中就 403 无权访问该分组」。
func toJSON(v any) string {
	payload, err := json.Marshal(v)
	if err != nil {
		panic(err)
	}
	return string(payload)
}

func TestPlaygroundGroupAllowedRespectsAdminRole(t *testing.T) {
	const notInWhitelist = "sg-admin-only-group"
	const inWhitelist = "sg-public-group"
	const userGroup = "default"

	prevGroups := setting.GetUserUsableGroupsCopy()
	t.Cleanup(func() { _ = setting.UpdateUserUsableGroupsByJSONString(toJSON(prevGroups)) })

	assert.NoError(t, setting.UpdateUserUsableGroupsByJSONString(toJSON(map[string]string{inWhitelist: ""})))
	prevRatio := ratio_setting.GetGroupRatioCopy()
	t.Cleanup(func() { _ = ratio_setting.UpdateGroupRatioByJSONString(toJSON(prevRatio)) })
	seeded := map[string]float64{}
	for name, ratio := range prevRatio {
		seeded[name] = ratio
	}
	seeded[notInWhitelist] = 1
	seeded[inWhitelist] = 1
	assert.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(toJSON(seeded)))

	// 管理员与 root：真实存在的分组都放行
	assert.True(t, playgroundGroupAllowed(0, common.RoleAdminUser, userGroup, notInWhitelist))
	assert.True(t, playgroundGroupAllowed(0, common.RoleRootUser, userGroup, notInWhitelist))

	// 普通用户：仍受白名单约束
	assert.False(t, playgroundGroupAllowed(0, common.RoleCommonUser, userGroup, notInWhitelist))
	assert.True(t, playgroundGroupAllowed(0, common.RoleCommonUser, userGroup, inWhitelist))

	// 自身分组、空分组照旧放行
	assert.True(t, playgroundGroupAllowed(0, common.RoleCommonUser, userGroup, userGroup))
	assert.True(t, playgroundGroupAllowed(0, common.RoleCommonUser, userGroup, ""))

	// 管理员也不能用 GroupRatio 里不存在的分组
	assert.False(t, playgroundGroupAllowed(0, common.RoleRootUser, userGroup, "sg-does-not-exist"))
}
