package controller

import (
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
	"github.com/QuantumNous/new-api/setting/ratio_setting"
	"github.com/gin-gonic/gin"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func TestMediaSelectorsListAllGroupsAndModelsWithoutTags(t *testing.T) {
	previous := model.DB
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, db.AutoMigrate(&model.Ability{}, &model.Token{}))
	model.DB = db
	kind := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	model.InitColumnNamesForTest()
	ratios := ratio_setting.GroupRatio2JSONString()
	require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(`{"all-models":1,"empty":2}`))
	t.Cleanup(func() {
		model.DB = previous
		common.SetMainDatabaseType(kind)
		model.InitColumnNamesForTest()
		require.NoError(t, ratio_setting.UpdateGroupRatioByJSONString(ratios))
	})
	for i, name := range []string{"gpt-4o", "gpt-image-1", "doubao-tts"} {
		require.NoError(t, db.Create(&model.Ability{Group: "all-models", Model: name, ChannelId: i + 1, Enabled: true}).Error)
	}
	call := func(path string, handler gin.HandlerFunc) []string {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Set("id", 7)
		c.Request = httptest.NewRequest("GET", path, nil)
		handler(c)
		require.Equal(t, 200, w.Code, w.Body.String())
		var response struct {
			Success bool     `json:"success"`
			Data    []string `json:"data"`
		}
		require.NoError(t, common.Unmarshal(w.Body.Bytes(), &response))
		require.True(t, response.Success)
		return response.Data
	}
	require.Empty(t, call("/api/image-tasks/groups?type=image", GetMediaGroups))
	require.Empty(t, call("/api/image-tasks/models?group=all-models&type=video", GetGroupMediaModels))
	require.NoError(t, db.Create(&model.Token{UserId: 7, Key: "media-selector-fixture", Group: "unrelated"}).Error)
	require.Equal(t, []string{"all-models", "empty"}, call("/api/image-tasks/groups?type=video", GetMediaGroups))
	require.Equal(t, []string{"doubao-tts", "gpt-4o", "gpt-image-1"}, call("/api/image-tasks/models?group=all-models&type=video", GetGroupMediaModels))
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set("id", 7)
	c.Request = httptest.NewRequest("POST", "/api/image-tasks/", strings.NewReader(`{"media_type":"video","group":"all-models","token_id":1,"model":"gpt-4o","prompt":"test"}`))
	c.Request.Header.Set("Content-Type", "application/json")
	// Unknown non-media models are rejected before creating a task.
	if !model.DB.Migrator().HasTable(&model.Channel{}) {
		require.NoError(t, db.AutoMigrate(&model.Channel{}, &model.Model{}, &model.Vendor{}))
	}
	CreateImageTask(c)
	require.Equal(t, 400, w.Code, w.Body.String())
	require.Contains(t, w.Body.String(), "model_media_type_mismatch")
}

// 签到码子系统移除后，普通每日签到必须照常可用；签到开关关闭时仍然拒绝。
func TestCheckinWorksWithoutActivationCode(t *testing.T) {
	config := operation_setting.GetCheckinSetting()
	configEnabled := config.Enabled
	config.Enabled = false
	t.Cleanup(func() { config.Enabled = configEnabled })
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Set("id", 7)
	c.Request = httptest.NewRequest("POST", "/api/user/checkin", nil)
	DoCheckin(c)
	require.Contains(t, w.Body.String(), "Check-in feature is not enabled")
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.Checkin{}, &model.Log{}))
	user := model.User{Username: "checkin-without-code", Quota: 0}
	require.NoError(t, db.Create(&user).Error)
	previousLog := model.LOG_DB
	model.LOG_DB = db
	t.Cleanup(func() { model.LOG_DB = previousLog })
	min, max, expire := config.MinQuota, config.MaxQuota, config.ExpireHours
	config.Enabled = true
	config.MinQuota = 100
	config.MaxQuota = 100
	config.ExpireHours = 0
	t.Cleanup(func() { config.MinQuota = min; config.MaxQuota = max; config.ExpireHours = expire })
	w = httptest.NewRecorder()
	c, _ = gin.CreateTestContext(w)
	c.Set("id", user.Id)
	c.Request = httptest.NewRequest("POST", "/api/user/checkin", nil)
	DoCheckin(c)
	require.Contains(t, w.Body.String(), `"success":true`)
	var refreshed model.User
	require.NoError(t, db.First(&refreshed, user.Id).Error)
	require.Equal(t, 100, refreshed.Quota)
}
