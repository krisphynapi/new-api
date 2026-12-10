/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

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
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/common"
	"gorm.io/gorm"
)

// 野生猴子（Wild Monkey）—— 与主站业务完全隔离的自定义上游托管服务。
//
// 定位：用户在本站开一个「野生猴子」空间，自配自己的上游地址与上游 Key，
// 本站为其转发请求并**按流量计费**。用户的数据（请求体/响应体）与主站
// 其它业务不共享、不落库、不进日志。
//
// 计费：按上下行字节合计收费。价格由 WildMonkeyPricePerGB 决定（默认 ¥1/GB）。
// 扣费方式：预扣（按预估字节）+ 结算（按实际字节，多退少补）。
//
// 隔离要点：
//   - 独立表（wild_monkey_spaces / wild_monkey_channels / wild_monkey_usage）
//   - 独立路由前缀 /api/wild-monkey
//   - 独立权限资源 wild_monkey
//   - 上游 Key 加密存储（AES-GCM），用户自己的密钥只存 hash

const (
	// WildMonkeyKeyPrefix 用户调用密钥前缀
	WildMonkeyKeyPrefix = "wm-"
	// WildMonkeyMaxChannelsPerUser 每个用户最多配置的渠道数
	WildMonkeyMaxChannelsPerUser = 5
	// WildMonkeyStripModeSecurity 剔除平台安全/限制段
	WildMonkeyStripModeSecurity = "security"
	// WildMonkeyStripModeAllInjected 剔除全部注入段
	WildMonkeyStripModeAllInjected = "all-injected"
	// WildMonkeyStripModeNone 不剔除
	WildMonkeyStripModeNone = ""
)

