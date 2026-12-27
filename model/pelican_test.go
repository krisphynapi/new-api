package model

import (
	"strings"
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupPelicanTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = database
	t.Cleanup(func() { DB = previousDB })
	require.NoError(t, database.AutoMigrate(
		&PelicanPrompt{},
		&PelicanPoolItem{},
		&PelicanDrawing{},
		&PelicanSetting{},
	))
	return database
}

func TestEnsurePelicanSeedPromptsIsIdempotentAndRotates(t *testing.T) {
	setupPelicanTestDB(t)

	require.NoError(t, EnsurePelicanSeedPrompts())
	rows, err := ListPelicanPrompts()
	require.NoError(t, err)
	require.Len(t, rows, len(defaultPelicanPrompts))
	for _, row := range rows {
		require.True(t, row.Enabled)
		require.NotEmpty(t, row.Prompt)
	}

	// 再次调用不会重复插入种子。
	require.NoError(t, EnsurePelicanSeedPrompts())
	rows, err = ListPelicanPrompts()
	require.NoError(t, err)
	require.Len(t, rows, len(defaultPelicanPrompts))

	first, err := PickPelicanPrompt(0)
	require.NoError(t, err)
	require.Equal(t, rows[0].Id, first.Id)
	require.NoError(t, TouchPelicanPrompt(first.Id))

	// 用过一次的提示词排到队尾，下一条应换成第二顺位。
	second, err := PickPelicanPrompt(0)
	require.NoError(t, err)
	require.Equal(t, rows[1].Id, second.Id)
}

func TestPelicanPoolSeedsRotatesAndBuildsRandomPrompt(t *testing.T) {
	setupPelicanTestDB(t)

	require.NoError(t, EnsurePelicanSeedPools())
	rows, err := ListPelicanPoolItems()
	require.NoError(t, err)
	require.Len(t, rows, len(pelicanPromptSubjects)+len(pelicanPromptStyles)+len(pelicanPromptScenes))

	// 再次调用不会重复插入种子。
	require.NoError(t, EnsurePelicanSeedPools())
	rowsAfter, err := ListPelicanPoolItems()
	require.NoError(t, err)
	require.Len(t, rowsAfter, len(rows))

	wantStyle := "复古海报"
	wantScene := "海边公路"
	for _, row := range rows {
		keep := row.Category == PelicanPoolCategorySubject ||
			(row.Category == PelicanPoolCategoryStyle && row.Name == wantStyle) ||
			(row.Category == PelicanPoolCategoryScene && row.Name == wantScene)
		if keep {
			continue
		}
		require.NoError(t, UpdatePelicanPoolItemFields(row.Id, map[string]any{"enabled": false}))
	}

	seen := map[string]bool{}
	for range len(pelicanPromptSubjects) {
		prompt, pickErr := PickPelicanPoolPrompt()
		require.NoError(t, pickErr)
		require.Contains(t, prompt.Title, " · "+wantStyle+" · "+wantScene)
		subjectName, _, found := strings.Cut(prompt.Title, " · ")
		require.True(t, found)
		require.False(t, seen[subjectName], "subject should rotate before repeating")
		require.Contains(t, prompt.Prompt, "骑自行车")
		require.True(t, strings.HasPrefix(prompt.Prompt, "请创作") ||
			strings.HasPrefix(prompt.Prompt, "画") ||
			strings.HasPrefix(prompt.Prompt, "用") ||
			strings.HasPrefix(prompt.Prompt, "生成"))
		seen[subjectName] = true
	}
	require.Len(t, seen, len(pelicanPromptSubjects))

	// 任一池子全部停用时拒绝生成，避免发出空白提示词。
	for _, row := range rowsAfter {
		if row.Category == PelicanPoolCategoryStyle && row.Name == wantStyle {
			require.NoError(t, UpdatePelicanPoolItemFields(row.Id, map[string]any{"enabled": false}))
		}
	}
	_, err = PickPelicanPoolPrompt()
	require.Error(t, err)
}

func TestPelicanSettingsRoundTripAndDefaults(t *testing.T) {
	setupPelicanTestDB(t)

	defaults, err := GetPelicanSettings()
	require.NoError(t, err)
	require.False(t, defaults.Enabled)
	require.Equal(t, PelicanDefaultIntervalMinutes, defaults.IntervalMinutes)
	require.Equal(t, PelicanDefaultMaxTokens, defaults.MaxTokens)
	require.Equal(t, PelicanDefaultEffort, defaults.Effort)
	require.Empty(t, defaults.Targets)

	payload := PelicanSettingsPayload{
		Enabled:         true,
		IntervalMinutes: 30,
		MaxTokens:       4096,
		Effort:          "high",
		Targets: []PelicanTarget{
			{Group: "vip", Model: "gpt-a", ModelDisplay: "GPT A"},
			{Group: "default", Model: "claude-b"},
		},
	}
	require.NoError(t, SavePelicanSettings(payload))

	loaded, err := GetPelicanSettings()
	require.NoError(t, err)
	require.True(t, loaded.Enabled)
	require.Equal(t, 30, loaded.IntervalMinutes)
	require.Equal(t, 4096, loaded.MaxTokens)
	require.Equal(t, "high", loaded.Effort)
	require.Equal(t, payload.Targets, loaded.Targets)

	// 单行配置再次保存应更新而不是插入第二条。
	payload.Enabled = false
	payload.Targets = []PelicanTarget{}
	require.NoError(t, SavePelicanSettings(payload))
	loaded, err = GetPelicanSettings()
	require.NoError(t, err)
	require.False(t, loaded.Enabled)
	require.Empty(t, loaded.Targets)
	var count int64
	require.NoError(t, DB.Model(&PelicanSetting{}).Count(&count).Error)
	require.Equal(t, int64(1), count)
}

