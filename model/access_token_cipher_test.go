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
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"gorm.io/gorm"

	"github.com/QuantumNous/new-api/common"
)

// resetAccessTokenCipherKeyForTest drops the memoized key so a test can verify
// that it is reloaded from the database (restart behaviour).
func resetAccessTokenCipherKeyForTest() {
	accessTokenCipherMu.Lock()
	accessTokenCipherKey = nil
	accessTokenCipherMu.Unlock()
}

func setupAccessTokenCipherDB(t *testing.T) *gorm.DB {
	t.Helper()
	previousDB := DB
	database, err := gorm.Open(sqlite.Open(":memory:"), &gorm.Config{})
	require.NoError(t, err)
	require.NoError(t, database.AutoMigrate(&Option{}, &UserAccessToken{}))
	DB = database
	previousType := common.MainDatabaseType()
	common.SetMainDatabaseType(common.DatabaseTypeSQLite)
	InitColumnNamesForTest()
	// The key is memoized process-wide; reset it so every test reads the DB it
	// just created instead of a key left over from a previous test.
	resetAccessTokenCipherKeyForTest()
	t.Cleanup(func() {
		DB = previousDB
		common.SetMainDatabaseType(previousType)
		resetAccessTokenCipherKeyForTest()
	})
	return database
}

func TestAccessTokenPlaintextRoundTrip(t *testing.T) {
	setupAccessTokenCipherDB(t)

	token := &UserAccessToken{Name: "deploy"}
	require.NoError(t, token.SetPlaintext("napi-secret-value"))
	require.NotEmpty(t, token.TokenCipher)
	assert.NotContains(t, token.TokenCipher, "napi-secret-value")

	plaintext, err := token.Plaintext()
	require.NoError(t, err)
	assert.Equal(t, "napi-secret-value", plaintext)
}

func TestAccessTokenPlaintextNeedsStoredCipher(t *testing.T) {
	setupAccessTokenCipherDB(t)

	// Tokens created before the copyable-value column only carry a hash.
	legacy := &UserAccessToken{Name: "legacy"}
	_, err := legacy.Plaintext()
	assert.ErrorIs(t, err, ErrAccessTokenCipherInvalid)
}

func TestAccessTokenPlaintextRejectsTamperedCipher(t *testing.T) {
	setupAccessTokenCipherDB(t)

	token := &UserAccessToken{Name: "deploy"}
	require.NoError(t, token.SetPlaintext("napi-secret-value"))
	tampered := token.TokenCipher[:len(token.TokenCipher)-4] + "AAAA"

	_, err := DecryptAccessTokenPlaintext(tampered)
	assert.ErrorIs(t, err, ErrAccessTokenCipherInvalid)
}

func TestAccessTokenKeySurvivesRestart(t *testing.T) {
	setupAccessTokenCipherDB(t)

	token := &UserAccessToken{Name: "deploy"}
	require.NoError(t, token.SetPlaintext("napi-secret-value"))

	// Simulate a restart: the in-memory key is dropped, the persisted one is
	// reloaded from the database, so old ciphertext stays readable.
	resetAccessTokenCipherKeyForTest()
	plaintext, err := token.Plaintext()
	require.NoError(t, err)
	assert.Equal(t, "napi-secret-value", plaintext)

	var stored Option
	require.NoError(t, DB.Where(&Option{Key: accessTokenSecretOptionKey}).First(&stored).Error)
	assert.Len(t, stored.Value, 43, "32 random bytes encoded as base64url")
}
