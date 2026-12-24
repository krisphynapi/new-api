package controller

import (
	"net/http/httptest"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	_ "github.com/QuantumNous/new-api/plugins"
	"github.com/QuantumNous/new-api/setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// The media pickers list by channel capability, not by group media tags and not
// by model-name keywords: a chat model never appears under image/video, and a
// video model whose name carries no media word (MiniMax-H3) still does. Groups
// outside the user's usable set are never offered.
func TestMediaSelectorsListByChannelCapability(t *testing.T) {
	previousDB := model.DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Ability{}, &model.Channel{}, &model.Token{}, &model.User{}))
	model.DB = db
	kind := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	model.InitColumnNamesForTest()
	previousRatios := ratio_setting.GroupRatio2JSONString()
	previousMemCache := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = false
	previousRedis := common.RedisEnabled
	common.RedisEnabled = false
	previousUsable := setting.UserUsableGroups2JSONString()
	require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(`{"media-group":"媒体","chat-group":"聊天"}`))
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"media-group":1,"chat-group":1,"hidden-group":1}`))
	user := model.User{Username: "media-selector", Group: "media-group"}
	require.NoError(t, db.Create(&user).Error)
	t.Cleanup(func() {
		model.DB = previousDB
		common.SetMainDatabaseType(kind)
		common.MemoryCacheEnabled = previousMemCache
		common.RedisEnabled = previousRedis
		model.InitColumnNamesForTest()
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(previousRatios))
		require.NoError(t, setting.UpdateUserUsableGroupsByJSONString(previousUsable))
	})

	// A type-61 channel bound to the sora plugin serves sora-2 as video; a
	// doubao type-54 channel is claimed by the doubao plugin. gpt-4o is chat.
	require.NoError(t, db.Create(&model.Ability{Group: "media-group", Model: "sora-2", ChannelId: 1, Enabled: true}).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "media-group", Model: "gpt-4o", ChannelId: 2, Enabled: true}).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "chat-group", Model: "gpt-4o", ChannelId: 2, Enabled: true}).Error)
	require.NoError(t, db.Create(&model.Ability{Group: "hidden-group", Model: "sora-2", ChannelId: 1, Enabled: true}).Error)
	taskSetting := `{"task_plugin_key":"sora"}`
	require.NoError(t, db.Create(&model.Channel{Id: 1, Type: 61, Status: common.ChannelStatusEnabled, Group: "media-group,hidden-group", Models: "sora-2", Setting: &taskSetting}).Error)
	require.NoError(t, db.Create(&model.Channel{Id: 2, Type: 1, Status: common.ChannelStatusEnabled, Group: "media-group,chat-group", Models: "gpt-4o"}).Error)

	call := func(path string) []string {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Set("id", user.Id)
		c.Request = httptest.NewRequest("GET", path, nil)
		if path == "/api/image-tasks/groups?type=video" {
			GetMediaGroups(c)
		} else {
			GetGroupMediaModels(c)
		}
		require.Equal(t, 200, w.Code, w.Body.String())
		var response struct {
			Success bool     `json:"success"`
			Data    []string `json:"data"`
		}
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
		require.True(t, response.Success)
		return response.Data
	}

	require.Equal(t, []string{"media-group"}, call("/api/image-tasks/groups?type=video"))
	require.Equal(t, []string{"sora-2"}, call("/api/image-tasks/models?group=media-group&type=video"))
	require.Empty(t, call("/api/image-tasks/models?group=media-group&type=image"))
}
