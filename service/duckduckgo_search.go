package service

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"

	"golang.org/x/net/html"
)

const (
	defaultDuckDuckGoEndpoint = "https://html.duckduckgo.com/html/"
	defaultDuckDuckGoResults  = 6
	maxDuckDuckGoResults      = 10
	maxDuckDuckGoBodyBytes    = 2 << 20
)

type DuckDuckGoSearchResult struct {
	Title   string `json:"title"`
	URL     string `json:"url"`
	Snippet string `json:"snippet"`
}

// SearchDuckDuckGo queries DuckDuckGo HTML search and returns parsed organic results.
func SearchDuckDuckGo(ctx context.Context, query string, maxResults int) ([]DuckDuckGoSearchResult, error) {
	return searchDuckDuckGo(ctx, defaultDuckDuckGoEndpoint, query, maxResults, nil)
}

func searchDuckDuckGo(ctx context.Context, endpoint, query string, maxResults int, client *http.Client) ([]DuckDuckGoSearchResult, error) {
	trimmedQuery := strings.TrimSpace(query)
	if trimmedQuery == "" {
		return nil, errors.New("search query cannot be empty")
	}
	if maxResults <= 0 {
		maxResults = defaultDuckDuckGoResults
	}
	maxResults = min(maxResults, maxDuckDuckGoResults)

	if client == nil {
		client = &http.Client{Timeout: 15 * time.Second}
	}

	targetURL, err := url.Parse(endpoint)
	if err != nil {
		return nil, fmt.Errorf("invalid search endpoint: %w", err)
	}
	params := targetURL.Query()
	params.Set("q", trimmedQuery)
	targetURL.RawQuery = params.Encode()

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, targetURL.String(), nil)
	if err != nil {
		return nil, fmt.Errorf("build search request: %w", err)
	}
	req.Header.Set("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
	req.Header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	req.Header.Set("Accept-Language", "en-US,en;q=0.9")

	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("duckduckgo search request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("duckduckgo search returned HTTP %d", resp.StatusCode)
	}

	doc, err := html.Parse(io.LimitReader(resp.Body, maxDuckDuckGoBodyBytes))
	if err != nil {
		return nil, fmt.Errorf("parse duckduckgo response: %w", err)
	}

	return parseDuckDuckGoHTML(doc, maxResults), nil
}

func parseDuckDuckGoHTML(doc *html.Node, maxResults int) []DuckDuckGoSearchResult {
	results := make([]DuckDuckGoSearchResult, 0, maxResults)
	var walk func(*html.Node)
	walk = func(n *html.Node) {
		if len(results) >= maxResults {
			return
		}
		if n.Type == html.ElementNode && n.Data == "div" && hasHTMLClass(n, "result") && !hasHTMLClass(n, "result--ad") {
			if item, ok := extractDuckDuckGoResult(n); ok {
				results = append(results, item)
				return
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			walk(c)
			if len(results) >= maxResults {
				return
			}
		}
	}
	walk(doc)
	return results
}

func extractDuckDuckGoResult(container *html.Node) (DuckDuckGoSearchResult, bool) {
	var titleLink *html.Node
	var snippetNode *html.Node

	var findNodes func(*html.Node)
	findNodes = func(n *html.Node) {
		if n.Type == html.ElementNode {
			if titleLink == nil && n.Data == "a" && hasHTMLClass(n, "result__a") {
				titleLink = n
			}
			if snippetNode == nil && hasHTMLClass(n, "result__snippet") {
				snippetNode = n
			}
		}
		for c := n.FirstChild; c != nil; c = c.NextSibling {
			findNodes(c)
		}
	}
	findNodes(container)

	if titleLink == nil {
		return DuckDuckGoSearchResult{}, false
	}

	title := collapseHTMLText(titleLink)
	rawHref := getHTMLAttr(titleLink, "href")
	resolvedURL := unwrapDuckDuckGoURL(rawHref)
	if title == "" || resolvedURL == "" {
		return DuckDuckGoSearchResult{}, false
	}

	snippet := ""
	if snippetNode != nil {
		snippet = collapseHTMLText(snippetNode)
	}

	return DuckDuckGoSearchResult{
		Title:   title,
		URL:     resolvedURL,
		Snippet: snippet,
	}, true
}

func unwrapDuckDuckGoURL(raw string) string {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return ""
	}
	if strings.HasPrefix(raw, "//") {
		raw = "https:" + raw
	}
	parsed, err := url.Parse(raw)
	if err != nil {
		return raw
	}
	if parsed.Path == "/l/" || strings.HasSuffix(parsed.Path, "/l/") {
		if uddg := parsed.Query().Get("uddg"); uddg != "" {
			return uddg
		}
	}
	if !parsed.IsAbs() {
		return ""
	}
	return raw
}

func hasHTMLClass(n *html.Node, target string) bool {
	return slices.Contains(strings.Fields(getHTMLAttr(n, "class")), target)
}

func getHTMLAttr(n *html.Node, key string) string {
	for _, attr := range n.Attr {
		if attr.Key == key {
			return attr.Val
		}
	}
	return ""
}

func collapseHTMLText(n *html.Node) string {
	var b strings.Builder
	var collect func(*html.Node)
	collect = func(cur *html.Node) {
		if cur.Type == html.TextNode {
			b.WriteString(cur.Data)
		}
		for c := cur.FirstChild; c != nil; c = c.NextSibling {
			collect(c)
		}
	}
	collect(n)
	return strings.Join(strings.Fields(b.String()), " ")
}
