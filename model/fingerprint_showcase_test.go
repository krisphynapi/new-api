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
		&FingerprintProbeVote{},
		&FingerprintJob{},
		&FingerprintRecord{},
	))
	return database
}

func TestListFingerprintShowcaseJobsFiltersAndHidesOtherUsersActiveJobs(t *testing.T) {
	setupFingerprintShowcaseTestDB(t)

	done := &FingerprintJob{Group: "vip", Model: "gpt-a", Status: "done", UserId: 1, CreatedAt: 200}
	other := &FingerprintJob{Group: "vip", Model: "gpt-a", Status: "done", UserId: 2, CreatedAt: 350}
	running := &FingerprintJob{Group: "vip", Model: "gpt-a", Status: "running", UserId: 1, CreatedAt: 500}
	require.NoError(t, CreateFingerprintJob(done))
	require.NoError(t, CreateFingerprintJob(other))
	require.NoError(t, CreateFingerprintJob(running))

	jobs, total, err := ListFingerprintShowcaseJobs(1, true, "", "", 10, 0)
	require.NoError(t, err)
	require.Equal(t, int64(2), total)
	require.Len(t, jobs, 2)
	require.Equal(t, running.Id, jobs[0].Id)
	require.Equal(t, done.Id, jobs[1].Id)

	jobs, total, err = ListFingerprintShowcaseJobs(1, true, "", "", 1, 1)
	require.NoError(t, err)
	require.Equal(t, int64(2), total)
	require.Len(t, jobs, 1)
	require.Equal(t, done.Id, jobs[0].Id)

	// 全站只看 done，不暴露别人的 queued/running。
	jobs, total, err = ListFingerprintShowcaseJobs(99, false, "", "", 10, 0)
	require.NoError(t, err)
	require.Equal(t, int64(2), total)
	require.Equal(t, other.Id, jobs[0].Id)
	require.Equal(t, done.Id, jobs[1].Id)

	jobs, total, err = ListFingerprintShowcaseJobs(1, true, "vip", "gpt-a", 10, 0)
	require.NoError(t, err)
	require.Equal(t, int64(2), total)
	require.Len(t, jobs, 2)
}

func TestVoteFingerprintJobUsesNegativeNamespace(t *testing.T) {
	setupFingerprintShowcaseTestDB(t)

	fp := &FingerprintJob{Group: "vip", Model: "gpt-a", Status: "done", UserId: 9, CreatedAt: 20}
	require.NoError(t, CreateFingerprintJob(fp))
	require.NoError(t, DB.Create(&FingerprintProbeVote{JobId: 99, UserId: 1, Value: 1}).Error)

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

	// 删除指纹任务时只清掉负数命名空间里的投票，不碰历史正数投票。
	deleted, err := DeleteFingerprintJobs([]int64{fp.Id})
	require.NoError(t, err)
	require.Equal(t, int64(1), deleted)
	var fpVotes int64
	require.NoError(t, DB.Model(&FingerprintProbeVote{}).Where("job_id = ?", -fp.Id).Count(&fpVotes).Error)
	require.Zero(t, fpVotes)
	var legacyVotes int64
	require.NoError(t, DB.Model(&FingerprintProbeVote{}).Where("job_id = ?", 99).Count(&legacyVotes).Error)
	require.Equal(t, int64(1), legacyVotes)
}
