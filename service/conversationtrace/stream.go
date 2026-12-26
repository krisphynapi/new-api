package conversationtrace

import (
	"context"
	"errors"
	"strconv"
	"unicode/utf8"

	"github.com/QuantumNous/new-api/common"
)

const streamChunkSize = 24 << 10

type StreamRecord struct {
	Type     string `json:"type"`
	Version  int    `json:"version,omitempty"`
	Protocol string `json:"protocol,omitempty"`
	Total    int    `json:"total,omitempty"`
	Index    int    `json:"index,omitempty"`
	Text     string `json:"text,omitempty"`
}

// MarshalJSON preserves zero-valued fields required by each record variant.
func (record StreamRecord) MarshalJSON() ([]byte, error) {
	switch record.Type {
	case "start":
		return common.Marshal(struct {
			Type     string `json:"type"`
			Version  int    `json:"version"`
			Protocol string `json:"protocol"`
			Total    int    `json:"total"`
		}{record.Type, record.Version, record.Protocol, record.Total})
	case "chunk":
		return common.Marshal(struct {
			Type  string `json:"type"`
			Index int    `json:"index"`
			Text  string `json:"text"`
		}{record.Type, record.Index, record.Text})
	default:
		return common.Marshal(struct {
			Type string `json:"type"`
		}{record.Type})
	}
}

