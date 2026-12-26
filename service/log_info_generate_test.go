package service

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestAppendImageLogPrompt(t *testing.T) {
	c, _ := gin.CreateTestContext(nil)
	common.SetContextKey(c, constant.ContextKeyImageLogPrompt, "  a watercolor cat  ")
	other := model.NewLogOther()

	appendImageLogPrompt(c, other)

	require.Equal(t, "a watercolor cat", other.Snapshot()["image_prompt"])
}

func TestAppendImageLogPromptTruncatesLongPrompt(t *testing.T) {
	c, _ := gin.CreateTestContext(nil)
	longPrompt := strings.Repeat("画", imageLogPromptMaxRunes+10)
	common.SetContextKey(c, constant.ContextKeyImageLogPrompt, longPrompt)
	other := model.NewLogOther()

	appendImageLogPrompt(c, other)

	got, ok := other.Snapshot()["image_prompt"].(string)
	require.True(t, ok)
	require.Equal(t, imageLogPromptMaxRunes+1, len([]rune(got)))
	require.True(t, strings.HasSuffix(got, "…"))
}
