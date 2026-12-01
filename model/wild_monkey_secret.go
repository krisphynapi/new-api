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
	"crypto/rand"
	"encoding/base64"
	"errors"
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// 野生猴子（Wild Monkey）的密钥生成与加解密。
//
// 密钥材料分两类，威胁模型不同：
//   - **上游 Key**：是用户自己的第三方凭据，用户要能随时改回来，所以必须可回读。
//     存 AES-GCM 密文（复用 accessTokenSecretOptionKey 那把持久化密钥）。
//   - **调用密钥（wm-xxx）**：同样是用户资产（要复制给客户端用），也要可回读，
//     但同时存一份 hash 用于 O(1) 查找（比对哈希而不是解密再比对）。
//
// 为什么不用 common.CryptoSecret：它在未配置 SESSION_SECRET/CRYPTO_SECRET 时
// 会退化成每进程随机 UUID，重启后旧密文就解不开了。这里复用
// accessTokenSecretOptionKey 的持久化密钥机制。

// generateWildMonkeyAccessKey 生成一个 wm- 前缀的调用密钥。
//
// 32 字节随机（base64url 无填充 → 43 个字符），比常见的 24 字节更长，
// 抗暴力猜测能力更强；前缀让用户在日志里一眼看出这是野生猴子的 key。
func generateWildMonkeyAccessKey() (string, error) {
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", err
	}
	return WildMonkeyKeyPrefix + base64.RawURLEncoding.EncodeToString(raw), nil
}

// encryptWildMonkeySecret 用持久化 AES-GCM 密钥加密一段机密文本。
func encryptWildMonkeySecret(plain string) (string, error) {
	if plain == "" {
		return "", nil
	}
	key, err := accessTokenKey()
	if err != nil {
		return "", err
	}
	aead, err := newAccessTokenGCM(key)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, aead.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	cipherText := aead.Seal(nonce, nonce, []byte(plain), nil)
	return base64.StdEncoding.EncodeToString(cipherText), nil
}

// decryptWildMonkeySecret 解密 encryptWildMonkeySecret 产出的密文。
func decryptWildMonkeySecret(encoded string) (string, error) {
	if encoded == "" {
		return "", nil
	}
	key, err := accessTokenKey()
	if err != nil {
		return "", err
	}
	aead, err := newAccessTokenGCM(key)
	if err != nil {
		return "", err
	}
	raw, err := base64.StdEncoding.DecodeString(encoded)
	if err != nil {
		return "", errors.New("密文格式错误")
	}
	if len(raw) < aead.NonceSize() {
		return "", errors.New("密文长度不足")
	}
	nonce, cipherText := raw[:aead.NonceSize()], raw[aead.NonceSize():]
	plain, err := aead.Open(nil, nonce, cipherText, nil)
	if err != nil {
		return "", ErrAccessTokenCipherInvalid
	}
	return string(plain), nil
}

// LoadWildMonkeyPricePerGB 从 option 里读取单价；未配置时用默认值。
func LoadWildMonkeyPricePerGB() {
	raw := common.OptionMap[WildMonkeyPricePerGBOptionKey]
	if raw == "" {
		WildMonkeyPricePerGB = 500000
		return
	}
	value, err := parseIntOption(raw)
	if err != nil || value <= 0 {
		WildMonkeyPricePerGB = 500000
		return
	}
	WildMonkeyPricePerGB = value
}

// parseIntOption 解析 option 里的整数值。
func parseIntOption(raw string) (int64, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return 0, errors.New("空值")
	}
	var result int64
	for _, r := range raw {
		if r < '0' || r > '9' {
			return 0, errors.New("非数字")
		}
		result = result*10 + int64(r-'0')
	}
	return result, nil
}
