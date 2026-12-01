package authz

import (
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/glebarez/sqlite"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"
)

// 权限写库必须同时推进全局版本号，否则别的实例要等整轮同步（默认 60s）
// 才知道授权被撤销。这里验证「写 → 版本号 +1」「清空 → 版本号再 +1」。
func TestPolicyRevisionAdvancesOnPermissionChange(t *testing.T) {
	db := newAuthzTestDB(t)
	previous := model.DB
	model.DB = db
	t.Cleanup(func() { model.DB = previous })

	require.NoError(t, Init(db))

	before, err := CurrentPolicyRevision()
	require.NoError(t, err)
	assert.Equal(t, int64(0), before, "fresh database has no revision row yet")

	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		return SetUserPermissionsInTx(tx, 95, PermissionsMap{ResourceRice: {ActionRead: true}})
	}))
	afterGrant, err := CurrentPolicyRevision()
	require.NoError(t, err)
	assert.Equal(t, int64(1), afterGrant, "grant must bump the revision")

	require.NoError(t, db.Transaction(func(tx *gorm.DB) error {
		return ClearUserPermissionsInTx(tx, 95)
	}))
	afterClear, err := CurrentPolicyRevision()
	require.NoError(t, err)
	assert.Equal(t, int64(2), afterClear, "revoke must bump the revision again")
}

// Keep the revision expression qualified in the ON CONFLICT update clause.
func TestPolicyRevisionUpsertQualifiesTargetColumn(t *testing.T) {
	db, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{DryRun: true})
	require.NoError(t, err)

	row := model.AuthzPolicyRevision{Id: policyRevisionRowID, Revision: 1, UpdatedAt: 1}
	tx := db.Clauses(policyRevisionUpsertClause(2)).Create(&row)
	require.NoError(t, tx.Error)
	assert.Contains(t, tx.Statement.SQL.String(), `authz_policy_revisions.revision + 1`)
	assert.NotContains(t, tx.Statement.SQL.String(), `SET revision=revision + 1`)
	assert.Contains(t, tx.Statement.SQL.String(), "ON CONFLICT")
}
