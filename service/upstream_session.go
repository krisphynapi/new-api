package service

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
)

// ErrUpstreamTurnstileRequired marks a login rejected by the upstream's
// Cloudflare Turnstile check. Callers ask the admin to complete the
// verification widget and retry.
var ErrUpstreamTurnstileRequired = errors.New("upstream requires Cloudflare Turnstile verification")

// IsUpstreamTurnstileError reports whether an upstream login failure was caused
// by Turnstile or another captcha challenge.
func IsUpstreamTurnstileError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, ErrUpstreamTurnstileRequired) {
		return true
	}
	msg := strings.ToLower(err.Error())
	return strings.Contains(msg, "turnstile") || strings.Contains(msg, "captcha")
}

var upstreamSessionLocks sync.Map // map[int]*sync.Mutex

func upstreamSessionLock(accountID int) *sync.Mutex {
	if v, ok := upstreamSessionLocks.Load(accountID); ok {
		return v.(*sync.Mutex)
	}
	mu := &sync.Mutex{}
	actual, _ := upstreamSessionLocks.LoadOrStore(accountID, mu)
	return actual.(*sync.Mutex)
}

func decryptUpstreamCredentialPair(acc *model.UpstreamAccount) (string, string) {
	if acc == nil {
		return "", ""
	}
	parts := strings.SplitN(acc.Nonce, "|", 2)
	if len(parts) != 2 {
		return "", ""
	}
	username, _ := common.DecryptCredential(acc.UsernameEnc, parts[0])
	password, _ := common.DecryptCredential(acc.PasswordEnc, parts[1])
	return username, password
}

// DecryptUpstreamAccessToken returns the decrypted stored access token,
// whether it came from a password login session or a user-supplied token.
func DecryptUpstreamAccessToken(acc *model.UpstreamAccount) string {
	if acc == nil || acc.AccessTokenEnc == "" || acc.AccessTokenNonce == "" {
		return ""
	}
	token, err := common.DecryptCredential(acc.AccessTokenEnc, acc.AccessTokenNonce)
	if err != nil {
		return ""
	}
	return token
}

func decryptStoredRefreshToken(acc *model.UpstreamAccount) string {
	if acc == nil || acc.RefreshTokenEnc == "" || acc.RefreshTokenNonce == "" {
		return ""
	}
	token, err := common.DecryptCredential(acc.RefreshTokenEnc, acc.RefreshTokenNonce)
	if err != nil {
		return ""
	}
	return token
}

// ApplyUpstreamLoginResult encrypts and stores the login or refresh result on
// the account record. The caller persists the account afterwards.
func ApplyUpstreamLoginResult(acc *model.UpstreamAccount, res *UpstreamLoginResult) error {
	if acc == nil || res == nil || res.Token == "" || res.CookieSession || res.Token == cookieSessionToken {
		return nil
	}
	tokenEnc, tokenNonce, err := common.EncryptCredential(res.Token)
	if err != nil {
		return err
	}
	acc.AccessTokenEnc = tokenEnc
	acc.AccessTokenNonce = tokenNonce
	if res.RefreshToken != "" {
		refreshEnc, refreshNonce, err := common.EncryptCredential(res.RefreshToken)
		if err != nil {
			return err
		}
		acc.RefreshTokenEnc = refreshEnc
		acc.RefreshTokenNonce = refreshNonce
	} else {
		acc.RefreshTokenEnc = ""
		acc.RefreshTokenNonce = ""
	}
	if res.ExpiresIn > 0 {
		acc.SessionExpiresAt = time.Now().Unix() + res.ExpiresIn
	} else {
		acc.SessionExpiresAt = 0
	}
	acc.AuthType = model.UpstreamAuthTypePassword
	acc.SessionUpdatedAt = time.Now().Unix()
	return nil
}

// ApplyUpstreamAccessToken stores a user-supplied upstream access token as the
// account credential (token auth mode, no password login needed).
func ApplyUpstreamAccessToken(acc *model.UpstreamAccount, token string) error {
	if acc == nil {
		return errors.New("account is nil")
	}
	token = strings.TrimSpace(token)
	if token == "" {
		return errors.New("access token is required")
	}
	tokenEnc, tokenNonce, err := common.EncryptCredential(token)
	if err != nil {
		return err
	}
	acc.AuthType = model.UpstreamAuthTypeToken
	acc.AccessTokenEnc = tokenEnc
	acc.AccessTokenNonce = tokenNonce
	acc.RefreshTokenEnc = ""
	acc.RefreshTokenNonce = ""
	acc.SessionExpiresAt = 0
	acc.SessionUpdatedAt = time.Now().Unix()
	return nil
}

