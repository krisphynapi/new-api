package controller

import (
	"testing"

	"github.com/QuantumNous/new-api/model"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestIsAllowedMarketImageURL(t *testing.T) {
	cases := []struct {
		name string
		url  string
		want bool
	}{
		{"empty", "", true},
		{"uploaded png", "/api/market-image/0123456789abcdef0123456789abcdef.png", true},
		{"uploaded jpg", "/api/market-image/0123456789abcdef0123456789abcdef.jpg", true},
		{"relative market asset", "/market-assets/outlook-cover-2.jpg", true},
		{"relative market asset webp", "/market-assets/muse-cover.webp", true},
		{"absolute 1145 market asset", "https://1145.pro/market-assets/muse-cover.jpg", true},
		{"absolute 1145 www market asset", "https://www.1145.pro/market-assets/muse-cover.jpg", true},
		{"external host", "https://evil.example.com/market-assets/muse-cover.jpg", false},
		{"external host upload path", "https://evil.example.com/api/market-image/0123456789abcdef0123456789abcdef.png", false},
		{"path traversal", "/market-assets/../secret.png", false},
		{"query string", "https://1145.pro/market-assets/muse-cover.jpg?x=1", false},
		{"fragment", "https://1145.pro/market-assets/muse-cover.jpg#x", false},
		{"bad extension", "/market-assets/muse-cover.svg", false},
		{"old upload short hash", "/api/market-image/abc.png", false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := isAllowedMarketImageURL(tc.url); got != tc.want {
				t.Fatalf("isAllowedMarketImageURL(%q) = %v, want %v", tc.url, got, tc.want)
			}
		})
	}
}

func TestNormalizeMarketMediaURL(t *testing.T) {
	cases := []struct {
		name string
		url  string
		want string
	}{
		{"legacy absolute host", "https://1145.pro/market-assets/grok-free-cover.jpg", "/market-assets/grok-free-cover.jpg"},
		{"legacy www host", "https://www.1145.pro/market-assets/muse-cover.jpg", "/market-assets/muse-cover.jpg"},
		{"already relative", "/market-assets/muse-cover.jpg", "/market-assets/muse-cover.jpg"},
		{"uploaded image", "/api/market-image/0123456789abcdef0123456789abcdef.jpg", "/api/market-image/0123456789abcdef0123456789abcdef.jpg"},
		{"external host kept", "https://cdn.example.com/market-assets/muse-cover.jpg", "https://cdn.example.com/market-assets/muse-cover.jpg"},
		{"query kept", "https://1145.pro/market-assets/muse-cover.jpg?x=1", "https://1145.pro/market-assets/muse-cover.jpg?x=1"},
		{"empty", "", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			require.Equal(t, tc.want, normalizeMarketMediaURL(tc.url))
		})
	}
}

func TestNormalizeMarketProductMediaRewritesLegacyURLs(t *testing.T) {
	p := model.MarketProduct{
		CoverUrl:       "https://1145.pro/market-assets/grok-free-cover.jpg",
		Gallery:        `[{"url":"https://www.1145.pro/market-assets/outlook-cover-2.jpg","caption":"cover"},{"url":"/api/market-image/0123456789abcdef0123456789abcdef.jpg","caption":"kept"}]`,
		DeliveryImages: `["https://1145.pro/market-assets/muse-cover.jpg"]`,
	}

	normalizeMarketProductMedia(&p)

	assert.Equal(t, "/market-assets/grok-free-cover.jpg", p.CoverUrl)
	assert.Equal(t, `[{"url":"/market-assets/outlook-cover-2.jpg","caption":"cover"},{"url":"/api/market-image/0123456789abcdef0123456789abcdef.jpg","caption":"kept"}]`, p.Gallery)
	assert.Equal(t, `["/market-assets/muse-cover.jpg"]`, p.DeliveryImages)
}
