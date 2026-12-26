package common

import (
	"testing"

	"github.com/QuantumNous/new-api/relaykit/dto"
)

// These cases exercise the host JSON engine (not encoding/json directly).
// Tagged embedded Usage fields previously bypassed Usage.UnmarshalJSON there,
// wiping out usage counts and cache telemetry.
func TestHostJSONPreservesUsageAndCacheTelemetry(t *testing.T) {
	t.Run("openai text response", func(t *testing.T) {
		var response dto.OpenAITextResponse
		body := `{"id":"x","model":"m","choices":[],"usage":{"prompt_tokens":8,"completion_tokens":2,"total_tokens":10,"prompt_cache_hit_tokens":0}}`
		if err := Unmarshal([]byte(body), &response); err != nil {
			t.Fatal(err)
		}
		if response.Usage.PromptTokens != 8 || response.Usage.CompletionTokens != 2 || response.Usage.TotalTokens != 10 {
			t.Fatalf("usage was not decoded: %+v", response.Usage)
		}
		if !response.Usage.CacheTelemetryReported {
			t.Fatal("explicit zero prompt_cache_hit_tokens must mark cache telemetry")
		}
	})

	t.Run("embedding response without cache fields", func(t *testing.T) {
		var response dto.EmbeddingResponse
		body := `{"object":"list","data":[],"model":"m","usage":{"prompt_tokens":16,"total_tokens":16}}`
		if err := Unmarshal([]byte(body), &response); err != nil {
			t.Fatal(err)
		}
		if response.Usage.PromptTokens != 16 || response.Usage.TotalTokens != 16 {
			t.Fatalf("usage was not decoded: %+v", response.Usage)
		}
		if response.Usage.CacheTelemetryReported {
			t.Fatal("absent cache fields must not mark cache telemetry")
		}
	})

	t.Run("simple response explicit cached details", func(t *testing.T) {
		var response dto.SimpleResponse
		body := `{"usage":{"prompt_tokens":12,"total_tokens":12,"prompt_tokens_details":{"cached_tokens":0}},"error":null}`
		if err := Unmarshal([]byte(body), &response); err != nil {
			t.Fatal(err)
		}
		if response.Usage.PromptTokens != 12 {
			t.Fatalf("usage was not decoded: %+v", response.Usage)
		}
		if !response.Usage.CacheTelemetryReported {
			t.Fatal("explicit zero cached_tokens detail must mark cache telemetry")
		}
	})

	t.Run("flexible embedding response", func(t *testing.T) {
		var response dto.FlexibleEmbeddingResponse
		body := `{"object":"list","data":[],"model":"m","usage":{"prompt_tokens":5,"total_tokens":5}}`
		if err := Unmarshal([]byte(body), &response); err != nil {
			t.Fatal(err)
		}
		if response.Usage.PromptTokens != 5 || response.Usage.TotalTokens != 5 {
			t.Fatalf("usage was not decoded: %+v", response.Usage)
		}
	})
}
