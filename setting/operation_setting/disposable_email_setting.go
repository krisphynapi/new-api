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
package operation_setting

import (
	"strings"

	"github.com/QuantumNous/new-api/common"
)

// DisposableEmailSetting 一次性邮箱域名黑名单（spec 330）。
//
// 与「邮箱白名单」互补：白名单是「只允许这些」，黑名单是「明确拒绝这些」。
// 用两个扁平 option 保存，复用系统设置页现有的表单提交机制：
//   - DisposableEmailEnabled：总开关
//   - DisposableEmailDomains：逗号分隔的域名列表
var defaultDisposableDomains = []string{
	"yopmail.com", "yopmail.net", "yopmail.fr",
	"mailinator.com", "tempmail.com", "10minutemail.com",
	"guerrillamail.com", "guerrillamail.net", "trashmail.com",
	"throwawaymail.com", "dispostable.com", "mailnesia.com",
	"temp-mail.org", "getnada.com", "mohmal.com",
}

// GetDisposableEmailDomains 返回当前生效的黑名单域名（小写、去空白）。
func GetDisposableEmailDomains() []string {
	common.OptionMapRWMutex.RLock()
	enabledRaw := common.OptionMap["DisposableEmailEnabled"]
	raw := common.OptionMap["DisposableEmailDomains"]
	common.OptionMapRWMutex.RUnlock()
	if enabledRaw != "" && enabledRaw != "true" {
		return nil
	}
	if strings.TrimSpace(raw) == "" {
		raw = strings.Join(defaultDisposableDomains, ",")
	}
	result := make([]string, 0)
	for _, item := range strings.Split(raw, ",") {
		if domain := strings.ToLower(strings.TrimSpace(item)); domain != "" {
			result = append(result, domain)
		}
	}
	return result
}

// IsDisposableEmail 判断邮箱域名是否属于一次性邮箱（大小写不敏感，支持子域名）。
func IsDisposableEmail(email string) bool {
	domains := GetDisposableEmailDomains()
	if len(domains) == 0 {
		return false
	}
	email = strings.ToLower(strings.TrimSpace(email))
	at := strings.LastIndex(email, "@")
	if at < 0 || at == len(email)-1 {
		return false
	}
	domain := email[at+1:]
	for _, blocked := range domains {
		if domain == blocked || strings.HasSuffix(domain, "."+blocked) {
			return true
		}
	}
	return false
}
