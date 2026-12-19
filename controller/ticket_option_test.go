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
package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/ticket_setting"
)

// configureTicketBotOptions 写入一组工单机器人 option，返回恢复函数。
func configureTicketBotOptions(t *testing.T, options map[string]string) {
	t.Helper()
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = make(map[string]string)
	}
	previous := make(map[string]string, len(options))
	for key, value := range options {
		previous[key] = common.OptionMap[key]
		common.OptionMap[key] = value
	}
	common.OptionMapRWMutex.Unlock()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		for key, value := range previous {
			if value == "" {
				delete(common.OptionMap, key)
				continue
			}
			common.OptionMap[key] = value
		}
		common.OptionMapRWMutex.Unlock()
	})
}

// TestTicketBotOptionsNeverReturnAPIKey 验证机器人密钥不会随 option 列表回显，
// 但会给出「是否已配置」的只读标志，前端据此区分未配置与已配置不回显。
func TestTicketBotOptionsNeverReturnAPIKey(t *testing.T) {
	configureTicketBotOptions(t, map[string]string{
		ticket_setting.APIKeyOptionKey: "private-bot-credential",
	})

	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Set("role", common.RoleRootUser)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/option/", nil)
	GetOptions(context)

	require.Equal(t, http.StatusOK, response.Code)
	assert.NotContains(t, response.Body.String(), "private-bot-credential")
	assert.Contains(t, response.Body.String(), `"key":"`+ticket_setting.ApiKeyConfiguredOptionKey+`","value":"true"`)
}

// TestTicketBotAPIKeyConfiguredFlagReflectsEmptyValue 验证未配置密钥时标志为 false。
func TestTicketBotAPIKeyConfiguredFlagReflectsEmptyValue(t *testing.T) {
	configureTicketBotOptions(t, map[string]string{
		ticket_setting.APIKeyOptionKey: "",
	})

	response := httptest.NewRecorder()
	context, _ := gin.CreateTestContext(response)
	context.Set("role", common.RoleRootUser)
	context.Request = httptest.NewRequest(http.MethodGet, "/api/option/", nil)
	GetOptions(context)

	require.Equal(t, http.StatusOK, response.Code)
	assert.Contains(t, response.Body.String(), `"key":"`+ticket_setting.ApiKeyConfiguredOptionKey+`","value":"false"`)
}

// TestTicketBotAPIKeyConfiguredFlagIsReadOnly 验证标志位不能被前端写入，
// 否则页面可以谎报「已配置」而实际没有密钥。
func TestTicketBotAPIKeyConfiguredFlagIsReadOnly(t *testing.T) {
	err := model.UpdateOption(ticket_setting.ApiKeyConfiguredOptionKey, "true")
	require.Error(t, err)
	assert.Contains(t, err.Error(), "read-only")
}
