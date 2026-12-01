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
	"testing"

	"github.com/stretchr/testify/assert"

	"github.com/QuantumNous/new-api/common"
)

func TestIsDisposableEmailBlocksKnownDomains(t *testing.T) {
	cases := []string{
		"10410001@yopmail.net",
		"foo@YOPMAIL.COM",
		"abc@mailinator.com",
		"abc@sub.mailinator.com",
		"abc@10minutemail.com",
		"abc@guerrillamail.com",
	}
	for _, email := range cases {
		assert.True(t, IsDisposableEmail(email), email)
	}
}

func TestIsDisposableEmailAllowsNormalDomains(t *testing.T) {
	cases := []string{
		"user@qq.com",
		"user@163.com",
		"user@gmail.com",
		"user@yopmail.com.cn", // 相似但不等于黑名单域名，不能误伤
		"not-an-email",
		"",
	}
	for _, email := range cases {
		assert.False(t, IsDisposableEmail(email), email)
	}
}

func TestIsDisposableEmailRespectsDisabledSwitch(t *testing.T) {
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = map[string]string{}
	}
	previous, had := common.OptionMap["DisposableEmailEnabled"]
	common.OptionMap["DisposableEmailEnabled"] = "false"
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		if had {
			common.OptionMap["DisposableEmailEnabled"] = previous
		} else {
			delete(common.OptionMap, "DisposableEmailEnabled")
		}
		common.OptionMapRWMutex.Unlock()
	})
	assert.False(t, IsDisposableEmail("abc@yopmail.com"))
}
