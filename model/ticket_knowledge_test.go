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
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSearchTicketKnowledgeRanksTitleAndKeywordHits(t *testing.T) {
	setupTicketTest(t)

	require.NoError(t, CreateTicketKnowledge(&TicketKnowledge{
		Title:    "额度到账时间",
		Content:  "在线充值成功后额度通常立即到账，失败请提供请求 ID。",
		Keywords: "充值,到账,余额",
		Enabled:  true,
	}))
	require.NoError(t, CreateTicketKnowledge(&TicketKnowledge{
		Title:    "接口报错排查",
		Content:  "遇到 401 请先检查密钥是否复制完整。",
		Keywords: "报错,401",
		Enabled:  true,
	}))
	require.NoError(t, CreateTicketKnowledge(&TicketKnowledge{
		Title:    "已停用的旧条目",
		Content:  "额度到账相关内容，但这条已停用。",
		Keywords: "额度,到账",
		Enabled:  false,
	}))

	results, err := SearchTicketKnowledge("额度没有到账怎么办", "", 3)
	require.NoError(t, err)
	require.Len(t, results, 1, "只应命中启用中的条目")
	assert.Equal(t, "额度到账时间", results[0].Title)
}

func TestSearchTicketKnowledgeReturnsNothingWhenNoTermMatches(t *testing.T) {
	setupTicketTest(t)

	require.NoError(t, CreateTicketKnowledge(&TicketKnowledge{
		Title:    "退款规则",
		Content:  "虚拟商品购买后不支持退款。",
		Keywords: "退款",
		Enabled:  true,
	}))

	results, err := SearchTicketKnowledge("怎么配置渠道", "", 3)
	require.NoError(t, err)
	assert.Empty(t, results, "没有关键词命中时不得硬凑答案")
}

func TestSearchTicketKnowledgeRespectsCategoryFilter(t *testing.T) {
	setupTicketTest(t)

	require.NoError(t, CreateTicketKnowledge(&TicketKnowledge{
		Title:    "计费相关条目",
		Content:  "计费说明内容。",
		Keywords: "计费",
		Category: TicketCategoryBilling,
		Enabled:  true,
	}))
	require.NoError(t, CreateTicketKnowledge(&TicketKnowledge{
		Title:    "账号相关条目",
		Content:  "账号说明内容。",
		Keywords: "账号",
		Category: TicketCategoryAccount,
		Enabled:  true,
	}))

	results, err := SearchTicketKnowledge("计费或账号问题", TicketCategoryBilling, 5)
	require.NoError(t, err)
	require.Len(t, results, 1)
	assert.Equal(t, "计费相关条目", results[0].Title)
}

func TestSearchTicketKnowledgeCountsHits(t *testing.T) {
	setupTicketTest(t)

	require.NoError(t, CreateTicketKnowledge(&TicketKnowledge{
		Title:    "额度说明",
		Content:  "额度相关内容。",
		Keywords: "额度",
		Enabled:  true,
	}))

	_, err := SearchTicketKnowledge("额度", "", 3)
	require.NoError(t, err)

	entry, err := GetTicketKnowledge(1)
	require.NoError(t, err)
	assert.Equal(t, 1, entry.HitCount, "命中次数应累加，便于后台判断常用条目")
}

func TestUpdateAndDeleteTicketKnowledge(t *testing.T) {
	setupTicketTest(t)

	require.NoError(t, CreateTicketKnowledge(&TicketKnowledge{
		Title:    "旧标题",
		Content:  "旧内容",
		Keywords: "旧",
		Enabled:  true,
	}))

	updated, err := UpdateTicketKnowledge(1, "新标题", "新内容", "新关键词", TicketCategoryOther, false)
	require.NoError(t, err)
	assert.Equal(t, "新标题", updated.Title)
	assert.False(t, updated.Enabled)

	_, err = UpdateTicketKnowledge(999, "标题", "内容", "", "", true)
	assert.ErrorIs(t, err, ErrKnowledgeNotFound)

	require.NoError(t, DeleteTicketKnowledge(1))
	err = DeleteTicketKnowledge(1)
	assert.ErrorIs(t, err, ErrKnowledgeNotFound)
}
