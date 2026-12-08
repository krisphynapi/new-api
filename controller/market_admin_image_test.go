package controller

import "testing"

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
