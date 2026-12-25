package helper

import "strings"

// imageResolutionPresets maps the common resolution tiers accepted by image
// generation APIs onto square pixel dimensions. The playground expands tiers
// with an aspect ratio before sending; direct API callers can also pass a tier
// token as `size` and get a predictable square resolution.
var imageResolutionPresets = map[string]string{
	"1k": "1024x1024",
	"2k": "2048x2048",
	"4k": "4096x4096",
	"8k": "8192x8192",
}

// NormalizeImageSizeParameter canonicalizes case-insensitive resolution tier
// tokens (1K/2K/4K/8K) and pixel dimension separators. Unknown values such as
// "auto" or provider-specific presets are returned unchanged.
func NormalizeImageSizeParameter(size string) string {
	trimmed := strings.TrimSpace(size)
	if trimmed == "" {
		return size
	}
	lower := strings.ToLower(trimmed)
	if preset, ok := imageResolutionPresets[lower]; ok {
		return preset
	}
	if w, h, ok := splitImageDimensions(lower); ok {
		return w + "x" + h
	}
	return trimmed
}

func splitImageDimensions(value string) (string, string, bool) {
	for _, sep := range []string{"x", "*"} {
		parts := strings.Split(value, sep)
		if len(parts) == 2 && isPositiveDigits(parts[0]) && isPositiveDigits(parts[1]) {
			return parts[0], parts[1], true
		}
	}
	return "", "", false
}

func isPositiveDigits(value string) bool {
	if value == "" {
		return false
	}
	for i := 0; i < len(value); i++ {
		if value[i] < '0' || value[i] > '9' {
			return false
		}
	}
	return strings.Trim(value, "0") != ""
}
