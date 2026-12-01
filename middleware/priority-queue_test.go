package middleware

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/setting"
	"github.com/gin-gonic/gin"
)

func setPriorityMiddlewareOption(t *testing.T, cfg setting.PriorityQueueSetting) {
	t.Helper()
	raw, err := json.Marshal(cfg)
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	common.OptionMapRWMutex.Lock()
	if common.OptionMap == nil {
		common.OptionMap = map[string]string{}
	}
	common.OptionMap[setting.PriorityQueueOptionKey] = string(raw)
	common.OptionMapRWMutex.Unlock()
	setting.RefreshPriorityQueueActive()
	t.Cleanup(func() {
		common.OptionMapRWMutex.Lock()
		delete(common.OptionMap, setting.PriorityQueueOptionKey)
		common.OptionMapRWMutex.Unlock()
		setting.RefreshPriorityQueueActive()
	})
}

func newPriorityTestRouter(release <-chan struct{}) *gin.Engine {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.POST("/v1/chat/completions", func(c *gin.Context) {
		c.Set(string(constant.ContextKeyTokenGroup), "free")
	}, PriorityQueue(), func(c *gin.Context) {
		if release != nil {
			<-release
		}
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})
	return router
}

func TestPriorityQueueMiddlewareDisabledPassesThrough(t *testing.T) {
	setPriorityMiddlewareOption(t, setting.PriorityQueueSetting{
		Enabled:            false,
		DefaultConcurrency: 1,
	})
	router := newPriorityTestRouter(nil)
	for i := 0; i < 3; i++ {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		router.ServeHTTP(w, req)
		if w.Code != http.StatusOK {
			t.Fatalf("request %d: status = %d, want 200", i, w.Code)
		}
	}
}

func TestPriorityQueueMiddlewareRejectsWhenFull(t *testing.T) {
	setPriorityMiddlewareOption(t, setting.PriorityQueueSetting{
		Enabled: true,
		Groups: map[string]setting.PriorityGroupRule{
			"free": {Concurrency: 1},
		},
	})
	release := make(chan struct{})
	router := newPriorityTestRouter(release)
	done := make(chan struct{})
	go func() {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
		router.ServeHTTP(w, req)
		close(done)
	}()
	// 等第一个请求占住唯一的槽位。
	time.Sleep(80 * time.Millisecond)

	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	router.ServeHTTP(w, req)
	if w.Code != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429", w.Code)
	}
	if got := w.Header().Get("Retry-After"); got != "1" {
		t.Fatalf("Retry-After = %q, want 1", got)
	}

	close(release)
	<-done
	// 槽位释放后又能通过。
	w = httptest.NewRecorder()
	req = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	router.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("after release: status = %d, want 200", w.Code)
	}
}
