package service

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestSearchDuckDuckGoParsesResultsAndUnwrapsRedirects(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "golang html parser", r.URL.Query().Get("q"))
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write([]byte(`
<!DOCTYPE html>
<html>
<body>
  <div class="result results_links result--ad">
    <a class="result__a" href="https://ads.example.com">Ad Result</a>
    <a class="result__snippet">Skip me</a>
  </div>
  <div class="result results_links results_links_deep web-result">
    <a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fpkg.go.dev%2Fgolang.org%2Fx%2Fnet%2Fhtml&amp;rut=abc">
      html package - golang.org/x/net/html
    </a>
    <a class="result__snippet">Package html implements an <b>HTML5</b>-compliant tokenizer and parser.</a>
  </div>
  <div class="result results_links results_links_deep web-result">
    <a class="result__a" href="https://go.dev/doc/">Documentation - The Go Programming Language</a>
    <div class="result__snippet">Official Go documentation and tutorials.</div>
  </div>
</body>
</html>`))
	}))
	defer server.Close()

	results, err := searchDuckDuckGo(context.Background(), server.URL, "  golang html parser  ", 5, server.Client())
	require.NoError(t, err)
	require.Len(t, results, 2)

	assert.Equal(t, DuckDuckGoSearchResult{
		Title:   "html package - golang.org/x/net/html",
		URL:     "https://pkg.go.dev/golang.org/x/net/html",
		Snippet: "Package html implements an HTML5-compliant tokenizer and parser.",
	}, results[0])
	assert.Equal(t, DuckDuckGoSearchResult{
		Title:   "Documentation - The Go Programming Language",
		URL:     "https://go.dev/doc/",
		Snippet: "Official Go documentation and tutorials.",
	}, results[1])
}

func TestSearchDuckDuckGoRejectsEmptyQueryAndRespectsLimit(t *testing.T) {
	_, err := searchDuckDuckGo(context.Background(), "http://127.0.0.1:0", "   ", 5, nil)
	require.Error(t, err)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`
<div class="result"><a class="result__a" href="https://a.example">One</a><a class="result__snippet">S1</a></div>
<div class="result"><a class="result__a" href="https://b.example">Two</a><a class="result__snippet">S2</a></div>
`))
	}))
	defer server.Close()

	results, err := searchDuckDuckGo(context.Background(), server.URL, "test", 1, server.Client())
	require.NoError(t, err)
	require.Len(t, results, 1)
	assert.Equal(t, "One", results[0].Title)
}
