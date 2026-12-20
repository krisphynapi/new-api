package controller

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestBuildProbeContextPromptKeepsBothPasscodes(t *testing.T) {
	prompt := buildProbeContextPrompt("A-12345", "B-67890")
	require.GreaterOrEqual(t, len(prompt), probeContextChars)
	require.Equal(t, 1, strings.Count(prompt, "A-12345"))
	require.Equal(t, 1, strings.Count(prompt, "B-67890"))
	startIndex := strings.Index(prompt, "A-12345")
	middleIndex := strings.Index(prompt, "B-67890")
	require.Greater(t, startIndex, 0)
	require.Greater(t, middleIndex, len(prompt)/4)
	require.Less(t, middleIndex, len(prompt)*3/4)
}

func TestExtractProbeSVGSanitizesDangerousContent(t *testing.T) {
	raw := `<p>prefix</p><svg viewBox="0 0 10 10" onload="alert(1)"><script>alert(1)</script>` +
		`<text>verify-CODE</text><foreignObject><div>x</div></foreignObject></svg>`
	svg := extractProbeSVG(raw)
	require.True(t, strings.HasPrefix(svg, "<svg"))
	require.True(t, strings.HasSuffix(svg, "</svg>"))
	require.Contains(t, svg, "verify-CODE")
	require.NotContains(t, strings.ToLower(svg), "<script")
	require.NotContains(t, strings.ToLower(svg), "onload")
	require.NotContains(t, strings.ToLower(svg), "foreignobject")
}

func TestEstimateProbeCostsExplainsContextAssumptions(t *testing.T) {
	costs := estimateProbeCosts("default", "gpt-6.3-astra")
	for _, testType := range []string{probeTypeConnectivity, probeTypeToolCall, probeTypeContext, probeTypeIQ, "fingerprint"} {
		require.Contains(t, costs, testType)
	}
	contextText, _ := costs[probeTypeContext]["text"].(string)
	require.Contains(t, contextText, "40:1")
	require.Contains(t, contextText, "95%")
	iqText, _ := costs[probeTypeIQ]["text"].(string)
	require.Contains(t, iqText, "5,000–20,000")
	fingerprintText, _ := costs["fingerprint"]["text"].(string)
	require.Contains(t, fingerprintText, "3 次")
}
