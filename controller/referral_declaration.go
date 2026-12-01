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

	"github.com/QuantumNous/new-api/common"

	"github.com/gin-gonic/gin"
)

// referralDeclarationOptionKey 是推荐声明的 option key。
const referralDeclarationOptionKey = "referral_declaration"

// GetReferralDeclaration 只返回推荐声明这一条配置。
//
// 管理端「推荐声明」页原先调用 GET /api/option/ 拉取全部 option（上百条，
// 其中含体量较大的 JSON 配置），首屏要等整包返回后才结束 Loading。
// 这里直接读内存里的 OptionMap，响应只有几百字节。
func GetReferralDeclaration(c *gin.Context) {
	common.OptionMapRWMutex.RLock()
	value := common.OptionMap[referralDeclarationOptionKey]
	common.OptionMapRWMutex.RUnlock()

	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data": gin.H{
			"key":   referralDeclarationOptionKey,
			"value": value,
		},
	})
}
