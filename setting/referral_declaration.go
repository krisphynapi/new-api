package setting

import (
	"encoding/json"
	"errors"
	"regexp"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// ReferralDeclarationOptionKey 推荐计划合规声明（spec 192）。
//
// 结构：`{"en": "...", "zh": "...", ...}`，按语言分别配置。
// 兼容旧数据：库里存的如果是纯字符串，则视为所有语言通用。
const ReferralDeclarationOptionKey = "referral_declaration"

// ReferralDeclarationFallback 内置兜底文案（英文），管理员完全没配时使用。
const ReferralDeclarationFallback = "I declare that I will not create fake accounts (multi-accounting), invite inactive users, or engage in any activity aimed at abusing or farming quota. I understand that violating these terms may lead to quota clawback, account pre-deletion, or permanent account termination."

// ReferralDeclarationUniversalKey 通用文案的键：配了它就没有语言差异。
const ReferralDeclarationUniversalKey = "*"

// ReferralDeclarationLanguages 管理页展示的语言列表（与前端 i18n 对齐）。
var ReferralDeclarationLanguages = []string{
	"en", "zh", "zh-TW", "ja", "fr", "ru", "vi",
}

var referralLanguagePattern = regexp.MustCompile(`^[A-Za-z*-]{2,12}$`)

// GetReferralDeclaration 返回 语言 → 文案 的映射。
//
// 注意：内部会读 OptionMap 的读锁。若调用方已经持有
// common.OptionMapRWMutex（例如 /api/status 全程持锁），请改用
// ParseReferralDeclaration(common.OptionMap[...]) 直接解析，
// 避免 RWMutex 递归读锁在有写者等待时被饿死。
func GetReferralDeclaration() map[string]string {
	raw := ""
	common.OptionMapRWMutex.RLock()
	if common.OptionMap != nil {
		raw = strings.TrimSpace(common.OptionMap[ReferralDeclarationOptionKey])
	}
	common.OptionMapRWMutex.RUnlock()
	return ParseReferralDeclaration(raw)
}

// ParseReferralDeclaration 解析声明配置，兼容纯文本旧值。
func ParseReferralDeclaration(raw string) map[string]string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return map[string]string{}
	}
	if strings.HasPrefix(raw, "{") {
		var parsed map[string]string
		if err := json.Unmarshal([]byte(raw), &parsed); err == nil {
			out := make(map[string]string, len(parsed))
			for lang, text := range parsed {
				key := strings.TrimSpace(lang)
				if key == "" {
					continue
				}
				out[key] = strings.TrimSpace(text)
			}
			return out
		}
		common.SysError("failed to parse " + ReferralDeclarationOptionKey + ", falling back to plain text")
	}
	// 旧值：一段纯文本，当作所有语言通用。
	return map[string]string{ReferralDeclarationUniversalKey: raw}
}

// CheckReferralDeclarationJSON 校验并规范化声明配置。
func CheckReferralDeclarationJSON(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "{}", nil
	}
	if !strings.HasPrefix(trimmed, "{") {
		// 允许管理员直接贴一段纯文本，按通用语言保存。
		return encodeReferralDeclaration(map[string]string{
			ReferralDeclarationUniversalKey: trimmed,
		})
	}
	var parsed map[string]string
	if err := json.Unmarshal([]byte(trimmed), &parsed); err != nil {
		return "", errors.New("推荐声明格式不正确")
	}
	out := make(map[string]string, len(parsed))
	for lang, text := range parsed {
		key := strings.TrimSpace(lang)
		if key == "" {
			return "", errors.New("语言代码不能为空")
		}
		if !referralLanguagePattern.MatchString(key) {
			return "", errors.New("语言代码不合法：" + key)
		}
		text = strings.TrimSpace(text)
		if len(text) > 8000 {
			return "", errors.New("声明内容过长（最多 8000 字符）：" + key)
		}
		if text == "" {
			continue
		}
		out[key] = text
	}
	return encodeReferralDeclaration(out)
}

func encodeReferralDeclaration(values map[string]string) (string, error) {
	encoded, err := json.Marshal(values)
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}

// ResolveReferralDeclaration 按语言挑文案：目标语言 → 基础语言 → 英文 → 通用 → 内置兜底。
func ResolveReferralDeclaration(declaration map[string]string, lang string) string {
	if len(declaration) == 0 {
		return ReferralDeclarationFallback
	}
	candidates := []string{}
	normalized := normalizeReferralLang(lang)
	candidates = append(candidates, normalized)
	if base, ok := splitLang(normalized); ok {
		candidates = append(candidates, base)
	}
	candidates = append(candidates, "en", ReferralDeclarationUniversalKey)

	for _, key := range candidates {
		if text := strings.TrimSpace(declaration[key]); text != "" {
			return text
		}
	}
	// 兜底：任意一条非空文案都比内置英文更贴近管理员意图。
	for _, text := range declaration {
		if strings.TrimSpace(text) != "" {
			return text
		}
	}
	return ReferralDeclarationFallback
}

func normalizeReferralLang(lang string) string {
	lang = strings.TrimSpace(strings.ReplaceAll(lang, "_", "-"))
	if lang == "" {
		return "en"
	}
	parts := strings.Split(lang, "-")
	if len(parts) == 1 {
		return strings.ToLower(parts[0])
	}
	// zh-tw / zh-hk 保留地区（繁体），其余只取基础语言。
	lower := strings.ToLower(parts[0])
	region := strings.ToUpper(parts[1])
	if lower == "zh" {
		switch region {
		case "TW", "HK", "MO", "HANT":
			return "zh-TW"
		default:
			return "zh"
		}
	}
	return lower
}

func splitLang(lang string) (string, bool) {
	if i := strings.Index(lang, "-"); i > 0 {
		return lang[:i], true
	}
	return lang, false
}
