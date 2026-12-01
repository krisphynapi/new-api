package service

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"

	"github.com/bytedance/gopkg/util/gopool"
)

const (
	upstreamRotationTickInterval = 10 * time.Minute
	upstreamRotationTimeout      = 45 * time.Second
)

var (
	upstreamRotationOnce    sync.Once
	upstreamRotationRunning atomic.Bool
)

// StartUpstreamKeyRotationTask starts the periodic auto-rotation worker.
func StartUpstreamKeyRotationTask() {
	upstreamRotationOnce.Do(func() {
		if !common.IsMasterNode {
			return
		}
		gopool.Go(func() {
			logger.LogInfo(context.Background(), "upstream key rotation task started")
			runUpstreamRotationOnce()
			ticker := time.NewTicker(upstreamRotationTickInterval)
			defer ticker.Stop()
			for range ticker.C {
				runUpstreamRotationOnce()
			}
		})
	})
}

// splitNonces restores the two AEAD nonces stored as "userNonce|passNonce".
func splitNonces(combined string) (string, string, error) {
	parts := strings.SplitN(combined, "|", 2)
	if len(parts) != 2 || parts[0] == "" || parts[1] == "" {
		return "", "", errors.New("invalid stored nonce format")
	}
	return parts[0], parts[1], nil
}

func runUpstreamRotationOnce() {
	if !upstreamRotationRunning.CompareAndSwap(false, true) {
		return
	}
	defer upstreamRotationRunning.Store(false)

	ctx := context.Background()
	due, err := model.ListDueUpstreamCredentials(time.Now())
	if err != nil {
		logger.LogError(ctx, "upstream rotation: list due credentials: "+err.Error())
		return
	}
	for _, cred := range due {
		rotateOneUpstream(ctx, cred)
	}
}

func rotateOneUpstream(ctx context.Context, cred *model.ChannelUpstreamCredential) {
	rotCtx, cancel := context.WithTimeout(ctx, upstreamRotationTimeout)
	defer cancel()

	userNonce, passNonce, err := splitNonces(cred.Nonce)
	if err != nil {
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d invalid nonce format", cred.ChannelID))
		return
	}
	username, err := common.DecryptCredential(cred.UsernameEnc, userNonce)
	if err != nil {
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d decrypt username failed", cred.ChannelID))
		return
	}
	password, err := common.DecryptCredential(cred.PasswordEnc, passNonce)
	if err != nil {
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d decrypt password failed", cred.ChannelID))
		return
	}

	client := NewUpstreamClient(cred.UpstreamType, cred.BaseURL)
	token, err := client.Login(rotCtx, username, password)
	if err != nil {
		if errors.Is(err, ErrCloudflareProtected) {
			logger.LogInfo(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d cloudflare_protected_skipped", cred.ChannelID))
		} else {
			logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d login failed: %v", cred.ChannelID, err))
		}
		return
	}
	keys, err := client.ListKeys(rotCtx, token)
	if err != nil {
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d list keys failed: %v", cred.ChannelID, err))
		return
	}

	// Locate the current key by stored ID.
	var oldKey *UpstreamKey
	for i := range keys {
		if keys[i].ID == cred.KeyID {
			oldKey = &keys[i]
			break
		}
	}
	if oldKey == nil {
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d current key_id=%s not found upstream", cred.ChannelID, cred.KeyID))
		return
	}
	if oldKey.Key == "" {
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d current key has no value", cred.ChannelID))
		return
	}

	channel, err := model.GetChannelById(cred.ChannelID, true)
	if err != nil {
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d load channel failed: %v", cred.ChannelID, err))
		return
	}

	spec := SpecFromKey(*oldKey, oldKey.Name)
	newKey, err := client.CreateKey(rotCtx, token, spec)
	if err != nil {
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d create key failed: %v", cred.ChannelID, err))
		return
	}

	// Zero-switch: verify the NEW key directly against the upstream BEFORE
	// touching the channel, so the channel never points at an unverified key.
	modelName := rotationTestModel(channel)
	if modelName != "" && !client.VerifyKeyByRequest(rotCtx, newKey.Key, modelName) {
		_ = client.DeleteKey(rotCtx, token, newKey.ID)
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d new key verification failed, kept old key", cred.ChannelID))
		return
	}

	// Verification passed: switch channel to the new key, then delete old key.
	channel.Key = newKey.Key
	if err := channel.Update(); err != nil {
		_ = client.DeleteKey(rotCtx, token, newKey.ID)
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d switch channel key failed: %v", cred.ChannelID, err))
		return
	}
	if err := client.DeleteKey(rotCtx, token, oldKey.ID); err != nil {
		logger.LogInfo(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d new key active but old key delete failed: %v", cred.ChannelID, err))
	}
	cred.KeyID = newKey.ID
	cred.LastRotateAt = time.Now().Unix()
	if err := model.SaveUpsertUpstreamCredential(cred); err != nil {
		logger.LogError(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d update credential meta failed: %v", cred.ChannelID, err))
	}
	logger.LogInfo(rotCtx, fmt.Sprintf("upstream rotation: channel_id=%d rotated successfully", cred.ChannelID))
}

// rotationTestModel picks the channel's test model, or its first enabled model.
// An empty result means verification is skipped (no known model to probe).
func rotationTestModel(channel *model.Channel) string {
	if channel.TestModel != nil && *channel.TestModel != "" {
		return *channel.TestModel
	}
	type abilityModel struct{ Model string }
	var abilities []abilityModel
	if err := model.DB.Model(&model.Ability{}).Where("channel_id = ?", channel.Id).Find(&abilities).Error; err == nil && len(abilities) > 0 {
		return abilities[0].Model
	}
	return ""
}
