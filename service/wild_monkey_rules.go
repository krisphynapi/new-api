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
package service

import (
	"encoding/json"
	"fmt"
	"strconv"
	"strings"

	"github.com/QuantumNous/new-api/model"
)

// 注入中心：请求级参数映射引擎。
//
// 规则作用在**整个请求体 JSON** 上（不限于 messages），按 sort 从小到大
// 顺序执行，后一条看到的是前一条改完的结果。
//
// 执行顺序（整体）：
//
//	strip_mode 剥离 → 逐条执行参数映射 → 注入
//
// 路径语法：
//
//	temperature              顶层字段
//	messages[0].content      数组下标
//	messages[*].content      数组全部元素

// rulePathToken 路径的一段。
type rulePathToken struct {
	// Kind: "key" 字段名 / "index" 固定下标 / "wildcard" 数组通配
	Kind  string
	Key   string
	Index int
}

const (
	ruleTokenKey      = "key"
	ruleTokenIndex    = "index"
	ruleTokenWildcard = "wildcard"
)

// ParseWildMonkeyRulePath 把 "messages[*].content" 解析成 token 列表。
func ParseWildMonkeyRulePath(path string) ([]rulePathToken, error) {
	path = strings.TrimSpace(path)
	if path == "" {
		return nil, fmt.Errorf("路径不能为空")
	}
	tokens := make([]rulePathToken, 0, 8)
	i := 0
	for i < len(path) {
		switch path[i] {
		case '.':
			i++
			continue
		case '[':
			end := strings.IndexByte(path[i:], ']')
			if end < 0 {
				return nil, fmt.Errorf("路径 %q 的方括号没有闭合", path)
			}
			inner := strings.TrimSpace(path[i+1 : i+end])
			if inner == "*" {
				tokens = append(tokens, rulePathToken{Kind: ruleTokenWildcard})
			} else {
				idx, err := strconv.Atoi(inner)
				if err != nil || idx < 0 {
					return nil, fmt.Errorf("路径 %q 里的下标 %q 不合法", path, inner)
				}
				tokens = append(tokens, rulePathToken{Kind: ruleTokenIndex, Index: idx})
			}
			i += end + 1
		default:
			start := i
			for i < len(path) && path[i] != '.' && path[i] != '[' {
				i++
			}
			key := strings.TrimSpace(path[start:i])
			if key == "" {
				return nil, fmt.Errorf("路径 %q 里有空的字段名", path)
			}
			tokens = append(tokens, rulePathToken{Kind: ruleTokenKey, Key: key})
		}
	}
	if len(tokens) == 0 {
		return nil, fmt.Errorf("路径 %q 无法解析", path)
	}
	return tokens, nil
}

// WildMonkeyRuleApplyResult 一次规则应用的结果。
type WildMonkeyRuleApplyResult struct {
	Applied int      `json:"applied"`
	Skipped int      `json:"skipped"`
	Errors  []string `json:"errors,omitempty"`
}

// ApplyWildMonkeyRules 依次执行规则链，原地修改 body。
//
// 单条规则失败不中断整条链 —— 用户配错一条路径不应该让其它规则也不生效；
// 失败原因收集起来回给前端，让他自己改。
func ApplyWildMonkeyRules(body map[string]any, rules []*model.WildMonkeyRule) WildMonkeyRuleApplyResult {
	result := WildMonkeyRuleApplyResult{}
	if len(rules) == 0 || body == nil {
		return result
	}
	for _, rule := range rules {
		if rule == nil || !rule.Enabled {
			result.Skipped++
			continue
		}
		tokens, err := ParseWildMonkeyRulePath(rule.Path)
		if err != nil {
			result.Errors = append(result.Errors, fmt.Sprintf("规则 #%d：%v", rule.Id, err))
			continue
		}
		n, err := applyRuleTokens(body, tokens, rule.Op, rule.Value)
		if err != nil {
			result.Errors = append(result.Errors, fmt.Sprintf("规则 #%d（%s）：%v", rule.Id, rule.Path, err))
			continue
		}
		result.Applied += n
	}
	return result
}

