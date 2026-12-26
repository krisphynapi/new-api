package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestGetUserGroupsReturnsVisibleGroupCategories(t *testing.T) {
	originalUsable := setting.UserUsableGroups2JSONString()
	originalRatios := ratio_setting.GroupRatio2JSONString()
	originalCategories := ratio_setting.GetGroupRatioSetting().GroupCategories
	t.Cleanup(func() {
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(originalUsable))
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(originalRatios))
		ratio_setting.GetGroupRatioSetting().GroupCategories = originalCategories
	})

	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"default":"Default","vip":"VIP"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"default":1,"vip":1,"hidden":1}`))
	ratio_setting.GetGroupRatioSetting().GroupCategories = `{
		"categories": [
			{"id": "openai", "name": "OpenAI", "icon": "OpenAI"},
			{"id": "mixed", "name": "混合国模"}
		],
		"assignments": {"default": "openai", "hidden": "openai", "vip": "mixed"}
	}`

	recorder := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(recorder)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/user/self/groups", nil)
	ctx.Set("role", common.RoleCommonUser)
	GetUserGroups(ctx)

	require.Equal(t, http.StatusOK, recorder.Code)
	var response struct {
		Success         bool                               `json:"success"`
		Data            map[string]map[string]any          `json:"data"`
		GroupCategories ratio_setting.GroupCategorySetting `json:"group_categories"`
	}
	require.NoError(t, common.Unmarshal(recorder.Body.Bytes(), &response))
	require.True(t, response.Success)
	require.Contains(t, response.Data, "default")
	require.Contains(t, response.Data, "vip")
	require.NotContains(t, response.Data, "hidden")
	require.Equal(t, map[string]string{
		"default": "openai",
		"vip":     "mixed",
	}, response.GroupCategories.Assignments)
	require.Len(t, response.GroupCategories.Categories, 2)
}
