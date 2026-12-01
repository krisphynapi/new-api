package service

import (
	"strings"
	"testing"

	"github.com/QuantumNous/new-api/model"
)

func TestSplitNonces(t *testing.T) {
	u, p, err := splitNonces("userNonce|passNonce")
	if err != nil || u != "userNonce" || p != "passNonce" {
		t.Fatalf("split failed: %q %q %v", u, p, err)
	}
	for _, bad := range []string{"", "onlyone", "|x", "x|"} {
		if _, _, err := splitNonces(bad); err == nil {
			t.Fatalf("expected error for %q", bad)
		}
	}
}

func TestRotationCopiesNameExactly(t *testing.T) {
	// SpecFromKey must preserve the exact upstream key name (no suffix).
	old := UpstreamKey{
		ID: "1", Key: "sk-old", Name: "grok012bujiangzhitk", GroupID: float64(43),
		IPWhitelist: []string{"23.156.153.69"}, IPBlacklist: []string{"154.217.245.149"},
		Quota: float64(0), ExpiresAt: nil, RateLimit5H: float64(0),
	}
	spec := SpecFromKey(old, old.Name)
	if spec.Name != "grok012bujiangzhitk" {
		t.Fatalf("name must be copied exactly, got %q", spec.Name)
	}
	if strings.HasSuffix(spec.Name, "-rotated") {
		t.Fatal("name must not have a -rotated suffix")
	}
	if len(spec.IPWhitelist) != 1 || spec.IPWhitelist[0] != "23.156.153.69" {
		t.Fatalf("whitelist not preserved: %+v", spec.IPWhitelist)
	}
	if len(spec.IPBlacklist) != 1 || spec.IPBlacklist[0] != "154.217.245.149" {
		t.Fatalf("blacklist not preserved: %+v", spec.IPBlacklist)
	}
}

func TestRotationTestModel(t *testing.T) {
	ch := &model.Channel{}
	tm := "deepseek-v4.1-flash"
	ch.TestModel = &tm
	if got := rotationTestModel(ch); got != tm {
		t.Fatalf("test model not used: %q", got)
	}
	ch.TestModel = nil
}
