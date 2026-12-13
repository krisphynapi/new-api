package model

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestParseTokenProtocolRulesEmpty(t *testing.T) {
	rules, err := ParseTokenProtocolRules("")
	assert.NoError(t, err)
	assert.Nil(t, rules)
}

func TestParseTokenProtocolRulesLegacy(t *testing.T) {
	rules, err := ParseTokenProtocolRules("chat_to_responses")
	require.NoError(t, err)
	require.Len(t, rules, 1)
	assert.Equal(t, TokenProtocolChat, rules[0].From)
	assert.Equal(t, TokenProtocolResponses, rules[0].To)
}

func TestParseTokenProtocolRulesJSONArray(t *testing.T) {
	v := `[{"from":"chat","to":"responses"},{"from":"responses","to":"claude"}]`
	rules, err := ParseTokenProtocolRules(v)
	require.NoError(t, err)
	require.Len(t, rules, 2)
	assert.Equal(t, TokenProtocolChat, rules[0].From)
	assert.Equal(t, TokenProtocolResponses, rules[0].To)
	assert.Equal(t, TokenProtocolResponses, rules[1].From)
	assert.Equal(t, TokenProtocolClaude, rules[1].To)
}

func TestParseTokenProtocolRulesInvalid(t *testing.T) {
	cases := []string{
		"garbage",
		"[]",
		`[{"from":"chat","to":"chat"}]`, // from == to
		`[{"from":"foo","to":"chat"}]`,  // 非法协议
		`[{"from":"chat","to":"bar"}]`,  // 非法协议
		`[{"from":"chat","to":"responses"},{"from":"chat","to":"claude"}]`, // 重复源协议
		`{"from":"chat","to":"responses"}`,                                 // 对象而非数组
	}
	for _, v := range cases {
		_, err := ParseTokenProtocolRules(v)
		assert.Error(t, err, "expect error for %q", v)
	}
}

func TestParseTokenProtocolRulesLimit(t *testing.T) {
	rules := make([]map[string]string, 0, TokenProtocolRuleLimit+1)
	protocols := []string{TokenProtocolChat, TokenProtocolResponses, TokenProtocolClaude, TokenProtocolGemini}
	for i := 0; i <= TokenProtocolRuleLimit; i++ {
		rules = append(rules, map[string]string{
			"from": protocols[i%len(protocols)],
			"to":   protocols[(i+1)%len(protocols)],
		})
	}
	// 超过上限但包含重复源协议，先触发重复校验也返回错误
	data, err := common.Marshal(rules)
	require.NoError(t, err)
	_, perr := ParseTokenProtocolRules(string(data))
	assert.Error(t, perr)
}

func TestIsValidTokenProtocolConversion(t *testing.T) {
	assert.True(t, IsValidTokenProtocolConversion(""))
	assert.True(t, IsValidTokenProtocolConversion("chat_to_responses"))
	assert.True(t, IsValidTokenProtocolConversion(`[{"from":"chat","to":"responses"}]`))
	assert.True(t, IsValidTokenProtocolConversion(`[{"from":"responses","to":"chat"}]`))
	assert.True(t, IsValidTokenProtocolConversion(`[{"from":"claude","to":"gemini"}]`))
	assert.False(t, IsValidTokenProtocolConversion("garbage"))
	assert.False(t, IsValidTokenProtocolConversion(`[{"from":"chat","to":"chat"}]`))
}

func TestGetTokenProtocolRules(t *testing.T) {
	token := &Token{ProtocolConversion: `[{"from":"chat","to":"responses"}]`}
	rules := token.GetTokenProtocolRules()
	require.Len(t, rules, 1)
	assert.Equal(t, TokenProtocolChat, rules[0].From)

	legacy := &Token{ProtocolConversion: "chat_to_responses"}
	assert.Len(t, legacy.GetTokenProtocolRules(), 1)

	invalid := &Token{ProtocolConversion: "garbage"}
	assert.Nil(t, invalid.GetTokenProtocolRules())

	empty := &Token{ProtocolConversion: ""}
	assert.Nil(t, empty.GetTokenProtocolRules())
}
