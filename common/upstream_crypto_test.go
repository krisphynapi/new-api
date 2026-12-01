package common

import (
	"testing"
)

func TestUpstreamCredentialRoundTrip(t *testing.T) {
	original := CryptoSecret
	CryptoSecret = "test-secret-for-upstream-credential-encryption"
	defer func() { CryptoSecret = original }()

	cases := []string{
		"3194428948@qq.com",
		"H13828450918",
		"p@ssw0rd with spaces & 特殊字符",
		"",
	}
	for _, plain := range cases {
		cipherB64, nonceB64, err := EncryptCredential(plain)
		if err != nil {
			t.Fatalf("EncryptCredential(%q) error: %v", plain, err)
		}
		if cipherB64 == plain {
			t.Fatalf("ciphertext must not equal plaintext")
		}
		got, err := DecryptCredential(cipherB64, nonceB64)
		if err != nil {
			t.Fatalf("DecryptCredential(%q) error: %v", plain, err)
		}
		if got != plain {
			t.Fatalf("round trip mismatch: got %q want %q", got, plain)
		}
	}
}

func TestUpstreamCredentialNonceUnique(t *testing.T) {
	original := CryptoSecret
	CryptoSecret = "test-secret-nonce-uniqueness"
	defer func() { CryptoSecret = original }()

	_, n1, err := EncryptCredential("same-plain")
	if err != nil {
		t.Fatal(err)
	}
	_, n2, err := EncryptCredential("same-plain")
	if err != nil {
		t.Fatal(err)
	}
	if n1 == n2 {
		t.Fatalf("nonce must be unique, got %q twice", n1)
	}
}

func TestUpstreamCredentialInvalidCiphertext(t *testing.T) {
	original := CryptoSecret
	CryptoSecret = "test-secret-invalid"
	defer func() { CryptoSecret = original }()

	if _, err := DecryptCredential("not-base64!!", "abc"); err == nil {
		t.Fatal("expected error for invalid base64 ciphertext")
	}
	cipherB64, nonceB64, err := EncryptCredential("secret")
	if err != nil {
		t.Fatal(err)
	}
	corrupt := cipherB64[:len(cipherB64)-2] + "AA"
	if _, err := DecryptCredential(corrupt, nonceB64); err == nil {
		t.Fatal("expected error for tampered ciphertext")
	}
	if _, err := DecryptCredential(cipherB64, "short"); err == nil {
		t.Fatal("expected error for invalid nonce length")
	}
}

func TestUpstreamCredentialDifferentSecretFails(t *testing.T) {
	original := CryptoSecret
	CryptoSecret = "secret-A"
	cipherB64, nonceB64, err := EncryptCredential("data")
	if err != nil {
		t.Fatal(err)
	}
	CryptoSecret = "secret-B"
	if _, err := DecryptCredential(cipherB64, nonceB64); err == nil {
		t.Fatal("expected failure when decrypting with a different secret")
	}
	CryptoSecret = original
}
