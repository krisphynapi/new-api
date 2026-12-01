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
package model

import (
	"fmt"
	"time"

	"github.com/QuantumNous/new-api/common"
)

// 模型目录与价格的周期补全任务。
//
// 站点会随时接入新渠道、带进新模型，这些模型可能既没有元数据也没有价格。
// 除了启动时补一次，这里再按周期补一次，保证新增渠道后不用手工操作。

const (
	// ModelCatalogAutofillInterval 是周期补全的间隔。
	ModelCatalogAutofillInterval = 6 * time.Hour
	// modelCatalogAutofillInitialDelay 是启动后首次补全的延迟。
	//
	// 延迟是为了让渠道缓存先就绪 —— abilities 表依赖渠道缓存，
	// 太早跑会看到空的已激活模型列表。
	modelCatalogAutofillInitialDelay = 90 * time.Second
)

// AutofillModelCatalogTask 周期性补全模型元数据。
//
// 首次执行前会等待渠道缓存就绪，之后按 ModelCatalogAutofillInterval 重复。
func AutofillModelCatalogTask() {
	time.Sleep(modelCatalogAutofillInitialDelay)
	for {
		result, err := AutofillModelCatalog()
		if err != nil {
			common.SysError("failed to autofill model catalog: " + err.Error())
		} else if result.CreatedCount > 0 || result.UpdatedCount > 0 {
			common.SysLog(fmt.Sprintf(
				"model catalog autofill: created=%d updated=%d",
				result.CreatedCount, result.UpdatedCount))
		}
		time.Sleep(ModelCatalogAutofillInterval)
	}
}

// AutofillOfficialPricingTask 周期性为未定价的模型补官方价。
func AutofillOfficialPricingTask() {
	time.Sleep(modelCatalogAutofillInitialDelay)
	for {
		AutofillOfficialPricing()
		time.Sleep(ModelCatalogAutofillInterval)
	}
}
