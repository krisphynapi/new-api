package common

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"io"
)

var errUpstreamCredentialInvalid = errors.New("upstream credential ciphertext is invalid")

// upstreamCredentialAESKey derives a 32-byte AES key from the server CryptoSecret.
// The same secret is used by SessionSecret/CRYPTO_SECRET, so credentials remain
// decryptable across restarts as long as the secret is stable.
func upstreamCredentialAESKey() [32]byte {
	return sha256.Sum256([]byte(CryptoSecret))
}

// EncryptCredential encrypts a plaintext credential with AES-256-GCM using a
// fresh random nonce. It returns base64 ciphertext and base64 nonce.
func EncryptCredential(plain string) (cipherB64 string, nonceB64 string, err error) {
	key := upstreamCredentialAESKey()
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return "", "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err = io.ReadFull(rand.Reader, nonce); err != nil {
		return "", "", err
	}
	sealed := gcm.Seal(nil, nonce, []byte(plain), nil)
	return base64.StdEncoding.EncodeToString(sealed), base64.StdEncoding.EncodeToString(nonce), nil
}

// DecryptCredential decrypts a credential produced by EncryptCredential.
func DecryptCredential(cipherB64 string, nonceB64 string) (string, error) {
	key := upstreamCredentialAESKey()
	block, err := aes.NewCipher(key[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	sealed, err := base64.StdEncoding.DecodeString(cipherB64)
	if err != nil {
		return "", errUpstreamCredentialInvalid
	}
	nonce, err := base64.StdEncoding.DecodeString(nonceB64)
	if err != nil {
		return "", errUpstreamCredentialInvalid
	}
	if len(nonce) != gcm.NonceSize() {
		return "", errUpstreamCredentialInvalid
	}
	plain, err := gcm.Open(nil, nonce, sealed, nil)
	if err != nil {
		return "", errUpstreamCredentialInvalid
	}
	return string(plain), nil
}

// ErrUpstreamCredentialInvalid is returned when ciphertext cannot be decrypted.
var ErrUpstreamCredentialInvalid = errUpstreamCredentialInvalid