// EnsureUpstreamAccountSession returns a gateway authenticated with the cached
// upstream session, refreshing or re-logging in only when needed. A gateway
// returned here automatically refreshes once and retries on HTTP 401.
func EnsureUpstreamAccountSession(ctx context.Context, acc *model.UpstreamAccount) (*UpstreamGateway, string, error) {
	if acc == nil {
		return nil, "", errors.New("account is nil")
	}
	gateway := NewUpstreamGateway(acc.UpstreamType, acc.BaseURL)

	// Unsaved account (used during creation): perform a normal password login.
	if acc.ID <= 0 {
		username, password := decryptUpstreamCredentialPair(acc)
		res, err := gateway.LoginWithOptions(ctx, username, password, UpstreamLoginOptions{})
		if err != nil {
			return nil, "", err
		}
		return gateway, res.Token, nil
	}

	mu := upstreamSessionLock(acc.ID)
	mu.Lock()

	if latest, err := model.GetUpstreamAccountByID(acc.ID); err == nil && latest != nil {
		*acc = *latest
	}

	if acc.EffectiveUpstreamAuthType() == model.UpstreamAuthTypeToken {
		token := DecryptUpstreamAccessToken(acc)
		mu.Unlock()
		if token == "" {
			return nil, "", errors.New("stored upstream access token is invalid")
		}
		gateway.SetReauth(func(context.Context, string) (string, error) {
			return "", errors.New("stored upstream access token is invalid or expired; update it in account settings")
		})
		return gateway, token, nil
	}

	token := DecryptUpstreamAccessToken(acc)
	refresh := decryptStoredRefreshToken(acc)
	now := time.Now().Unix()
	if token != "" && token != cookieSessionToken && (acc.SessionExpiresAt == 0 || acc.SessionExpiresAt > now+60) {
		mu.Unlock()
		gateway.SetReauth(makeUpstreamReauth(acc))
		return gateway, token, nil
	}

	// Access token is missing or about to expire: try the refresh token first.
	if refresh != "" {
		refreshGateway := NewUpstreamGateway(acc.UpstreamType, acc.BaseURL)
		if res, err := refreshGateway.RefreshToken(ctx, refresh); err == nil && res.Token != "" {
			if err := ApplyUpstreamLoginResult(acc, res); err == nil {
				_ = model.SaveUpsertUpstreamAccount(acc)
				mu.Unlock()
				gateway.SetReauth(makeUpstreamReauth(acc))
				return gateway, res.Token, nil
			}
		}
	}

	username, password := decryptUpstreamCredentialPair(acc)
	if username == "" || password == "" {
		mu.Unlock()
		return nil, "", errors.New("stored upstream credential is invalid")
	}
	res, err := gateway.LoginWithOptions(ctx, username, password, UpstreamLoginOptions{})
	if err != nil {
		mu.Unlock()
		if IsUpstreamTurnstileError(err) {
			return nil, "", ErrUpstreamTurnstileRequired
		}
		return nil, "", err
	}
	if err := ApplyUpstreamLoginResult(acc, res); err != nil {
		mu.Unlock()
		return nil, "", err
	}
	_ = model.SaveUpsertUpstreamAccount(acc)
	mu.Unlock()
	gateway.SetReauth(makeUpstreamReauth(acc))
	return gateway, res.Token, nil
}

func makeUpstreamReauth(acc *model.UpstreamAccount) func(ctx context.Context, failedToken string) (string, error) {
	return func(ctx context.Context, failedToken string) (string, error) {
		return RefreshUpstreamAccountSession(ctx, acc, failedToken)
	}
}

// RefreshUpstreamAccountSession refreshes a rejected access token. Concurrent
// requests for the same account are serialized so a rotating refresh token is
// only consumed once.
func RefreshUpstreamAccountSession(ctx context.Context, acc *model.UpstreamAccount, failedToken string) (string, error) {
	if acc == nil || acc.ID <= 0 {
		return "", errors.New("stored upstream account is invalid")
	}
	mu := upstreamSessionLock(acc.ID)
	mu.Lock()
	defer mu.Unlock()

	if latest, err := model.GetUpstreamAccountByID(acc.ID); err == nil && latest != nil {
		*acc = *latest
	}
	if acc.EffectiveUpstreamAuthType() == model.UpstreamAuthTypeToken {
		return "", errors.New("stored upstream access token is invalid or expired; update it in account settings")
	}
	token := DecryptUpstreamAccessToken(acc)
	now := time.Now().Unix()
	if token != "" && token != failedToken && token != cookieSessionToken && (acc.SessionExpiresAt == 0 || acc.SessionExpiresAt > now+60) {
		return token, nil
	}
	if refresh := decryptStoredRefreshToken(acc); refresh != "" {
		refreshGateway := NewUpstreamGateway(acc.UpstreamType, acc.BaseURL)
		if res, err := refreshGateway.RefreshToken(ctx, refresh); err == nil && res.Token != "" {
			if err := ApplyUpstreamLoginResult(acc, res); err == nil {
				_ = model.SaveUpsertUpstreamAccount(acc)
				return res.Token, nil
			}
		}
	}
	username, password := decryptUpstreamCredentialPair(acc)
	if username == "" || password == "" {
		return "", errors.New("stored upstream credential is invalid")
	}
	loginGateway := NewUpstreamGateway(acc.UpstreamType, acc.BaseURL)
	res, err := loginGateway.LoginWithOptions(ctx, username, password, UpstreamLoginOptions{})
	if err != nil {
		if IsUpstreamTurnstileError(err) {
			return "", ErrUpstreamTurnstileRequired
		}
		return "", err
	}
	if err := ApplyUpstreamLoginResult(acc, res); err != nil {
		return "", err
	}
	_ = model.SaveUpsertUpstreamAccount(acc)
	return res.Token, nil
}
