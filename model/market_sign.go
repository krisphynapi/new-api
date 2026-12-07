/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful, but
WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
package model

// 发货文件的签名下载。
//
// 文件放在 /data/market-files/，HTTP 层没有直读路由；唯一入口是
// GET /api/market/download?order=&item=&user=&exp=&sig=
// 校验顺序：未过期 → HMAC 常量时间比对 → 订单归属 → 明细未撤销 → 流式返回。
//
// 密钥复用 accessTokenKey()：它是一次生成、持久化的 32 字节随机值，
// 重启不会变（common.CryptoSecret 会变，用它会让所有历史链接在重启后失效）。

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"time"
)

func marketDownloadMAC(orderId, itemId, userId int, exp int64) string {
	key, err := accessTokenKey()
	if err != nil || len(key) == 0 {
		return ""
	}
	m := hmac.New(sha256.New, key)
	fmt.Fprintf(m, "market:%d:%d:%d:%d", orderId, itemId, userId, exp)
	return hex.EncodeToString(m.Sum(nil))
}

// SignMarketDownload 生成带过期时间的下载签名。
func SignMarketDownload(orderId, itemId, userId int, ttl time.Duration) (sig string, exp int64) {
	exp = time.Now().Add(ttl).Unix()
	return marketDownloadMAC(orderId, itemId, userId, exp), exp
}

// VerifyMarketDownload 常量时间比对 + 过期判断。签名空串一律判失败。
func VerifyMarketDownload(orderId, itemId, userId int, exp int64, sig string) bool {
	if sig == "" || exp <= time.Now().Unix() {
		return false
	}
	want := marketDownloadMAC(orderId, itemId, userId, exp)
	if want == "" {
		return false
	}
	return hmac.Equal([]byte(want), []byte(sig))
}
