package controller

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
)

func TestWildMonkeyRelativePath(t *testing.T) {
	cases := []struct {
		name string
		url  string
		want string
	}{
		{
			name: "main site v1 chat completions",
			url:  "/v1/chat/completions",
			want: "chat/completions",
		},
		{
			name: "main site v1 models",
			url:  "/v1/models",
			want: "models",
		},
		{
			name: "main site v1 messages",
			url:  "/v1/messages",
			want: "messages",
		},
		{
			name: "main site v1 without slash",
			url:  "/v1",
			want: "",
		},
		{
			name: "models alias path",
			url:  "/models",
			want: "models",
		},
		{
			name: "gemini beta models path",
			url:  "/v1beta/models",
			want: "",
		},
		{
			name: "legacy wild monkey path",
			url:  "/api/wild-monkey/v1/chat/completions",
			want: "chat/completions",
		},
		{
			name: "legacy wild monkey raw path",
			url:  "/api/wild-monkey/raw/chat/completions",
			want: "chat/completions",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			gin.SetMode(gin.TestMode)
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, tc.url, nil)

			assert.Equal(t, tc.want, wildMonkeyRelativePath(c))
		})
	}
}

func TestWildMonkeyIsReadOnlyPath(t *testing.T) {
	assert.True(t, wildMonkeyIsReadOnlyPath("models"))
	assert.True(t, wildMonkeyIsReadOnlyPath("models/"))
	assert.False(t, wildMonkeyIsReadOnlyPath("chat/completions"))
	assert.False(t, wildMonkeyIsReadOnlyPath("messages"))
	assert.False(t, wildMonkeyIsReadOnlyPath(""))
}
