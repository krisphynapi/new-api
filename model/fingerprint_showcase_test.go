/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package model

import (
	"testing"

	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

func setupFingerprintShowcaseTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = database
	t.Cleanup(func() { DB = previousDB })
	require.NoError(t, database.AutoMigrate(
		&FingerprintProbeJob{},
		&FingerprintProbeVote{},
		&FingerprintJob{},
		&FingerprintRecord{},
	))
	return database
}

func TestListShowcaseJobRefsMergesSortsAndFilters(t *testing.T) {
	setupFingerprintShowcaseTestDB(t)

	probeDone := &FingerprintProbeJob{Group: "vip", Model: "gpt-a", TestType: "connectivity", Status: "done", UserId: 1, CreatedAt: 100}
	probeQueued := &FingerprintProbeJob{Group: "vip", Model: "gpt-a", TestType: "context", Status: "queued", UserId: 1, CreatedAt: 300}
	probeOther := &FingerprintProbeJob{Group: "default", Model: "gpt-b", TestType: "iq", Status: "done", UserId: 2, CreatedAt: 400}
	require.NoError(t, CreateFingerprintProbeJob(probeDone))
	require.NoError(t, CreateFingerprintProbeJob(probeQueued))
	require.NoError(t, CreateFingerprintProbeJob(probeOther))

	fpDone := &FingerprintJob{Group: "vip", Model: "gpt-a", Status: "done", UserId: 1, CreatedAt: 200}
	fpOther := &FingerprintJob{Group: "vip", Model: "gpt-a", Status: "done", UserId: 2, CreatedAt: 350}
	fpRunning := &FingerprintJob{Group: "vip", Model: "gpt-a", Status: "running", UserId: 1, CreatedAt: 500}
	require.NoError(t, CreateFingerprintJob(fpDone))
	require.NoError(t, CreateFingerprintJob(fpOther))
	require.NoError(t, CreateFingerprintJob(fpRunning))

	refs, total, err := ListShowcaseJobRefs(1, true, "", "", "", 10, 0)
	require.NoError(t, err)
	require.Equal(t, int64(4), total)
	require.Len(t, refs, 4)
	require.Equal(t, []ShowcaseJobRef{
		{Source: "fingerprint", Id: fpRunning.Id, CreatedAt: 500},
		{Source: "probe", Id: probeQueued.Id, CreatedAt: 300},
		{Source: "fingerprint", Id: fpDone.Id, CreatedAt: 200},
		{Source: "probe", Id: probeDone.Id, CreatedAt: 100},
	}, refs)

	refs, total, err = ListShowcaseJobRefs(1, true, "", "", "", 2, 1)
	require.NoError(t, err)
	require.Equal(t, int64(4), total)
	require.Equal(t, []ShowcaseJobRef{
		{Source: "probe", Id: probeQueued.Id, CreatedAt: 300},
		{Source: "fingerprint", Id: fpDone.Id, CreatedAt: 200},
	}, refs)

	// 全站只看 done，不暴露别人的 queued/running；按类型筛选只返回 fingerprint。
	refs, total, err = ListShowcaseJobRefs(99, false, "fingerprint", "", "", 10, 0)
	require.NoError(t, err)
	require.Equal(t, int64(2), total)
	require.Equal(t, fpOther.Id, refs[0].Id)
	require.Equal(t, fpDone.Id, refs[1].Id)

	// 分组 + 模型筛选同时作用于两张表。
	refs, total, err = ListShowcaseJobRefs(1, true, "", "vip", "gpt-a", 10, 0)
	require.NoError(t, err)
	require.Equal(t, int64(4), total)
	for _, ref := range refs {
		require.False(t, ref.Source == "probe" && ref.Id == probeOther.Id)
	}
}

func TestVoteFingerprintJobUsesNegativeNamespace(t *testing.T) {
	setupFingerprintShowcaseTestDB(t)

	probe := &FingerprintProbeJob{Group: "vip", Model: "gpt-a", TestType: "connectivity", Status: "done", UserId: 9, CreatedAt: 10}
	require.NoError(t, CreateFingerprintProbeJob(probe))
	fp := &FingerprintJob{Group: "vip", Model: "gpt-a", Status: "done", UserId: 9, CreatedAt: 20}
	require.NoError(t, CreateFingerprintJob(fp))
	require.Equal(t, probe.Id, fp.Id)

	updated, err := VoteFingerprintProbeJob(probe.Id, 1, 1)
	require.NoError(t, err)
	require.Equal(t, 1, updated.LikeCount)

	counts, err := VoteFingerprintJob(fp.Id, 1, 1)
	require.NoError(t, err)
	require.Equal(t, ShowcaseVoteCounts{Like: 1}, counts)
	counts, err = VoteFingerprintJob(fp.Id, 2, -1)
	require.NoError(t, err)
	require.Equal(t, ShowcaseVoteCounts{Like: 1, Dislike: 1}, counts)

	// 同一用户点反方向是切换，不是追加。
	counts, err = VoteFingerprintJob(fp.Id, 1, -1)
	require.NoError(t, err)
	require.Equal(t, ShowcaseVoteCounts{Dislike: 2}, counts)
	// 同一用户再点同方向是取消。
	counts, err = VoteFingerprintJob(fp.Id, 2, -1)
	require.NoError(t, err)
	require.Equal(t, ShowcaseVoteCounts{Dislike: 1}, counts)

	all, err := GetFingerprintJobVoteCounts([]int64{fp.Id})
	require.NoError(t, err)
	require.Equal(t, ShowcaseVoteCounts{Dislike: 1}, all[fp.Id])

	// probe 的投票没有被负数命名空间影响。
	probeAfter, err := GetFingerprintProbeJob(probe.Id)
	require.NoError(t, err)
	require.Equal(t, 1, probeAfter.LikeCount)
	require.Equal(t, 0, probeAfter.DislikeCount)

	// 删除指纹任务时清掉对应投票，但不碰 probe 的投票。
	deleted, err := DeleteFingerprintJobs([]int64{fp.Id})
	require.NoError(t, err)
	require.Equal(t, int64(1), deleted)
	var fpVotes int64
	require.NoError(t, DB.Model(&FingerprintProbeVote{}).Where("job_id = ?", -fp.Id).Count(&fpVotes).Error)
	require.Zero(t, fpVotes)
	var probeVotes int64
	require.NoError(t, DB.Model(&FingerprintProbeVote{}).Where("job_id = ?", probe.Id).Count(&probeVotes).Error)
	require.Equal(t, int64(1), probeVotes)
}
