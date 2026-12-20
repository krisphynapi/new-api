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

// 管理员删记录时，job 与它写下的 record 必须一起消失，不能留孤儿结论。
func TestDeleteFingerprintJobsRemovesRecord(t *testing.T) {
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	DB = database
	t.Cleanup(func() { DB = previousDB })

	require.NoError(t, database.AutoMigrate(&FingerprintJob{}, &FingerprintRecord{}, &FingerprintProbeVote{}))

	record := &FingerprintRecord{Group: "vip", Model: "gpt-6-luna", CreatedAt: 100}
	require.NoError(t, CreateFingerprintRecord(record))
	keepRecord := &FingerprintRecord{Group: "vip", Model: "gpt-6-luna", CreatedAt: 100}
	require.NoError(t, CreateFingerprintRecord(keepRecord))

	doomed := &FingerprintJob{
		Group: "vip", Model: "gpt-6-luna", Status: "done", RecordId: int64(record.Id),
		CreatedAt: 100,
	}
	kept := &FingerprintJob{
		Group: "vip", Model: "gpt-6-luna", Status: "done", RecordId: int64(keepRecord.Id),
		CreatedAt: 101,
	}
	require.NoError(t, CreateFingerprintJob(doomed))
	require.NoError(t, CreateFingerprintJob(kept))

	deleted, err := DeleteFingerprintJobs([]int64{doomed.Id})
	require.NoError(t, err)
	require.Equal(t, int64(1), deleted)

	var jobCount, recordCount int64
	require.NoError(t, database.Model(&FingerprintJob{}).Count(&jobCount).Error)
	require.NoError(t, database.Model(&FingerprintRecord{}).Count(&recordCount).Error)
	require.Equal(t, int64(1), jobCount)
	require.Equal(t, int64(1), recordCount)

	var remaining FingerprintJob
	require.NoError(t, database.First(&remaining, kept.Id).Error)
	require.Equal(t, int64(keepRecord.Id), remaining.RecordId)

	// 重复删除同一条不应报错，也不应影响别的记录。
	deleted, err = DeleteFingerprintJobs([]int64{doomed.Id})
	require.NoError(t, err)
	require.Equal(t, int64(0), deleted)

	deleted, err = DeleteFingerprintJobs([]int64{})
	require.NoError(t, err)
	require.Equal(t, int64(0), deleted)
}
