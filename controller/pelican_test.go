package controller

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestExtractPelicanSVG(t *testing.T) {
	input := "```svg\n<svg viewBox=\"0 0 10 10\" onload=\"alert(1)\"><script>alert(1)</script><foreignObject><div>x</div></foreignObject><iframe src=\"x\"></iframe><rect width=\"10\" height=\"10\" fill=\"url(javascript:alert(1))\"/></svg>\n```"
	svg := extractPelicanSVG(input)
	require.True(t, strings.HasPrefix(svg, "<svg"))
	require.True(t, strings.HasSuffix(svg, "</svg>"))
	require.NotContains(t, strings.ToLower(svg), "<script")
	require.NotContains(t, strings.ToLower(svg), "foreignobject")
	require.NotContains(t, strings.ToLower(svg), "<iframe")
	require.NotContains(t, strings.ToLower(svg), "onload")
	require.NotContains(t, strings.ToLower(svg), "javascript:")
	require.Contains(t, svg, "<rect")
}

func TestExtractPelicanSVGRejectsNonSVG(t *testing.T) {
	require.Empty(t, extractPelicanSVG("I cannot draw that."))
	require.Empty(t, extractPelicanSVG(""))
}
