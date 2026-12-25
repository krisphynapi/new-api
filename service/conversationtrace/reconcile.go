package conversationtrace

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"sort"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/google/uuid"
)

type ReconcileResult struct {
	Scanned   int `json:"scanned"`
	Merged    int `json:"merged"`
	Failed    int `json:"failed"`
	Remaining int `json:"remaining"`
}

var reconcileMu sync.Mutex

// Reconcile is explicit and bounded. A normal list request never reads bodies
// or changes old records. Process oldest first so a later snapshot can find
// the already indexed head, including one from a previous batch.
func Reconcile(ctx context.Context, hosts []string) (ReconcileResult, error) {
	reconcileMu.Lock()
	defer reconcileMu.Unlock()
	var result ReconcileResult
	traceStore.Lock()
	if err := loadIndexLocked(); err != nil {
		traceStore.Unlock()
		return result, err
	}
	var pending []Summary
	for _, s := range traceStore.summaries {
		if !s.Reconciled {
			pending = append(pending, s)
		}
	}
	traceStore.Unlock()
	sort.Slice(pending, func(i, j int) bool {
		a, b := pending[i], pending[j]
		if a.RepairFailed != b.RepairFailed {
			return !a.RepairFailed
		}
		if a.CreatedAt.Equal(b.CreatedAt) {
			return a.ID < b.ID
		}
		return a.CreatedAt.Before(b.CreatedAt)
	})
	r := newSiteRedactor(hosts)
	for _, s := range pending {
		if err := ctx.Err(); err != nil {
			return result, err
		}
		result.Scanned++
		c, err := Get(s.ID)
		traceStore.Lock()
		current, exists := traceStore.summaries[s.ID]
		if !exists || current.Reconciled {
			traceStore.Unlock()
			continue
		}
		var merged bool
		if err == nil {
			merged, err = reconcileLocked(c, current, r)
		}
		if err != nil {
			if item, ok := traceStore.summaries[s.ID]; ok {
				item.RepairFailed = true
				traceStore.summaries[s.ID] = item
			}
			result.Failed++
		}
		if merged {
			result.Merged++
		}
		traceStore.Unlock()
	}
	traceStore.Lock()
	defer traceStore.Unlock()
	for _, s := range traceStore.summaries {
		if !s.Reconciled {
			result.Remaining++
		}
	}
	if result.Scanned > 0 {
		return result, saveIndexLocked()
	}
	return result, nil
}

func reconcileLocked(source *Conversation, orig Summary, r siteRedactor) (bool, error) {
	requestShape, _, _ := conversationShapes(source.Protocol)
	if requestShape == exportScalar || source.UserID <= 0 || source.UserID != orig.UserID || source.Protocol != orig.Protocol || len(source.Events) == 0 {
		return false, errors.New("invalid legacy conversation")
	}
	// Rebuild derived fields, never infer a link from user, model or time alone.
	dest := *source
	dest.Events = nil
	dest.Messages = nil
	dest.MessageKeys = nil
	dest.ResponseIDs = nil
	dest.ResponseKeys = nil
	dest.Version = traceVersion
	s := orig
	s.History = nil
	s.Turns, s.Messages, s.ToolCalls = 0, 0, 0
	parentID := ""
	for i, e := range source.Events {
		body := make(map[string]json.RawMessage)
		if len(e.Request) > 0 && (common.UnmarshalNoCopy(e.Request, &body) != nil || body == nil) {
			return false, errors.New("invalid conversation request")
		}
		if len(e.AddedMessages) > 0 && requestShape == exportChatRequest {
			body["messages"], _ = common.Marshal(e.AddedMessages)
		}
		in := inputHistory(body, source.Protocol, "")
		if i == 0 && !source.CreatedAt.IsZero() {
			parentID = in.match(source.UserID, source.Protocol, source.Model, source.Group, source.CreatedAt, source.ID)
			if parentID != "" {
				parent := traceStore.summaries[parentID]
				if parent.UpdatedAt.After(source.CreatedAt) || parent.Group != orig.Group {
					parentID = ""
				} else {
					c, err := readConversationLocked(parentID)
					if err != nil {
						return false, err
					}
					if c.UserID != source.UserID || c.Protocol != parent.Protocol {
						return false, errors.New("inconsistent conversation index")
					}
					dest = *c
					dest.ID = uuid.NewString()
					dest.Model, dest.Username, dest.UpdatedAt = source.Model, source.Username, source.UpdatedAt
					s = parent
				}
			}
		}
		output, key := outputHistory(e, in.chat)
		// Legacy Chat already stored only the newly added messages in each event.
		if i > 0 && in.chat {
			in.prefixes = nil
		}
		offset, _ := in.overlap(s.History)
		if !in.chat && offset > 0 {
			body["input"], _ = common.Marshal(in.items[offset:])
			e.Request, _ = common.Marshal(body)
		}
		if in.chat && offset > 0 {
			e.AddedMessages = in.items[offset:]
			delete(body, "messages")
			e.Request, _ = common.Marshal(body)
		}
		in.advance(&s, in.parts[offset:], output, key)
		dest.Events = append(dest.Events, e)
	}
	if parentID == "" {
		// Only the index changes for an unmerged file. Its original content and ID survive.
		s.Counted = true
		s.Reconciled = true
		s.RepairFailed = false
		s.Events = len(source.Events)
		traceStore.summaries[source.ID] = s
		return false, nil
	}
	// Project only as we migrate old events, retaining conversation data but not
	// provider or gateway metadata. Refuse a destructive rewrite of opaque events.
	for i, e := range dest.Events {
		req, res, msg := conversationShapes(dest.Protocol)
		clean := r.event(e, req, res, msg)
		if len(clean.Messages)+len(clean.Request)+len(clean.Response)+len(clean.Stream) == 0 {
			return false, errors.New("unrecognized legacy event")
		}
		dest.Events[i] = TraceEvent{ID: e.ID, CreatedAt: e.CreatedAt, Request: clean.Request, AddedMessages: clean.Messages, Response: clean.Response, ResponseEvents: clean.Stream}
	}
	dest.Messages = nil
	dest.MessageKeys = nil
	dest.ResponseKeys = nil
	dest.ResponseIDs = nil
	dest.Version = traceVersion
	parent := traceStore.summaries[parentID]
	s.Reconciled = true
	s.RepairFailed = false
	if err := storeConversationLocked(&dest, s); err != nil {
		return false, err
	}
	delete(traceStore.summaries, parentID)
	delete(traceStore.summaries, source.ID)
	if err := saveIndexLocked(); err != nil {
		traceStore.summaries[parentID] = parent
		traceStore.summaries[source.ID] = orig
		delete(traceStore.summaries, dest.ID)
		delete(traceStore.conversations, dest.ID)
		_ = os.Remove(filepath.Join(traceDir(), dest.ID+".json"))
		return false, err
	}
	var cleanup error
	for _, id := range []string{parentID, source.ID} {
		delete(traceStore.conversations, id)
		if err := os.Remove(filepath.Join(traceDir(), id+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
			cleanup = err
		}
	}
	return true, cleanup
}
