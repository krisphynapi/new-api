package common

import (
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// commonUnmarshal 是本包测试用的别名，避免与包名 common 冲突。
func commonUnmarshal(data []byte, v any) error { return common.Unmarshal(data, v) }

// TestTaskSubmitReqAcceptsNumericSeconds 锁定 spec 184 的修复：
// OpenAI 视频接口用数字传 seconds，而 TaskSubmitReq.Seconds 是 string。
// 不做兼容时上游会报
// "json: cannot unmarshal number into Go struct field .Alias.seconds of type string"。
func TestTaskSubmitReqAcceptsNumericSeconds(t *testing.T) {
	var req TaskSubmitReq
	require.NoError(t, commonUnmarshal([]byte(`{"model":"m","prompt":"p","seconds":5}`), &req))
	assert.Equal(t, "5", req.Seconds)

	// 字符串写法必须继续可用
	var strReq TaskSubmitReq
	require.NoError(t, commonUnmarshal([]byte(`{"model":"m","prompt":"p","seconds":"7"}`), &strReq))
	assert.Equal(t, "7", strReq.Seconds)
}

// TestTaskSubmitReqAcceptsNumericDuration 锁定额外兼容：duration 数字/字符串均可。
func TestTaskSubmitReqAcceptsNumericDuration(t *testing.T) {
	var req TaskSubmitReq
	require.NoError(t, commonUnmarshal([]byte(`{"duration":6}`), &req))
	assert.Equal(t, 6, req.Duration)
}
