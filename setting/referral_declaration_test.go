package setting

import "testing"

func TestParseReferralDeclarationLegacyPlainText(t *testing.T) {
	got := ParseReferralDeclaration("some plain text")
	if got[ReferralDeclarationUniversalKey] != "some plain text" {
		t.Fatalf("unexpected parse: %+v", got)
	}
}

func TestParseReferralDeclarationJSON(t *testing.T) {
	got := ParseReferralDeclaration(`{"en":"English","zh":"中文"}`)
	if got["en"] != "English" || got["zh"] != "中文" {
		t.Fatalf("unexpected parse: %+v", got)
	}
}

func TestCheckReferralDeclarationJSON(t *testing.T) {
	if _, err := CheckReferralDeclarationJSON(`{"bad lang":"x"}`); err == nil {
		t.Fatal("expected invalid language error")
	}
	if _, err := CheckReferralDeclarationJSON(`{"en":"ok","zh":" "}`); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	normalized, err := CheckReferralDeclarationJSON(`{" en ":"hello"}`)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	parsed := ParseReferralDeclaration(normalized)
	if parsed["en"] != "hello" {
		t.Fatalf("normalized = %s", normalized)
	}
}

func TestResolveReferralDeclarationFallbacks(t *testing.T) {
	decl := map[string]string{
		"en":    "English",
		"zh":    "中文",
		"zh-TW": "繁體",
	}
	cases := map[string]string{
		"en-US": "English",
		"zh-CN": "中文",
		"zh":    "中文",
		"zh-TW": "繁體",
		"zh-HK": "繁體",
		"de-DE": "English",
		"":      "English",
	}
	for lang, want := range cases {
		if got := ResolveReferralDeclaration(decl, lang); got != want {
			t.Fatalf("lang %q: got %q want %q", lang, got, want)
		}
	}

	// 通用文案优先于内置兜底。
	universal := map[string]string{ReferralDeclarationUniversalKey: "通用"}
	if got := ResolveReferralDeclaration(universal, "ja"); got != "通用" {
		t.Fatalf("universal fallback: %q", got)
	}
	// 完全没配时用内置英文。
	if got := ResolveReferralDeclaration(nil, "zh"); got != ReferralDeclarationFallback {
		t.Fatalf("builtin fallback: %q", got)
	}
}
