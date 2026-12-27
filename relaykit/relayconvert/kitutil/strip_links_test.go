package kitutil

import (
	"testing"

	"github.com/stretchr/testify/assert"
)

func TestStripLinksRemovesAllLinksAndHosts(t *testing.T) {
	cases := []struct {
		name  string
		input string
		want  string
	}{
		{
			name:  "scheme URLs",
			input: `Post "https://beiluoxi.top/v1/chat?key=secret": dial tcp: i/o timeout`,
			want:  `Post "[link hidden]": dial tcp: i/o timeout`,
		},
		{
			name:  "bare domain and port",
			input: `dial tcp: lookup api.beiluoxi.xyz:443: no such host`,
			want:  `dial tcp: lookup [link hidden]:443: no such host`,
		},
		{
			name:  "email domain",
			input: `contact support@example.org`,
			want:  `contact support@[link hidden]`,
		},
		{
			name:  "subdomain",
			input: `request to https://relay.example.co.uk:8443/v1/messages failed`,
			want:  `request to [link hidden] failed`,
		},
		{
			name:  "ipv4 and localhost",
			input: `dial tcp 10.0.0.1:443: connect: connection refused; proxy localhost:7890`,
			want:  `dial tcp ***.***.***.***:443: connect: connection refused; proxy [link hidden]`,
		},
		{
			name:  "keeps model versions and event names",
			input: `Unknown event response.output_text.delta from model gpt-4.1`,
			want:  `Unknown event response.output_text.delta from model gpt-4.1`,
		},
		{
			name:  "trailing punctuation stays outside",
			input: `(see https://cdn.example.org/a?token=1).`,
			want:  `(see [link hidden]).`,
		},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, StripLinks(tc.input))
		})
	}
}