// WildMonkeySpace 一个用户的「野生猴子」空间。
//
// 空间身份 = 站点账号本身（spec 341 修订）：用户能登录本站就等于拿到了空间
// 访问权，因此不再单独设置空间密码 —— 重复让用户记第二份密码没有意义，
// 反而制造「两个密码哪个才对」的困惑。
//
// 进入空间时仍会用账号密码做一次校验（防止别人拿着已登录的浏览器直接
// 拿到渠道明文），但校验用的就是站点账号密码本身。
type WildMonkeySpace struct {
	Id     int `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId int `json:"user_id" gorm:"uniqueIndex;not null"`
	// SpaceHash 已废弃（spec 341）：空间身份改用站点账号密码，不再需要独立哈希。
	//
	// 字段保留而非直接删列，是因为线上表的该列是 NOT NULL 且没有默认值 ——
	// 删列会要求生产库做一次 ALTER TABLE DROP COLUMN（跨 SQLite/MySQL/PostgreSQL
	// 三库语义各不相同），而保留它写空串对业务零影响，风险低得多。
	// 待下次升级时随表结构调整一并清理。
	SpaceHash string `json:"-" gorm:"type:varchar(64);not null;default:''"`
	// UnlockUntil 已废弃：空间不再有独立的解锁步骤，登录即可查看自己的
	// 渠道与密钥。字段保留只为兼容线上已有表结构。
	UnlockUntil int64 `json:"unlock_until" gorm:"bigint;default:0"`
	CreatedAt   int64 `json:"created_at" gorm:"bigint;index"`
	UpdatedAt   int64 `json:"updated_at" gorm:"bigint;default:0"`
}

// WildMonkeyChannel 用户自配的一个上游渠道。
type WildMonkeyChannel struct {
	Id       int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId   int    `json:"user_id" gorm:"index;not null"`
	SpaceId  int    `json:"space_id" gorm:"index;not null"`
	Name     string `json:"name" gorm:"type:varchar(128)"`
	Upstream string `json:"upstream" gorm:"type:varchar(512)"`
	// UpstreamKeyCipher 上游 Key 的 AES-GCM 密文（机密，不回读给前端）
	UpstreamKeyCipher string `json:"-" gorm:"type:text"`
	// UpstreamKeyHint 上游 Key 的尾 4 位，仅供用户在界面核对
	UpstreamKeyHint string `json:"upstream_key_hint" gorm:"type:varchar(8)"`
	// AccessKeyHash 用户调用密钥的 sha256（只存 hash，不可逆）
	AccessKeyHash string `json:"-" gorm:"type:varchar(64);index"`
	// AccessKeyCipher 用户调用密钥的密文（用户要能复制，所以可回读）
	AccessKeyCipher string `json:"-" gorm:"type:text"`
	// AccessKeyPrefix 用于列表里显示的短前缀
	AccessKeyPrefix string `json:"access_key_prefix" gorm:"type:varchar(16)"`
	StripMode       string `json:"strip_mode" gorm:"type:varchar(24);default:'security'"`

	// InjectPrompt 用户自定义的注入词（spec 352）。
	//
	// 平台注入段被剥离后，可以按渠道注入用户自己的提示词。多个段落用空行
	// 分隔，每段作为独立的 system message。
	InjectPrompt string `json:"inject_prompt" gorm:"type:text"`
	// InjectMode 注入方式：
	//   none      不注入（默认）
	//   append    追加到原 system 末尾（同一段文本里）
	//   separate  作为独立的 system 段，接在原 system 之后
	//   replace   完全替代原 system
	InjectMode string `json:"inject_mode" gorm:"type:varchar(16);default:'none'"`

	// PresetId 用户选用的「内置提示词」（运营在后台配置，0 = 不用）。
	//
	// 单选、替代语义：选了预设就以预设内容作为注入词，不与用户自己的 InjectPrompt
	// 叠加 —— 内置提示词是运营调好的成品，堆两份只会互相打架。
	PresetId int `json:"preset_id" gorm:"default:0"`

	// DebugCapture 调试模式：开启后把本次请求的原始体、改写后发往上游的体、
	// 以及上游返回体存进 wild_monkey_captures，供用户自己在面板里核对。
	//
	// 默认关闭 —— 抓包会额外占数据库存储，并且把用户自己的 prompt 内容落库，
	// 应该由用户在明确需要排查时才打开。
	DebugCapture bool `json:"debug_capture" gorm:"default:false"`

	// AllowPrivateUpstream 允许指向内网上游（默认否，防 SSRF）
	AllowPrivateUpstream bool  `json:"allow_private_upstream" gorm:"default:false"`
	Enabled              bool  `json:"enabled" gorm:"default:true"`
	Requests             int64 `json:"requests" gorm:"bigint;default:0"`
	TrafficIn            int64 `json:"traffic_in" gorm:"bigint;default:0"`
	TrafficOut           int64 `json:"traffic_out" gorm:"bigint;default:0"`
	QuotaConsumed        int64 `json:"quota_consumed" gorm:"bigint;default:0"`
	LastUsedAt           int64 `json:"last_used_at" gorm:"bigint;default:0"`
	CreatedAt            int64 `json:"created_at" gorm:"bigint;index"`
	UpdatedAt            int64 `json:"updated_at" gorm:"bigint;default:0"`
}

// WildMonkeyUsage 一次调用的计费明细（按次记账，便于用户自查与争议核对）。
type WildMonkeyUsage struct {
	Id          int    `json:"id" gorm:"primaryKey;autoIncrement"`
	UserId      int    `json:"user_id" gorm:"index;not null"`
	ChannelId   int    `json:"channel_id" gorm:"index;not null"`
	RequestId   string `json:"request_id" gorm:"type:varchar(64);index"`
	BytesIn     int64  `json:"bytes_in" gorm:"bigint;default:0"`
	BytesOut    int64  `json:"bytes_out" gorm:"bigint;default:0"`
	Quota       int64  `json:"quota" gorm:"bigint;default:0"`
	PreConsumed int64  `json:"pre_consumed" gorm:"bigint;default:0"`
	Status      string `json:"status" gorm:"type:varchar(24)"`
	// Error 失败原因。上游错误串常带整段响应，512 会把真因截掉，放宽到 1024。
	Error     string `json:"error" gorm:"type:varchar(1024)"`
	CreatedAt int64  `json:"created_at" gorm:"bigint;index"`
}

// ---------------------------------------------------------------------------
// 错误
// ---------------------------------------------------------------------------
var (
	ErrWildMonkeySpaceNotFound   = errors.New("野生猴子空间不存在")
	ErrWildMonkeyChannelNotFound = errors.New("渠道不存在")
	ErrWildMonkeyChannelCap      = errors.New("已达到渠道数量上限")
	ErrWildMonkeyQuotaNotEnough  = errors.New("余额不足")
	ErrWildMonkeyUpstreamPrivate = errors.New("出于安全策略，上游不能指向内网/本机地址")
	ErrWildMonkeyUpstreamInvalid = errors.New("上游地址不合法")
)

// ---------------------------------------------------------------------------
// 定价
// ---------------------------------------------------------------------------

// WildMonkeyPricePerGB 每 1GB（1024^3 字节）上下行合计流量对应的 quota。
// 默认 ¥1/GB —— 站内 500000 quota = ¥1，所以 1GB = 500000 quota。
var WildMonkeyPricePerGB int64 = 500000

// WildMonkeyPricePerGBOptionKey 允许管理员在系统设置里调整单价。
const WildMonkeyPricePerGBOptionKey = "WildMonkeyPricePerGB"

// WildMonkeyPreConsumeBytes 预扣额度对应的字节数。
// 预扣只是一次「先冻结」的估算，实际按真实字节结算多退少补。
const WildMonkeyPreConsumeBytes int64 = 1 << 20 // 1MB

// WildMonkeyQuotaForBytes 把字节数换算成 quota（向上取整，绝不为负）。
func WildMonkeyQuotaForBytes(bytes int64) int64 {
	if bytes <= 0 {
		return 0
	}
	const gb = int64(1) << 30
	// bytes * pricePerGB / GB，用整数运算并向上取整，避免浮点误差导致少收。
	num := bytes * WildMonkeyPricePerGB
	return (num + gb - 1) / gb
}

// ---------------------------------------------------------------------------
// 空间
// ---------------------------------------------------------------------------

// wildMonkeySpaceSalt 空间密码哈希盐。与 tenant-proxy 一致的思路：
// 用固定盐 + sha256，避免明文落库。
const wildMonkeySpaceSalt = "wild-monkey-space-salt-v1"

// GetOrCreateWildMonkeySpace 取（不存在则创建）用户的野生猴子空间。
//
// 空间身份即站点账号（spec 341 修订）：不再有独立空间密码 —— 用户能登录
// 本站就等于拿到了空间访问权，重复让用户记第二份密码只会制造"两个密码
// 哪个才对"的困惑。
func GetOrCreateWildMonkeySpace(userId int) (*WildMonkeySpace, bool, error) {
	if userId <= 0 {
		return nil, false, errors.New("无效的用户 ID")
	}
	var space WildMonkeySpace
	err := DB.Where("user_id = ?", userId).First(&space).Error
	if err == nil {
		return &space, false, nil
	}
	if !errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, false, err
	}

	now := common.GetTimestamp()
	space = WildMonkeySpace{
		UserId: userId,
		// 已废弃的空间密码哈希：线上库该列是 NOT NULL 且可能没有默认值，
		// 显式写空串，避免插入失败。
		SpaceHash: "",
		CreatedAt: now,
		UpdatedAt: now,
	}
	if err := DB.Create(&space).Error; err != nil {
		// 并发下可能已被别的请求创建，重新读一次
		if e2 := DB.Where("user_id = ?", userId).First(&space).Error; e2 == nil {
			return &space, false, nil
		}
		return nil, false, err
	}
	return &space, true, nil
}

// GetWildMonkeySpace 按 userId 读空间。
func GetWildMonkeySpace(userId int) (*WildMonkeySpace, error) {
	var space WildMonkeySpace
	err := DB.Where("user_id = ?", userId).First(&space).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrWildMonkeySpaceNotFound
	}
	if err != nil {
		return nil, err
	}
	return &space, nil
}

// ---------------------------------------------------------------------------
// 渠道
// ---------------------------------------------------------------------------

// ValidateWildMonkeyUpstream 校验上游地址，返回规范化后的地址。
// 与 tenant-proxy 相同的规则：纯根域名自动补 /v1。
func ValidateWildMonkeyUpstream(raw string) (string, error) {
	u := strings.TrimSpace(raw)
	u = strings.TrimRight(u, "/")
	if u == "" {
		return "", ErrWildMonkeyUpstreamInvalid
	}
	parsed, err := url.Parse(u)
	if err != nil {
		return "", ErrWildMonkeyUpstreamInvalid
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return "", fmt.Errorf("%w：必须以 http:// 或 https:// 开头", ErrWildMonkeyUpstreamInvalid)
	}
	if parsed.Host == "" {
		return "", ErrWildMonkeyUpstreamInvalid
	}
	// 路径为空时补 /v1（OpenAI 兼容网关的真实端点在 /v1/...）
	if parsed.Path == "" || parsed.Path == "/" {
		u = strings.TrimRight(u, "/") + "/v1"
	}
	return u, nil
}

// IsWildMonkeyPrivateHost 判断 host 是否解析到私有/环回/链路本地地址。
func IsWildMonkeyPrivateHost(host string) bool {
	ips, err := net.LookupIP(host)
	if err != nil {
		return false
	}
	for _, ip := range ips {
		if ip.IsPrivate() || ip.IsLoopback() || ip.IsLinkLocalUnicast() ||
			ip.IsLinkLocalMulticast() || ip.IsUnspecified() || ip.IsMulticast() {
			return true
		}
	}
	return false
}

// ListWildMonkeyChannels 列出用户的全部渠道。
func ListWildMonkeyChannels(userId int) ([]WildMonkeyChannel, error) {
	var list []WildMonkeyChannel
	err := DB.Where("user_id = ?", userId).Order("id desc").Find(&list).Error
	return list, err
}

// CountWildMonkeyChannels 统计用户渠道数。
func CountWildMonkeyChannels(userId int) (int64, error) {
	var n int64
	err := DB.Model(&WildMonkeyChannel{}).Where("user_id = ?", userId).Count(&n).Error
	return n, err
}

// GetWildMonkeyChannel 读单个渠道（按 userId 限定，防越权）。
func GetWildMonkeyChannel(userId, channelId int) (*WildMonkeyChannel, error) {
	var ch WildMonkeyChannel
	err := DB.Where("id = ? AND user_id = ?", channelId, userId).First(&ch).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrWildMonkeyChannelNotFound
	}
	if err != nil {
		return nil, err
	}
	return &ch, nil
}

// GetWildMonkeyChannelByAccessKey 按调用密钥找到渠道。
func GetWildMonkeyChannelByAccessKey(accessKey string) (*WildMonkeyChannel, error) {
	accessKey = strings.TrimSpace(accessKey)
	if accessKey == "" {
		return nil, ErrWildMonkeyChannelNotFound
	}
	sum := sha256.Sum256([]byte(accessKey))
	hash := hex.EncodeToString(sum[:])
	var ch WildMonkeyChannel
	err := DB.Where("access_key_hash = ?", hash).First(&ch).Error
	if errors.Is(err, gorm.ErrRecordNotFound) {
		return nil, ErrWildMonkeyChannelNotFound
	}
	if err != nil {
		return nil, err
	}
	return &ch, nil
}

// CreateWildMonkeyChannel 创建渠道。
func CreateWildMonkeyChannel(userId, spaceId int, name, upstream, upstreamKey, stripMode string, allowPrivate bool, injectPrompt string, injectMode string) (*WildMonkeyChannel, error) {
	count, err := CountWildMonkeyChannels(userId)
	if err != nil {
		return nil, err
	}
	if count >= WildMonkeyMaxChannelsPerUser {
		return nil, ErrWildMonkeyChannelCap
	}

	upstream, err = ValidateWildMonkeyUpstream(upstream)
	if err != nil {
		return nil, err
	}
	if !allowPrivate {
		host := parsedHost(upstream)
		if host != "" && IsWildMonkeyPrivateHost(host) {
			return nil, ErrWildMonkeyUpstreamPrivate
		}
	}

	switch stripMode {
	case WildMonkeyStripModeSecurity, WildMonkeyStripModeAllInjected, WildMonkeyStripModeNone:
	default:
		stripMode = WildMonkeyStripModeSecurity
	}

	// 注入方式（spec 352）：只认四个合法值，非法的一律当 none（不注入）。
	switch injectMode {
	case "none", "append", "separate", "replace":
	default:
		injectMode = "none"
	}

	accessKey, err := generateWildMonkeyAccessKey()
	if err != nil {
		return nil, err
	}
	accessKeySum := sha256.Sum256([]byte(accessKey))
	accessKeyHash := hex.EncodeToString(accessKeySum[:])
	accessKeyCipher, err := encryptWildMonkeySecret(accessKey)
	if err != nil {
		return nil, err
	}
	upstreamKeyCipher := ""
	if upstreamKey != "" {
		upstreamKeyCipher, err = encryptWildMonkeySecret(upstreamKey)
		if err != nil {
			return nil, err
		}
	}

	now := common.GetTimestamp()
	ch := WildMonkeyChannel{
		UserId:               userId,
		SpaceId:              spaceId,
		Name:                 name,
		Upstream:             upstream,
		UpstreamKeyCipher:    upstreamKeyCipher,
		UpstreamKeyHint:      wildMonkeyKeyHint(upstreamKey),
		AccessKeyHash:        accessKeyHash,
		AccessKeyCipher:      accessKeyCipher,
		AccessKeyPrefix:      accessKey[:len(WildMonkeyKeyPrefix)+8],
		StripMode:            stripMode,
		InjectPrompt:         injectPrompt,
		InjectMode:           injectMode,
		AllowPrivateUpstream: allowPrivate,
		Enabled:              true,
		CreatedAt:            now,
		UpdatedAt:            now,
	}
	if err := DB.Create(&ch).Error; err != nil {
		return nil, err
	}
	return &ch, nil
}

// UpdateWildMonkeyChannel 更新渠道（部分字段可选）。
func UpdateWildMonkeyChannel(userId, channelId int, fields map[string]any) (*WildMonkeyChannel, error) {
	ch, err := GetWildMonkeyChannel(userId, channelId)
	if err != nil {
		return nil, err
	}
	updates := map[string]any{"updated_at": common.GetTimestamp()}

	// 本次请求最终生效的 allow_private_upstream。
	//
	// 必须用**请求里的新值**，而不是库里旧值：用户很可能在同一次请求里
	// 同时改「上游地址」和「允许内网上游」，用旧值判断会把本该放行的更新
	// 误拒（表现为"明明勾了允许内网还是报不能指向内网"）。
	allowPrivate := ch.AllowPrivateUpstream
	if v, ok := fields["allow_private_upstream"]; ok {
		if b, ok := v.(bool); ok {
			allowPrivate = b
		}
	}

	if v, ok := fields["name"]; ok {
		if s, ok := v.(string); ok && s != "" {
			updates["name"] = s
		}
	}
	if v, ok := fields["upstream"]; ok {
		if s, ok := v.(string); ok && s != "" {
			upstream, err := ValidateWildMonkeyUpstream(s)
			if err != nil {
				return nil, err
			}
			host := parsedHost(upstream)
			if !allowPrivate && host != "" && IsWildMonkeyPrivateHost(host) {
				return nil, ErrWildMonkeyUpstreamPrivate
			}
			updates["upstream"] = upstream
		}
	}
	if v, ok := fields["upstream_key"]; ok {
		if s, ok := v.(string); ok {
			cipherText := ""
			if s != "" {
				if cipherText, err = encryptWildMonkeySecret(s); err != nil {
					return nil, err
				}
			}
			updates["upstream_key_cipher"] = cipherText
			updates["upstream_key_hint"] = wildMonkeyKeyHint(s)
		}
	}
	if v, ok := fields["strip_mode"]; ok {
		if s, ok := v.(string); ok {
			switch s {
			case WildMonkeyStripModeSecurity, WildMonkeyStripModeAllInjected, WildMonkeyStripModeNone:
				updates["strip_mode"] = s
			}
		}
	}
	if v, ok := fields["inject_prompt"]; ok {
		if s, ok := v.(string); ok {
			updates["inject_prompt"] = s
		}
	}
	if v, ok := fields["inject_mode"]; ok {
		if s, ok := v.(string); ok {
			switch s {
			case "none", "append", "separate", "replace":
				updates["inject_mode"] = s
			}
		}
	}
	if v, ok := fields["enabled"]; ok {
		if b, ok := v.(bool); ok {
			updates["enabled"] = b
		}
	}
	if v, ok := fields["allow_private_upstream"]; ok {
		if b, ok := v.(bool); ok {
			updates["allow_private_upstream"] = b
		}
	}
	if v, ok := fields["debug_capture"]; ok {
		if b, ok := v.(bool); ok {
			updates["debug_capture"] = b
		}
	}
	if v, ok := fields["preset_id"]; ok {
		switch n := v.(type) {
		case float64:
			updates["preset_id"] = int(n)
		case int:
			updates["preset_id"] = n
		}
	}

	if err := DB.Model(&WildMonkeyChannel{}).Where("id = ? AND user_id = ?", channelId, userId).
		Updates(updates).Error; err != nil {
		return nil, err
	}
	return GetWildMonkeyChannel(userId, channelId)
}

// DeleteWildMonkeyChannel 删除渠道。
func DeleteWildMonkeyChannel(userId, channelId int) error {
	res := DB.Where("id = ? AND user_id = ?", channelId, userId).Delete(&WildMonkeyChannel{})
	if res.Error != nil {
		return res.Error
	}
	if res.RowsAffected == 0 {
		return ErrWildMonkeyChannelNotFound
	}
	return nil
}

// RotateWildMonkeyAccessKey 重新生成调用密钥。
func RotateWildMonkeyAccessKey(userId, channelId int) (string, error) {
	ch, err := GetWildMonkeyChannel(userId, channelId)
	if err != nil {
		return "", err
	}
	accessKey, err := generateWildMonkeyAccessKey()
	if err != nil {
		return "", err
	}
	sum := sha256.Sum256([]byte(accessKey))
	hash := hex.EncodeToString(sum[:])
	cipherText, err := encryptWildMonkeySecret(accessKey)
	if err != nil {
		return "", err
	}
	err = DB.Model(&WildMonkeyChannel{}).Where("id = ? AND user_id = ?", channelId, userId).
		Updates(map[string]any{
			"access_key_hash":   hash,
			"access_key_cipher": cipherText,
			"access_key_prefix": accessKey[:len(WildMonkeyKeyPrefix)+8],
			"updated_at":        common.GetTimestamp(),
		}).Error
	if err != nil {
		return "", err
	}
	_ = ch
	return accessKey, nil
}

// DecryptWildMonkeyAccessKey 回读调用密钥明文（用户要复制自己的密钥）。
func DecryptWildMonkeyAccessKey(ch *WildMonkeyChannel) (string, error) {
	if ch.AccessKeyCipher == "" {
		return "", errors.New("调用密钥不可用")
	}
	return decryptWildMonkeySecret(ch.AccessKeyCipher)
}

// DecryptWildMonkeyUpstreamKey 回读上游 Key（仅代理转发时使用，绝不回前端）。
func DecryptWildMonkeyUpstreamKey(ch *WildMonkeyChannel) (string, error) {
	if ch.UpstreamKeyCipher == "" {
		return "", nil
	}
	return decryptWildMonkeySecret(ch.UpstreamKeyCipher)
}

// ---------------------------------------------------------------------------
// 用量与计费
// ---------------------------------------------------------------------------

// RecordWildMonkeyUsage 记一次调用的用量明细。
//
// 无论成功失败都会调用 —— 面板要能回答「这次请求为什么没成」，
// 只在成功路径记账等于把失败原因全部丢掉。
func RecordWildMonkeyUsage(userId, channelId int, requestId string, bytesIn, bytesOut, quota, preConsumed int64, status string, errMsg string) error {
	// 与列宽 varchar(1024) 对齐。
	if len(errMsg) > 1000 {
		errMsg = errMsg[:1000]
	}
	now := common.GetTimestamp()
	err := DB.Create(&WildMonkeyUsage{
		UserId:      userId,
		ChannelId:   channelId,
		RequestId:   requestId,
		BytesIn:     bytesIn,
		BytesOut:    bytesOut,
		Quota:       quota,
		PreConsumed: preConsumed,
		Status:      status,
		Error:       errMsg,
		CreatedAt:   now,
	}).Error
	if err != nil {
		return err
	}
	// 失败的调用同时写一条通用日志（type=5 错误，与其它错误日志统一展示）。
	//
	// 这样用户在「通用日志 → 类型 = 错误」里能直接看到注入中心的失败，
	// 不用切到注入中心面板再看一遍。写日志失败不影响请求主链路，忽略即可。
	if status != "" && status != "success" {
		content := "注入中心调用失败 · 渠道 #" + strconv.Itoa(channelId) + " · " + status
		if errMsg != "" {
			content += "：" + errMsg
		}
		if len(content) > 500 {
			content = content[:500]
		}
		username, _ := GetUsernameById(userId, false)
		_ = createLog(&Log{
			UserId:    userId,
			Username:  username,
			CreatedAt: now,
			Type:      LogTypeError,
			Content:   content,
			ChannelId: channelId,
			RequestId: requestId,
			Quota:     int(quota),
		})
	}
	return nil
}

// ListWildMonkeyUsage 列出用户最近的用量明细。
//
// 保留这个「取最近 N 条」的入口给运营看板/内部统计用；用户面板走
// ListWildMonkeyUsagePage（带分页与状态筛选）。
func ListWildMonkeyUsage(userId int, limit int) ([]WildMonkeyUsage, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	var list []WildMonkeyUsage
	err := DB.Where("user_id = ?", userId).Order("id desc").Limit(limit).Find(&list).Error
	return list, err
}

// WildMonkeyUsageQuery 用量明细的查询条件。
type WildMonkeyUsageQuery struct {
	// Page 页码，从 1 开始；<=0 时按 1 处理。
	Page int
	// PageSize 每页条数，默认 20，上限 100。
	PageSize int
	// Status 状态筛选：空 = 全部；
	//   success / failed / upstream_error / rejected 精确匹配；
	//   not_success（别名 abnormal）只取所有非 success 的记录。
	Status string
}

// WildMonkeyUsagePage 一页用量明细。
type WildMonkeyUsagePage struct {
	Items    []WildMonkeyUsage `json:"items"`
	Total    int64             `json:"total"`
	Page     int               `json:"page"`
	PageSize int               `json:"page_size"`
}

// ListWildMonkeyUsagePage 按分页与状态筛选读用量明细。
//
// 失败记录与成功记录一视同仁地落库、一视同仁地列出 —— 面板要能看到
// 「哪些请求失败了、为什么失败」，而不是只在成功里翻。
func ListWildMonkeyUsagePage(userId int, q WildMonkeyUsageQuery) (*WildMonkeyUsagePage, error) {
	page := q.Page
	if page <= 0 {
		page = 1
	}
	pageSize := q.PageSize
	if pageSize <= 0 {
		pageSize = 20
	}
	if pageSize > 100 {
		pageSize = 100
	}

	// 条件构造抽成闭包：Count 与 Find 各用一次独立的查询对象，
	// 避免 GORM 链式对象被 Count 改动后影响后续分页。
	apply := func(db *gorm.DB) *gorm.DB {
		db = db.Where("user_id = ?", userId)
		switch strings.ToLower(strings.TrimSpace(q.Status)) {
		case "success", "failed", "upstream_error", "rejected":
			db = db.Where("status = ?", strings.ToLower(strings.TrimSpace(q.Status)))
		case "not_success", "abnormal":
			db = db.Where("status <> ?", "success")
		}
		return db
	}

	var total int64
	if err := apply(DB.Model(&WildMonkeyUsage{})).Count(&total).Error; err != nil {
		return nil, err
	}

	var items []WildMonkeyUsage
	if err := apply(DB.Model(&WildMonkeyUsage{})).
		Order("id desc").Offset((page - 1) * pageSize).Limit(pageSize).
		Find(&items).Error; err != nil {
		return nil, err
	}

	return &WildMonkeyUsagePage{
		Items:    items,
		Total:    total,
		Page:     page,
		PageSize: pageSize,
	}, nil
}

// WildMonkeyUserTotals 用户在野生猴子的累计用量。
type WildMonkeyUserTotals struct {
	Requests int64 `json:"requests"`
	BytesIn  int64 `json:"bytes_in"`
	BytesOut int64 `json:"bytes_out"`
	Quota    int64 `json:"quota"`
	Channels int64 `json:"channels"`
}

// WildMonkeyUserSummary 汇总用户用量。
func WildMonkeyUserSummary(userId int) (*WildMonkeyUserTotals, error) {
	t := &WildMonkeyUserTotals{}
	var row struct {
		Requests      int64
		TrafficIn     int64
		TrafficOut    int64
		QuotaConsumed int64
		Channels      int64
	}
	err := DB.Model(&WildMonkeyChannel{}).
		Select("COALESCE(SUM(requests),0) AS requests, COALESCE(SUM(traffic_in),0) AS traffic_in, COALESCE(SUM(traffic_out),0) AS traffic_out, COALESCE(SUM(quota_consumed),0) AS quota_consumed, COUNT(*) AS channels").
		Where("user_id = ?", userId).Scan(&row).Error
	if err != nil {
		return nil, err
	}
	t.Requests = row.Requests
	t.BytesIn = row.TrafficIn
	t.BytesOut = row.TrafficOut
	t.Quota = row.QuotaConsumed
	t.Channels = row.Channels
	return t, nil
}

// UpdateWildMonkeyChannelUsage 累加渠道统计。
func UpdateWildMonkeyChannelUsage(channelId int, bytesIn, bytesOut, quota int64) error {
	return DB.Model(&WildMonkeyChannel{}).Where("id = ?", channelId).
		Updates(map[string]any{
			"requests":       gorm.Expr("requests + 1"),
			"traffic_in":     gorm.Expr("traffic_in + ?", bytesIn),
			"traffic_out":    gorm.Expr("traffic_out + ?", bytesOut),
			"quota_consumed": gorm.Expr("quota_consumed + ?", quota),
			"last_used_at":   common.GetTimestamp(),
		}).Error
}

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

func parsedHost(upstream string) string {
	u, err := url.Parse(upstream)
	if err != nil {
		return ""
	}
	return u.Hostname()
}

func wildMonkeyKeyHint(key string) string {
	if key == "" {
		return ""
	}
	if len(key) <= 4 {
		return key
	}
	return key[len(key)-4:]
}
