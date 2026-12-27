package controller

import (
	"encoding/base64"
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

func TestNormalizePelicanUploadSVG(t *testing.T) {
	raw := "```svg\n<svg viewBox=\"0 0 10 10\" onload=\"alert(1)\"><script>alert(1)</script><rect width=\"10\" height=\"10\"/></svg>\n```"
	svg, err := normalizePelicanUploadSVG(raw)
	require.NoError(t, err)
	require.True(t, strings.HasPrefix(svg, "<svg"))
	require.True(t, strings.HasSuffix(svg, "</svg>"))
	require.NotContains(t, strings.ToLower(svg), "<script")
	require.NotContains(t, strings.ToLower(svg), "onload")

	dataURL := "data:image/svg+xml;base64," + base64.StdEncoding.EncodeToString([]byte(`<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>`))
	svg, err = normalizePelicanUploadSVG(dataURL)
	require.NoError(t, err)
	require.Contains(t, svg, "<circle")
}

func TestNormalizePelicanUploadSVGRejectsInvalid(t *testing.T) {
	_, err := normalizePelicanUploadSVG("")
	require.Error(t, err)
	_, err = normalizePelicanUploadSVG("I cannot draw that.")
	require.Error(t, err)
	_, err = normalizePelicanUploadSVG("<svg><rect></svg>")
	require.Error(t, err)
}