// Stream projects one snapshot incrementally. Concatenating chunk text yields
// the same JSON document as Export, formatted with two-space indentation.
// total and index refer to source requests, including empty projected requests.
func Stream(ctx context.Context, conversation *Conversation, siteHosts []string, emit func(StreamRecord) error) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	redactor := newSiteRedactor(siteHosts)
	protocol := ""
	total := 0
	if conversation != nil {
		protocol = redactor.text(conversation.Protocol)
		total = len(conversation.Events)
	}
	if err := emit(StreamRecord{Type: "start", Version: ExportVersion, Protocol: protocol, Total: total}); err != nil {
		return err
	}
	encodedProtocol, err := common.Marshal(protocol)
	if err != nil {
		return err
	}
	writer := exportStreamWriter{ctx: ctx, emit: emit, buffer: make([]byte, 0, streamChunkSize)}
	if err := writer.write([]byte("{\n  \"version\": " + strconv.Itoa(ExportVersion) + ",\n  \"protocol\": " + string(encodedProtocol) + ",\n  \"events\": [")); err != nil {
		return err
	}
	if err := writer.flush(); err != nil {
		return err
	}

	if conversation != nil {
		request, response, message := conversationShapes(conversation.Protocol)
		for index, event := range conversation.Events {
			if err := ctx.Err(); err != nil {
				return err
			}
			writer.index = index + 1
			writer.fields = 0
			// SSE redaction joins text across frames. Project the other fields
			// first, so request content can arrive before parsing a large SSE
			// response. Every source field is projected only once.
			frames := event.ResponseEvents
			event.ResponseEvents = nil
			projected := redactor.event(event, request, response, message)
			if len(projected.Messages) > 0 {
				data, err := common.Marshal(projected.Messages)
				if err != nil {
					return err
				}
				if err := writer.field("messages", data); err != nil {
					return err
				}
			}
			for _, field := range []struct {
				name string
				data []byte
			}{{"request", projected.Request}, {"response", projected.Response}} {
				if len(field.data) > 0 {
					if err := writer.field(field.name, field.data); err != nil {
						return err
					}
				}
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			if request != exportScalar && len(frames) > 0 {
				stream := redactor.stream(frames, response == exportChatResponse)
				if len(stream) > 0 {
					if err := writer.beginField("stream"); err != nil {
						return err
					}
					if err := writer.write([]byte("[")); err != nil {
						return err
					}
					for i, frame := range stream {
						if err := ctx.Err(); err != nil {
							return err
						}
						data, err := common.Marshal(frame)
						if err != nil {
							return err
						}
						if i > 0 {
							if err := writer.write([]byte(",")); err != nil {
								return err
							}
						}
						if err := writer.write([]byte("\n        ")); err != nil {
							return err
						}
						if err := writer.pretty(data, 4); err != nil {
							return err
						}
					}
					if err := writer.write([]byte("\n      ]")); err != nil {
						return err
					}
				}
			}
			if writer.fields == 0 {
				// Keep request indices contiguous even if an old error-only event is omitted.
				if err := emit(StreamRecord{Type: "chunk", Index: writer.index, Text: ""}); err != nil {
					return err
				}
			} else {
				if err := writer.write([]byte("\n    }")); err != nil {
					return err
				}
				if err := writer.flush(); err != nil {
					return err
				}
			}
		}
	}
	writer.index = 0
	if writer.events > 0 {
		if err := writer.write([]byte("\n  ")); err != nil {
			return err
		}
	}
	if err := writer.write([]byte("]\n}")); err != nil {
		return err
	}
	if err := writer.flush(); err != nil {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	return emit(StreamRecord{Type: "end"})
}

type exportStreamWriter struct {
	ctx    context.Context
	emit   func(StreamRecord) error
	buffer []byte
	index  int
	events int
	fields int
}

func (w *exportStreamWriter) write(data []byte) error {
	for len(data) > 0 {
		if err := w.ctx.Err(); err != nil {
			return err
		}
		n := min(len(data), streamChunkSize-len(w.buffer))
		w.buffer = append(w.buffer, data[:n]...)
		data = data[n:]
		if len(w.buffer) == streamChunkSize {
			if err := w.flush(); err != nil {
				return err
			}
		}
	}
	return nil
}

func (w *exportStreamWriter) flush() error {
	if err := w.ctx.Err(); err != nil {
		return err
	}
	if len(w.buffer) == 0 {
		return nil
	}
	size := len(w.buffer)
	for size > 0 && !utf8.Valid(w.buffer[:size]) {
		size--
	}
	if size == 0 {
		return errors.New("invalid UTF-8 in conversation export")
	}
	if err := w.emit(StreamRecord{Type: "chunk", Index: w.index, Text: string(w.buffer[:size])}); err != nil {
		return err
	}
	w.buffer = append(w.buffer[:0], w.buffer[size:]...)
	return nil
}

func (w *exportStreamWriter) beginField(name string) error {
	if w.fields == 0 {
		if w.events > 0 {
			if err := w.write([]byte(",")); err != nil {
				return err
			}
		}
		if err := w.write([]byte("\n    {")); err != nil {
			return err
		}
		w.events++
	} else if err := w.write([]byte(",")); err != nil {
		return err
	}
	w.fields++
	return w.write([]byte("\n      \"" + name + "\": "))
}

func (w *exportStreamWriter) field(name string, data []byte) error {
	if err := w.beginField(name); err != nil {
		return err
	}
	if err := w.pretty(data, 3); err != nil {
		return err
	}
	return w.flush()
}

// pretty formats already-marshaled, projected JSON into the bounded buffer.
// String contents and escapes pass through unchanged, including large numbers.
func (w *exportStreamWriter) pretty(data []byte, depth int) error {
	inString, escaped := false, false
	start := 0
	for i, char := range data {
		if i-start >= streamChunkSize {
			if err := w.write(data[start:i]); err != nil {
				return err
			}
			start = i
		}
		if inString {
			if escaped {
				escaped = false
			} else if char == '\\' {
				escaped = true
			} else if char == '"' {
				inString = false
			}
			continue
		}
		if char == '"' {
			inString = true
			continue
		}
		if char != '{' && char != '[' && char != '}' && char != ']' && char != ',' && char != ':' && char != ' ' && char != '\n' && char != '\r' && char != '\t' {
			continue
		}
		if err := w.write(data[start:i]); err != nil {
			return err
		}
		start = i + 1
		switch char {
		case '{', '[':
			if err := w.write([]byte{char}); err != nil {
				return err
			}
			depth++
			if i+1 < len(data) && data[i+1] != '}' && data[i+1] != ']' {
				if err := w.newline(depth); err != nil {
					return err
				}
			}
		case '}', ']':
			depth--
			if i > 0 && data[i-1] != '{' && data[i-1] != '[' {
				if err := w.newline(depth); err != nil {
					return err
				}
			}
			if err := w.write([]byte{char}); err != nil {
				return err
			}
		case ',':
			if err := w.write([]byte{','}); err != nil {
				return err
			}
			if err := w.newline(depth); err != nil {
				return err
			}
		case ':':
			if err := w.write([]byte(": ")); err != nil {
				return err
			}
		}
	}
	return w.write(data[start:])
}

func (w *exportStreamWriter) newline(depth int) error {
	if err := w.write([]byte{'\n'}); err != nil {
		return err
	}
	for range depth {
		if err := w.write([]byte("  ")); err != nil {
			return err
		}
	}
	return nil
}
