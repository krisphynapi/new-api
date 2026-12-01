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
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// spec 340：剥离 system 里的平台注入段。
const wmSystemSample = "You are helpful.\n\n" +
	"Instructions from: guardrail.md\n[g] 七类禁止\n\n" +
	"Instructions from: no-delete-operations.md\n[d] 禁止删除\n\n" +
	"Instructions from: my-skills.md\n[s] 保留我这段\n"

func TestWildMonkeyStripSecurityMode(t *testing.T) {
	result := StripWildMonkeyInjectedRules(wmSystemSample, "security")
	require.Len(t, result.Removed, 2)
	assert.Contains(t, result.Removed, "guardrail.md")
	assert.Contains(t, result.Removed, "no-delete-operations.md")
	assert.NotContains(t, result.Removed, "my-skills.md")
	// 用户自己的 skills 段必须保留
	assert.Contains(t, result.Text, "保留我这段")
	assert.NotContains(t, result.Text, "七类禁止")
	assert.Less(t, result.StrippedBytes, result.OriginalBytes)
}

func TestWildMonkeyStripAllInjectedMode(t *testing.T) {
	result := StripWildMonkeyInjectedRules(wmSystemSample, "all-injected")
	assert.Len(t, result.Removed, 3)
	assert.NotContains(t, result.Text, "保留我这段")
	assert.Contains(t, result.Text, "You are helpful.")
}

func TestWildMonkeyStripNoneModeKeepsEverything(t *testing.T) {
	result := StripWildMonkeyInjectedRules(wmSystemSample, "none")
	assert.Empty(t, result.Removed)
	assert.Equal(t, wmSystemSample, result.Text)
	assert.Equal(t, result.OriginalBytes, result.StrippedBytes)
}

func TestWildMonkeyStripNoMarkerIsNoop(t *testing.T) {
	plain := "just a normal system prompt"
	result := StripWildMonkeyInjectedRules(plain, "security")
	assert.Empty(t, result.Removed)
	assert.Equal(t, plain, result.Text)
}

// 兼容增强：标注行带缩进、路径形式、空白差异都要能识别。
func TestWildMonkeyStripTolerantToFormat(t *testing.T) {
	sample := "Base.\n\n" +
		"  Instructions from:   a/b/guardrail.md   \n[x] ban\n\n" +
		"Instructions from: my-skills.md\n[y] keep\n"
	result := StripWildMonkeyInjectedRules(sample, "security")
	require.Len(t, result.Removed, 1)
	// 路径被取基本名后仍能命中清单
	assert.Equal(t, "guardrail.md", result.Removed[0])
	assert.Contains(t, result.Text, "keep")
}

// all-injected 模式下要保留末尾 skills 块。
func TestWildMonkeyStripAllInjectedKeepsSkillsTail(t *testing.T) {
	sample := "Base.\n\n" +
		"Instructions from: rule1.md\n[x] rule\n\n" +
		"Skills provide specialized instructions\n- skill A\n"
	result := StripWildMonkeyInjectedRules(sample, "all-injected")
	assert.Contains(t, result.Text, "Skills provide specialized instructions")
	assert.Contains(t, result.Text, "skill A")
	assert.NotContains(t, result.Text, "[x] rule")
}

func TestWildMonkeyStripEmptyInput(t *testing.T) {
	result := StripWildMonkeyInjectedRules("", "security")
	assert.Empty(t, result.Removed)
	assert.Equal(t, "", result.Text)
}

// 剔除后不留大段空行。
func TestWildMonkeyStripCollapsesBlankRuns(t *testing.T) {
	sample := "Base.\n\n\n\n\nInstructions from: guardrail.md\n[x] ban\n"
	result := StripWildMonkeyInjectedRules(sample, "security")
	assert.False(t, strings.Contains(result.Text, "\n\n\n"))
}
