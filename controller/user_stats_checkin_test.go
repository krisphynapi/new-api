// spec 072：签到统计的 DB 路径单测。
//
// 为什么要有这条：老板要求「验证一定要生效」——签到口径是「一人一天一条」
// （唯一索引 user_id + checkin_date），所以**今日人数 == 今日次数**，
// 但**跨天累计的次数 > 人数**。这条测试把这两个口径都钉死。
package controller

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestSpec072CheckinStatsCounts(t *testing.T) {
	db := setupManageUserTestDB(t)
	require.NoError(t, db.AutoMigrate(&model.User{}, &model.Log{}, &model.Checkin{}))

	loc := userStatsLocation()
	now := time.Now().In(loc)
	today := now.Format("2006-01-02")
	yesterdayDay := now.AddDate(0, 0, -1)
	yesterday := yesterdayDay.Format("2006-01-02")
	// 上个月的一天（一定不在本月）
	lastMonth := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, loc).AddDate(0, 0, -1).Format("2006-01-02")

	rows := []model.Checkin{
		{UserId: 1, CheckinDate: today, QuotaAwarded: 100, CreatedAt: now.Unix()},
		{UserId: 2, CheckinDate: today, QuotaAwarded: 100, CreatedAt: now.Unix()},
		{UserId: 1, CheckinDate: yesterday, QuotaAwarded: 100, CreatedAt: yesterdayDay.Unix()},
		{UserId: 3, CheckinDate: lastMonth, QuotaAwarded: 100, CreatedAt: 1},
	}
	require.NoError(t, db.Create(&rows).Error)

	gin.SetMode(gin.TestMode)
	w := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(w)
	c.Request = httptest.NewRequest(http.MethodGet, "/api/user/stats?range=1m&granularity=day", nil)

	GetUserStats(c)
	require.Equal(t, http.StatusOK, w.Code, "body=%s", w.Body.String())

	var payload struct {
		Success bool `json:"success"`
		Data    struct {
			Checkin struct {
				TodayUsers int64 `json:"today_users"`
				TodayCount int64 `json:"today_count"`
				MonthUsers int64 `json:"month_users"`
				MonthCount int64 `json:"month_count"`
				TotalCount int64 `json:"total_count"`
			} `json:"checkin"`
		} `json:"data"`
	}
	require.NoError(t, json.Unmarshal(w.Body.Bytes(), &payload))
	require.True(t, payload.Success, "body=%s", w.Body.String())

	got := payload.Data.Checkin

	// 今天：2 个人各签 1 次 → 人数==次数==2
	if got.TodayUsers != 2 || got.TodayCount != 2 {
		t.Fatalf("today 期望 2人/2次，实际 %d人/%d次", got.TodayUsers, got.TodayCount)
	}

	// 本月：今天 2 条必在；昨天那条是否也在本月取决于今天是否 1 号
	monthStart := time.Date(now.Year(), now.Month(), 1, 0, 0, 0, 0, loc)
	yesterdayInMonth := !yesterdayDay.Before(monthStart)
	wantMonthCount := int64(2) // 今天 2 条
	if yesterdayInMonth {
		wantMonthCount = 3 // + 昨天 1 条
	}
	if got.MonthCount != wantMonthCount {
		t.Fatalf("本月次数 期望 %d，实际 %d", wantMonthCount, got.MonthCount)
	}
	// 本月人数：今天 {1,2}；昨天是 user 1（已计入）→ 人数仍是 2
	if got.MonthUsers != 2 {
		t.Fatalf("本月人数 期望 2，实际 %d", got.MonthUsers)
	}

	// 累计：4 条
	if got.TotalCount != 4 {
		t.Fatalf("累计次数 期望 4，实际 %d", got.TotalCount)
	}
}
