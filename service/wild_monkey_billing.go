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
package service

import (
	"fmt"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/setting/operation_setting"
)

// 野生猴子（Wild Monkey）计费。
//
// 口径：按**上下行字节合计**收费。
//   quota = ceil(bytes * WildMonkeyPricePerGB / 1GB)
//
// 默认单价 ¥1/GB（500000 quota/GB）。用户自建上游跑 AI 流量通常很大，
// 这个价格不算便宜，但比主流中转站便宜 —— 我们的卖点是「隔离 + 不看数据」。
//
// 扣费流程（与主站 token 计费一致的预扣+结算思路）：
//  1. 预扣：请求发出前按 WildMonkeyPreConsumeBytes 冻结一小笔额度；
//     余额不足直接拒绝，不允许透支。
//  2. 结算：响应结束后按**实际**字节算真实费用，多退少补。
//     失败（上游报错/连接中断）按实际已传输字节计。

// WildMonkeyPreConsume 为一次调用预扣额度。
// 返回预扣的 quota；余额不足时返回错误（不透支）。
func WildMonkeyPreConsume(userId int, estimatedBytes int64) (int64, error) {
	if estimatedBytes <= 0 {
		estimatedBytes = model.WildMonkeyPreConsumeBytes
	}
	quota := model.WildMonkeyQuotaForBytes(estimatedBytes)
	if quota <= 0 {
		quota = 1
	}
	user, err := model.GetUserCache(userId)
	if err != nil {
		return 0, err
	}
	if user.Quota <= 0 {
		return 0, model.ErrWildMonkeyQuotaNotEnough
	}
	// 预扣不超过用户余额（余额不足时只预扣余额上限，真正的拒绝发生在扣减时）
	if quota > int64(user.Quota) {
		quota = int64(user.Quota)
	}
	if quota <= 0 {
		return 0, model.ErrWildMonkeyQuotaNotEnough
	}
	if err := model.DecreaseUserQuota(userId, int(quota), true); err != nil {
		return 0, err
	}
	return quota, nil
}

// WildMonkeySettle 结算一次调用：按实际字节算真实费用，多退少补。
//
// preConsumed 是预扣时冻结的额度；actualQuota 是按实际字节算出的费用。
//
//	delta > 0：还需要再扣（补扣）
//	delta < 0：退回多预扣的部分
func WildMonkeySettle(userId int, preConsumed int64, bytesIn, bytesOut int64) (int64, error) {
	totalBytes := bytesIn + bytesOut
	if totalBytes < 0 {
		totalBytes = 0
	}
	actualQuota := model.WildMonkeyQuotaForBytes(totalBytes)

	delta := actualQuota - preConsumed
	if delta > 0 {
		// 补扣：余额不足也要扣（本次已经消耗了真实流量），但不能扣成负数。
		if err := model.DecreaseUserQuota(userId, int(delta), true); err != nil {
			// 补扣失败（余额已不足）：按最低可扣额度处理，避免出现负余额。
			// 已发生的流量不能白跑，所以这里仍尝试扣到 0。
			user, uerr := model.GetUserCache(userId)
			if uerr == nil && user.Quota > 0 {
				_ = model.DecreaseUserQuota(userId, user.Quota, true)
			}
			return actualQuota, err
		}
		return actualQuota, nil
	}
	if delta < 0 {
		// 退回多预扣的部分
		refund := -delta
		if err := model.IncreaseUserQuota(userId, int(refund), true); err != nil {
			return actualQuota, err
		}
	}
	return actualQuota, nil
}

// WildMonkeyRefundAll 全额退回预扣（请求根本没发出去时用）。
func WildMonkeyRefundAll(userId int, preConsumed int64) error {
	if preConsumed <= 0 {
		return nil
	}
	return model.IncreaseUserQuota(userId, int(preConsumed), true)
}

// WildMonkeyPricePerGBText 展示用的单价文案。
func WildMonkeyPricePerGBText() string {
	// 500000 quota = ¥1
	price := float64(model.WildMonkeyPricePerGB) / 500000.0
	return fmt.Sprintf("¥%.2f / GB", price)
}

// WildMonkeyQuotaToCurrency 把 quota 换算成人民币数值，仅用于展示。
func WildMonkeyQuotaToCurrency(quota int64) float64 {
	return float64(quota) / 500000.0
}

// WildMonkeyQuotaDisplayType 返回站点当前的额度展示类型，
// 保证野生猴子的用量展示与主站口径一致。
func WildMonkeyQuotaDisplayType() string {
	return operation_setting.GetQuotaDisplayType()
}

var _ = common.QuotaPerUnit