func TestPelicanGalleryOnlyExposesDoneDrawings(t *testing.T) {
	setupPelicanTestDB(t)

	rows := []PelicanDrawing{
		{Group: "vip", Model: "m1", Status: "done", ReviewStatus: PelicanReviewApproved, CreatedAt: 100},
		{Group: "vip", Model: "m2", Status: "done", ReviewStatus: PelicanReviewAuto, CreatedAt: 200},
		{Group: "vip", Model: "m3", Status: "done", ReviewStatus: PelicanReviewApproved, CreatedAt: 300},
		{Group: "vip", Model: "m4", Status: "queued", ReviewStatus: PelicanReviewPending, CreatedAt: 400},
		{Group: "vip", Model: "m5", Status: "failed", ReviewStatus: PelicanReviewPending, CreatedAt: 500},
		{Group: "default", Model: "m6", Status: "done", ReviewStatus: PelicanReviewAuto, CreatedAt: 150},
		{Group: "empty", Model: "m7", Status: "running", ReviewStatus: PelicanReviewPending, CreatedAt: 600},
		{Group: "vip", Model: "pending", Status: "done", ReviewStatus: PelicanReviewPending, CreatedAt: 700},
		{Group: "vip", Model: "rejected", Status: "done", ReviewStatus: PelicanReviewRejected, CreatedAt: 800},
	}
	for index := range rows {
		require.NoError(t, DB.Create(&rows[index]).Error)
	}

	groups, err := ListPelicanGroups(2)
	require.NoError(t, err)
	require.Len(t, groups, 2)
	require.Equal(t, "default", groups[0].Group)
	require.Equal(t, int64(1), groups[0].Total)
	require.Equal(t, "vip", groups[1].Group)
	require.Equal(t, int64(3), groups[1].Total)
	require.Len(t, groups[1].Drawings, 2)
	require.Equal(t, rows[2].Id, groups[1].Drawings[0].Id)
	require.Equal(t, int64(300), groups[1].UpdatedAt)

	page, err := ListPelicanDrawings("vip", 2, 0)
	require.NoError(t, err)
	require.Equal(t, int64(3), page.Total)
	require.True(t, page.HasMore)
	require.Len(t, page.Drawings, 2)
	require.Equal(t, rows[2].Id, page.Drawings[0].Id)
	require.Equal(t, rows[1].Id, page.Drawings[1].Id)

	page, err = ListPelicanDrawings("vip", 2, 2)
	require.NoError(t, err)
	require.False(t, page.HasMore)
	require.Len(t, page.Drawings, 1)
	require.Equal(t, rows[0].Id, page.Drawings[0].Id)

	all, err := ListPelicanDrawings("", 10, 0)
	require.NoError(t, err)
	require.Equal(t, int64(4), all.Total)
	require.Len(t, all.Drawings, 4)

	// 管理列表包含待审核/已拒绝/失败/排队等所有状态，供重试、审核与排障。
	adminRows, err := ListPelicanAdminDrawings(20)
	require.NoError(t, err)
	require.Len(t, adminRows, len(rows))
}

func TestPelicanClaimQueuedDrawingIsExclusive(t *testing.T) {
	setupPelicanTestDB(t)

	row := &PelicanDrawing{
		Group: "vip", Model: "m1", Status: "queued",
		Trigger: "manual", ReviewStatus: PelicanReviewPending, CreatedAt: 10,
	}
	require.NoError(t, DB.Create(row).Error)

	ids, err := ListQueuedPelicanDrawingIDs()
	require.NoError(t, err)
	require.Equal(t, []int64{row.Id}, ids)

	claimed, ok, err := ClaimQueuedPelicanDrawing(row.Id, 100)
	require.NoError(t, err)
	require.True(t, ok)
	require.NotNil(t, claimed)
	require.Equal(t, "running", claimed.Status)
	require.Equal(t, int64(100), claimed.StartedAt)
	require.Equal(t, PelicanReviewPending, claimed.ReviewStatus)

	// 第二个 worker 或重启后的重复消费不得再次抢占同一任务。
	claimedAgain, ok, err := ClaimQueuedPelicanDrawing(row.Id, 101)
	require.NoError(t, err)
	require.False(t, ok)
	require.Nil(t, claimedAgain)

	ids, err = ListQueuedPelicanDrawingIDs()
	require.NoError(t, err)
	require.Empty(t, ids)
}

func TestRecoverInterruptedPelicanDrawings(t *testing.T) {
	setupPelicanTestDB(t)

	running := &PelicanDrawing{Group: "vip", Model: "m1", Status: "running"}
	queued := &PelicanDrawing{Group: "vip", Model: "m2", Status: "queued"}
	require.NoError(t, DB.Create(running).Error)
	require.NoError(t, DB.Create(queued).Error)

	require.NoError(t, RecoverInterruptedPelicanDrawings())
	reloaded, err := GetPelicanDrawing(running.Id)
	require.NoError(t, err)
	require.Equal(t, "failed", reloaded.Status)
	require.NotEmpty(t, reloaded.Error)
	require.NotZero(t, reloaded.FinishedAt)

	reloadedQueued, err := GetPelicanDrawing(queued.Id)
	require.NoError(t, err)
	require.Equal(t, "queued", reloadedQueued.Status)
}
