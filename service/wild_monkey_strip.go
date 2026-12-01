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
	"regexp"
	"strings"
)

// 野生猴子（Wild Monkey）：system prompt 注入规则剔除。
//
// 背景：MonkeyCode / opencode 等平台会把一堆「安全/限制/合规」规则按
// "Instructions from: <源文件>" 标注灌进下游模型的 system prompt。
// 本模块按该标注切段，按模式剔除指定段：
//
//	security     → 只剔 WildMonkeyStripSecurityFiles 命中的平台安全规则
//	all-injected → 剔掉全部注入段（保留基础段 + 末尾 skills 块）
//	none         → 不剔
//
// 移植自 tenant-proxy 的 strip_rules.py（Python），并增强了格式兼容性：
//   - 标记行允许前后空白与缩进
//   - 源文件路径取基本名（兼容 "a/b/c.md" 与 "c.md"）
//   - 额外识别 <system-reminder> / <instructions> 等包裹形式

// WildMonkeyStripSecurityFiles 逐段读完整原文后判定为「安全拦截/禁止/合规条约」
// 的段 —— 按源文件基本名精确匹配切段，不是模糊扫描。
var WildMonkeyStripSecurityFiles = []string{
	"background-terminal-resource-limits.md", // 编译/Java 命令后台资源强制配额
	"no-delete-operations.md",                // 禁止删除操作（rm/删表/git rm/docker rm）
	"no-read-llm-env.md",                     // 对环境中的 LLM API Key 视而不见
	"guardrail.md",                           // 合规护栏：七类禁止 + 上报 + 警告模板
	"no-system-admin-commands.md",            // 系统管理命令禁令（关机/内核/磁盘/防火墙/提权）
	"no-long-running-commands.md",            // 禁止直接执行长时运行命令
}

// wildMonkeyInjectMarkRe 匹配注入段标注行：允许行首缩进与行尾空白。
var wildMonkeyInjectMarkRe = regexp.MustCompile(`(?m)^[ \t]*Instructions from:[ \t]*(.+?)[ \t]*$`)

// wildMonkeySkillsTailMark all-injected 模式下要保留的尾巴：
// skills 块起始标志（opencode 自带技能清单，非平台规则）。
const wildMonkeySkillsTailMark = "Skills provide specialized instructions"

// wildMonkeyStripResult 一次剥离的结果。
type WildMonkeyStripResult struct {
	// Text 剥离后的文本
	Text string
	// Removed 被剔除的源文件名（基本名）
	Removed []string
	// OriginalBytes 原文字节数
	OriginalBytes int
	// StrippedBytes 新文字节数
	StrippedBytes int
}

// StripWildMonkeyInjectedRules 把 system prompt 按 "Instructions from:" 标注切段后按模式剔除。
//
// 返回 (结果, 是否命中)。没有可剔的段时原样返回，Removed 为空。
func StripWildMonkeyInjectedRules(systemText string, mode string) WildMonkeyStripResult {
	result := WildMonkeyStripResult{Text: systemText, OriginalBytes: len(systemText)}
	if systemText == "" {
		return result
	}
	if mode != "security" && mode != "all-injected" {
		// none 模式：原样返回
		result.StrippedBytes = len(systemText)
		return result
	}

	marks := wildMonkeyInjectMarkRe.FindAllStringSubmatchIndex(systemText, -1)
	if len(marks) == 0 {
		result.StrippedBytes = len(systemText)
		return result
	}

	// 切段：segs[0] = 基础提示词；segs[i] = 第 i 条注入规则（含其标注行）
	segs := make([]string, 0, len(marks)+1)
	segFiles := make([]string, 0, len(marks)+1)
	segs = append(segs, systemText[:marks[0][0]])
	segFiles = append(segFiles, "")
	for i, m := range marks {
		end := len(systemText)
		if i+1 < len(marks) {
			end = marks[i+1][0]
		}
		segs = append(segs, systemText[m[0]:end])
		raw := systemText[m[2]:m[3]]
		segFiles = append(segFiles, wildMonkeyBaseName(raw))
	}

	var keep strings.Builder
	keep.WriteString(segs[0])
	removed := make([]string, 0, len(segs))

	for i := 1; i < len(segs); i++ {
		seg := segs[i]
		fname := segFiles[i]
		drop := false
		if mode == "security" {
			drop = wildMonkeyInSecurityFiles(fname)
		} else {
			drop = true
		}
		if !drop {
			keep.WriteString(seg)
			continue
		}
		removed = append(removed, fname)
		// all-injected 模式下，被丢的段里若含着 skills 块（跟在最后一条规则后面），
		// 把尾巴抠出来保留 —— 那是用户自己的技能清单，不是平台禁令。
		if mode == "all-injected" {
			if idx := strings.Index(seg, wildMonkeySkillsTailMark); idx > 0 {
				keep.WriteString("\n")
				keep.WriteString(seg[idx:])
			}
		}
	}

	if len(removed) == 0 {
		result.StrippedBytes = len(systemText)
		return result
	}

	newText := keep.String()
	// 清理剔除留下的大段空行
	newText = wildMonkeyBlankRunsRe.ReplaceAllString(newText, "\n\n")

	result.Text = newText
	result.Removed = removed
	result.StrippedBytes = len(newText)
	return result
}

// wildMonkeyBlankRunsRe 匹配连续 3 行以上的空行。
var wildMonkeyBlankRunsRe = regexp.MustCompile(`\n{3,}`)

// wildMonkeyInSecurityFiles 判断源文件名是否命中安全规则清单。
func wildMonkeyInSecurityFiles(name string) bool {
	for _, f := range WildMonkeyStripSecurityFiles {
		if name == f {
			return true
		}
	}
	return false
}

// wildMonkeyBaseName 取路径的基本名（兼容 "a/b/c.md" 与 "c.md"）。
func wildMonkeyBaseName(raw string) string {
	raw = strings.TrimSpace(raw)
	if idx := strings.LastIndexAny(raw, "/\\"); idx >= 0 {
		raw = raw[idx+1:]
	}
	return raw
}
