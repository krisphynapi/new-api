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
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"sync"

	"gorm.io/gorm"
)

// accessTokenSecretOptionKey holds the AES key used to keep a recoverable copy
// of every access token plaintext.
//
// Why a dedicated option instead of common.CryptoSecret: CryptoSecret falls
// back to a per-process random UUID unless SESSION_SECRET/CRYPTO_SECRET is set
// (common/init.go), so ciphertext written before a restart would be
// undecryptable afterwards. This key is generated once and persisted, which
// makes the stored copy survive restarts and redeploys.
const accessTokenSecretOptionKey = "AccessTokenEncryptionSecret"

var (
	accessTokenCipherMu  sync.RWMutex
	accessTokenCipherKey []byte
)

// ErrAccessTokenCipherInvalid reports a stored token value that cannot be
// decrypted (wrong key, truncated column, or tampered ciphertext).
var ErrAccessTokenCipherInvalid = errors.New("access token ciphertext is invalid")

// accessTokenKey returns the persisted 32-byte AES key, creating it on first
// use. The key lives in the same database as the ciphertext: it does not
// defend against a full database compromise, but it keeps the plaintext out of
// table dumps, backups and casual SELECTs, which is the exposure surface that
// matters for a column the UI reads back.
func accessTokenKey() ([]byte, error) {
	accessTokenCipherMu.RLock()
	key := accessTokenCipherKey
	accessTokenCipherMu.RUnlock()
	if key != nil {
		return key, nil
	}
	accessTokenCipherMu.Lock()
	defer accessTokenCipherMu.Unlock()
	if accessTokenCipherKey != nil {
		return accessTokenCipherKey, nil
	}
	// A failure is not cached: the next call retries instead of leaving the
	// process permanently unable to store token values.
	loaded, err := loadOrCreateAccessTokenKey()
	if err != nil {
		return nil, err
	}
	accessTokenCipherKey = loaded
	return loaded, nil
}

func loadOrCreateAccessTokenKey() ([]byte, error) {
	var opt Option
	// 用结构体条件而不是拼列名，避免依赖各数据库的保留字引用。
	err := DB.Where(&Option{Key: accessTokenSecretOptionKey}).First(&opt).Error
	if err == nil {
		key, decodeErr := base64.RawURLEncoding.DecodeString(opt.Value)
		if decodeErr != nil || len(key) != 32 {
			return nil, ErrAccessTokenCipherInvalid
		}
		return key, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, err
	}
	key := make([]byte, 32)
	if _, readErr := rand.Read(key); readErr != nil {
		return nil, readErr
	}
	// Primary key conflict means another node created the key first; re-read it
	// instead of overwriting, so ciphertext written by that node stays readable.
	err = DB.Create(&Option{
		Key:   accessTokenSecretOptionKey,
		Value: base64.RawURLEncoding.EncodeToString(key),
	}).Error
	if err != nil {
		return loadOrCreateAccessTokenKey()
	}
	return key, nil
}

// EncryptAccessTokenPlaintext seals the token value with AES-256-GCM.
func EncryptAccessTokenPlaintext(raw string) (string, error) {
	key, err := accessTokenKey()
	if err != nil {
		return "", err
	}
	gcm, err := newAccessTokenGCM(key)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, []byte(raw), nil)
	return base64.RawURLEncoding.EncodeToString(sealed), nil
}

// DecryptAccessTokenPlaintext opens a value produced by
// EncryptAccessTokenPlaintext.
func DecryptAccessTokenPlaintext(encoded string) (string, error) {
	if encoded == "" {
		return "", ErrAccessTokenCipherInvalid
	}
	key, err := accessTokenKey()
	if err != nil {
		return "", err
	}
	gcm, err := newAccessTokenGCM(key)
	if err != nil {
		return "", err
	}
	data, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil || len(data) <= gcm.NonceSize() {
		return "", ErrAccessTokenCipherInvalid
	}
	plain, err := gcm.Open(nil, data[:gcm.NonceSize()], data[gcm.NonceSize():], nil)
	if err != nil {
		return "", ErrAccessTokenCipherInvalid
	}
	return string(plain), nil
}

func newAccessTokenGCM(key []byte) (cipher.AEAD, error) {
	block, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(block)
}

// SetPlaintext stores a recoverable copy of the token value. The hash stays the
// only thing used for authentication.
func (token *UserAccessToken) SetPlaintext(raw string) error {
	encrypted, err := EncryptAccessTokenPlaintext(raw)
	if err != nil {
		return err
	}
	token.TokenCipher = encrypted
	return nil
}

// Plaintext returns the recoverable token value, or ErrAccessTokenCipherInvalid
// for tokens created before the ciphertext column existed (they must be
// rotated to become copyable again).
func (token *UserAccessToken) Plaintext() (string, error) {
	if token == nil || token.TokenCipher == "" {
		return "", ErrAccessTokenCipherInvalid
	}
	return DecryptAccessTokenPlaintext(token.TokenCipher)
}
