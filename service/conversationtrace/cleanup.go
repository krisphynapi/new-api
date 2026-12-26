package conversationtrace

import (
	"context"
	"crypto/rand"
	"errors"
	"os"
	"path/filepath"
	"time"

	"github.com/samber/hot"
)

var ErrCleanupExpired = errors.New("conversation cleanup preview expired")

type CleanupOperator struct {
	UserID    int
	SessionID string
}

type CleanupPreview struct {
	Count int    `json:"count"`
	Size  int64  `json:"size"`
	Token string `json:"token"`
}

type CleanupResult struct {
	Deleted int   `json:"deleted"`
	Failed  int   `json:"failed"`
	Size    int64 `json:"size"`
	Skipped int   `json:"skipped"`
}

type cleanupCandidate struct {
	id        string
	updatedAt time.Time
	file      os.FileInfo
}

type cleanupPlan struct {
	operator CleanupOperator
	files    []cleanupCandidate
}

// Bound the number of outstanding full-index snapshots, not their selection
// size. File identities and the lock protecting writes are local to this store.
var cleanupPlans = hot.NewHotCache[string, cleanupPlan](hot.LRU, 4).
	WithTTL(2 * time.Minute).WithJanitor().Build()

func PreviewCleanup(ctx context.Context, operator CleanupOperator) (CleanupPreview, error) {
	traceStore.Lock()
	defer traceStore.Unlock()
	if err := loadIndexLocked(); err != nil {
		return CleanupPreview{}, err
	}
	var preview CleanupPreview
	plan := cleanupPlan{operator: operator}
	dir := traceDir()
	for id, summary := range traceStore.summaries {
		if err := ctx.Err(); err != nil {
			return CleanupPreview{}, err
		}
		info, err := os.Lstat(filepath.Join(dir, id+".json"))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		if err != nil {
			return CleanupPreview{}, err
		}
		if !info.Mode().IsRegular() {
			continue
		}
		plan.files = append(plan.files, cleanupCandidate{id: id, updatedAt: summary.UpdatedAt, file: info})
		preview.Size += info.Size()
	}
	preview.Count = len(plan.files)
	preview.Token = rand.Text()
	cleanupPlans.Set(preview.Token, plan)
	return preview, nil
}

func Cleanup(operator CleanupOperator, token string) (CleanupResult, error) {
	traceStore.Lock()
	defer traceStore.Unlock()
	// Consume before the first mutation, even if a later file or index write fails.
	plan, ok, err := cleanupPlans.Get(token)
	if err != nil {
		return CleanupResult{}, err
	}
	if !ok || plan.operator != operator || !cleanupPlans.Delete(token) {
		return CleanupResult{}, ErrCleanupExpired
	}
	if err := loadIndexLocked(); err != nil {
		return CleanupResult{}, err
	}
	var result CleanupResult
	dir := traceDir()
	for _, item := range plan.files {
		summary, indexed := traceStore.summaries[item.id]
		if !indexed || !summary.UpdatedAt.Equal(item.updatedAt) {
			result.Skipped++
			continue
		}
		path := filepath.Join(dir, item.id+".json")
		info, err := os.Lstat(path)
		if err == nil {
			// Capture uses atomic replacement. Also detect in-place edits and
			// never follow symlinks, even when the target is a trace.
			if !info.Mode().IsRegular() || info.Size() != item.file.Size() ||
				!info.ModTime().Equal(item.file.ModTime()) || !os.SameFile(info, item.file) {
				result.Skipped++
				continue
			}
			err = os.Remove(path)
		}
		if errors.Is(err, os.ErrNotExist) {
			result.Skipped++
			continue
		}
		if err != nil {
			result.Failed++
			continue
		}
		delete(traceStore.summaries, item.id)
		delete(traceStore.conversations, item.id)
		result.Deleted++
		result.Size += info.Size()
	}
	if result.Deleted > 0 {
		return result, saveIndexLocked()
	}
	return result, nil
}
