package dto

import (
	"testing"

	kitutil "github.com/QuantumNous/new-api/relaykit/relayconvert/kitutil"
)

func TestOpenAIUsageCacheTelemetryPresence(t *testing.T) {
	tests := []struct {
		name string
		body string
		want bool
	}{
		{name: "absent", body: `{"prompt_tokens":100,"completion_tokens":10,"total_tokens":110}`, want: false},
		{name: "explicit zero cache hit", body: `{"prompt_tokens":100,"completion_tokens":10,"total_tokens":110,"prompt_cache_hit_tokens":0}`, want: true},
		{name: "cached detail zero", body: `{"prompt_tokens":100,"completion_tokens":10,"total_tokens":110,"prompt_tokens_details":{"cached_tokens":0}}`, want: true},
		{name: "input detail cached tokens", body: `{"prompt_tokens":100,"completion_tokens":10,"total_tokens":110,"input_tokens_details":{"cached_tokens":40}}`, want: true},
		{name: "empty prompt details", body: `{"prompt_tokens":100,"completion_tokens":10,"total_tokens":110,"prompt_tokens_details":{}}`, want: false},
		{name: "null cache hit", body: `{"prompt_tokens":100,"completion_tokens":10,"total_tokens":110,"prompt_cache_hit_tokens":null}`, want: false},
		{name: "null cached detail", body: `{"prompt_tokens":100,"completion_tokens":10,"total_tokens":110,"prompt_tokens_details":{"cached_tokens":null}}`, want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var u Usage
			if err := kitutil.Unmarshal([]byte(tt.body), &u); err != nil {
				t.Fatalf("unmarshal: %v", err)
			}
			if u.CacheTelemetryReported != tt.want {
				t.Fatalf("CacheTelemetryReported = %v, want %v", u.CacheTelemetryReported, tt.want)
			}
		})
	}
}

func TestClaudeUsageCacheTelemetryPresence(t *testing.T) {
	var absent ClaudeUsage
	if err := kitutil.Unmarshal([]byte(`{"input_tokens":100,"output_tokens":10}`), &absent); err != nil {
		t.Fatal(err)
	}
	if absent.CacheTelemetryReported {
		t.Fatal("absent cache fields must not be reported as telemetry")
	}

	var explicitZero ClaudeUsage
	if err := kitutil.Unmarshal([]byte(`{"input_tokens":100,"output_tokens":10,"cache_read_input_tokens":0,"cache_creation_input_tokens":0}`), &explicitZero); err != nil {
		t.Fatal(err)
	}
	if !explicitZero.CacheTelemetryReported {
		t.Fatal("explicitly reported zero cache fields must mark telemetry as present")
	}
	if explicitZero.CacheReadInputTokens != 0 || explicitZero.CacheCreationInputTokens != 0 {
		t.Fatalf("unexpected cache values: %+v", explicitZero)
	}

	var explicitNull ClaudeUsage
	if err := kitutil.Unmarshal([]byte(`{"input_tokens":100,"output_tokens":10,"cache_read_input_tokens":null,"cache_creation":null}`), &explicitNull); err != nil {
		t.Fatal(err)
	}
	if explicitNull.CacheTelemetryReported {
		t.Fatal("null cache fields must not be reported as telemetry")
	}
}

func TestGeminiUsageCacheTelemetryPresence(t *testing.T) {
	tests := []struct {
		name string
		body string
		want bool
	}{
		{name: "absent", body: `{"promptTokenCount":100,"candidatesTokenCount":10,"totalTokenCount":110}`, want: false},
		{name: "camel explicit zero", body: `{"promptTokenCount":100,"entries":0,"cachedContentTokenCount":0}`, want: true},
		{name: "snake explicit zero", body: `{"promptTokenCount":100,"cached_content_token_count":0}`, want: true},
		{name: "camel null", body: `{"promptTokenCount":100,"cachedContentTokenCount":null}`, want: false},
		{name: "snake null", body: `{"promptTokenCount":100,"cached_content_token_count":null}`, want: false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var m GeminiUsageMetadata
			if err := kitutil.Unmarshal([]byte(tt.body), &m); err != nil {
				t.Fatalf("unmarshal: %v", err)
			}
			if m.CacheTelemetryReported != tt.want {
				t.Fatalf("CacheTelemetryReported = %v, want %v", m.CacheTelemetryReported, tt.want)
			}
		})
	}
}