// applyRuleTokens 在 container 上按 tokens 执行操作，返回实际改动的节点数。
func applyRuleTokens(container any, tokens []rulePathToken, op, value string) (int, error) {
	if len(tokens) == 0 {
		return 0, fmt.Errorf("路径为空")
	}
	tok := tokens[0]

	switch tok.Kind {
	case ruleTokenWildcard:
		list, ok := container.([]any)
		if !ok {
			return 0, fmt.Errorf("路径里的 [*] 要求当前节点是数组")
		}
		if len(tokens) == 1 {
			return 0, fmt.Errorf("[*] 不能作为路径的最后一段")
		}
		total := 0
		for _, elem := range list {
			n, err := applyRuleTokens(elem, tokens[1:], op, value)
			if err != nil {
				continue // 某个元素不匹配就跳过，不影响其它元素
			}
			total += n
		}
		if total == 0 {
			return 0, fmt.Errorf("没有任何元素匹配 %s", formatRuleTokens(tokens))
		}
		return total, nil

	case ruleTokenIndex:
		list, ok := container.([]any)
		if !ok {
			return 0, fmt.Errorf("路径里的 [%d] 要求当前节点是数组", tok.Index)
		}
		if tok.Index >= len(list) {
			return 0, fmt.Errorf("下标 %d 越界（数组长度 %d）", tok.Index, len(list))
		}
		if len(tokens) == 1 {
			newElem, err := applyRuleOpOnValue(list[tok.Index], op, value, true)
			if err != nil {
				return 0, err
			}
			list[tok.Index] = newElem
			return 1, nil
		}
		return applyRuleTokens(list[tok.Index], tokens[1:], op, value)

	default: // key
		m, ok := container.(map[string]any)
		if !ok {
			return 0, fmt.Errorf("字段 %q 的父节点不是对象", tok.Key)
		}
		if len(tokens) == 1 {
			return applyRuleOpOnObjectKey(m, tok.Key, op, value)
		}
		child, exists := m[tok.Key]
		if !exists || child == nil {
			// set 允许一路补建中间对象；其它操作要求路径已存在。
			if op == model.WildMonkeyRuleSet {
				child = map[string]any{}
				m[tok.Key] = child
			} else {
				return 0, fmt.Errorf("路径 %s 不存在", formatRuleTokens(tokens))
			}
		}
		return applyRuleTokens(child, tokens[1:], op, value)
	}
}

// applyRuleOpOnObjectKey 在对象的某个字段上执行操作。
func applyRuleOpOnObjectKey(m map[string]any, key string, op, value string) (int, error) {
	switch op {
	case model.WildMonkeyRuleDelete:
		if _, ok := m[key]; !ok {
			return 0, fmt.Errorf("字段 %q 不存在", key)
		}
		delete(m, key)
		return 1, nil
	case model.WildMonkeyRuleSet, model.WildMonkeyRuleAppend, model.WildMonkeyRuleTrimReplace:
		newVal, err := applyRuleOpOnValue(m[key], op, value, false)
		if err != nil {
			return 0, err
		}
		m[key] = newVal
		return 1, nil
	default:
		return 0, fmt.Errorf("不支持的操作 %q", op)
	}
}

// applyRuleOpOnValue 对一个值执行 set / append / trim_replace，返回新值。
//
// allowCreate 表示当前节点不存在时是否允许直接创建（数组元素场景）。
func applyRuleOpOnValue(current any, op, value string, allowCreate bool) (any, error) {
	switch op {
	case model.WildMonkeyRuleSet:
		return decodeRuleValue(value), nil

	case model.WildMonkeyRuleAppend:
		switch cur := current.(type) {
		case nil:
			if !allowCreate {
				return nil, fmt.Errorf("目标字段不存在，append 无法执行")
			}
			return decodeRuleValue(value), nil
		case string:
			return cur + value, nil
		case []any:
			return append(cur, decodeRuleValue(value)), nil
		case map[string]any:
			decoded := decodeRuleValue(value)
			patch, ok := decoded.(map[string]any)
			if !ok {
				return nil, fmt.Errorf("目标是对象，append 的值必须是 JSON 对象")
			}
			for k, v := range patch {
				cur[k] = v
			}
			return cur, nil
		default:
			return nil, fmt.Errorf("类型 %T 不支持 append", current)
		}

	case model.WildMonkeyRuleTrimReplace:
		cur, ok := current.(string)
		if !ok {
			return nil, fmt.Errorf("trim_replace 只能作用于字符串")
		}
		from, to, ok := strings.Cut(value, "=>")
		if !ok {
			return nil, fmt.Errorf("trim_replace 的值必须形如「旧=>新」")
		}
		if from == "" {
			return nil, fmt.Errorf("trim_replace 的「旧」不能为空")
		}
		return strings.ReplaceAll(cur, from, to), nil

	default:
		return nil, fmt.Errorf("不支持的操作 %q", op)
	}
}

// decodeRuleValue 尝试把配置值当成 JSON 解析；不是合法 JSON 就按纯字符串处理。
//
// 这样用户想把这个字段设成数字（max_tokens: 4096）或布尔（stream: false）
// 时不必额外选类型，直接写 JSON 字面量即可；而写普通文本也不会被误解。
func decodeRuleValue(raw string) any {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	var v any
	if err := json.Unmarshal([]byte(trimmed), &v); err == nil {
		return v
	}
	return raw
}

// formatRuleTokens 把 token 列表还原成路径字符串（用于报错信息）。
func formatRuleTokens(tokens []rulePathToken) string {
	var b strings.Builder
	for i, t := range tokens {
		switch t.Kind {
		case ruleTokenKey:
			if i > 0 {
				b.WriteByte('.')
			}
			b.WriteString(t.Key)
		case ruleTokenIndex:
			b.WriteString("[" + strconv.Itoa(t.Index) + "]")
		case ruleTokenWildcard:
			b.WriteString("[*]")
		}
	}
	return b.String()
}
