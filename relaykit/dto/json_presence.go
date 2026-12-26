package dto

import (
	"bytes"
	"encoding/json"
)

// hasJSONValue reports whether key is present with a non-null JSON value.
// Upstreams sometimes serialize optional counters as null; those must not be
// mistaken for an explicit numeric zero.
func hasJSONValue(fields map[string]json.RawMessage, key string) bool {
	value, ok := fields[key]
	return ok && !bytes.Equal(bytes.TrimSpace(value), []byte("null"))
}
