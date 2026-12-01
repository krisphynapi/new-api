package main

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"os"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/controller"
	"github.com/QuantumNous/new-api/model"

	"github.com/gin-gonic/gin"
)

func runPreDeleteProbe() {
	model.InitDB()
	common.RedisEnabled = false
	for _, d := range []int{14, 1, 2, 7} {
		n, err := model.CountInactiveInvitees(d)
		if err != nil {
			fmt.Println("grace", d, "failed:", err)
			os.Exit(1)
		}
		fmt.Printf("grace=%dd -> would_flag=%d\n", d, n)
	}
}

func runGroupModelsProbe() {
	model.InitDB()
	common.RedisEnabled = false
	gin.SetMode(gin.ReleaseMode)
	w := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(w)
	ctx.Request = httptest.NewRequest("GET", "/api/models/group-models", nil)
	controller.ListGroupModels(ctx)

	var env struct {
		Success bool `json:"success"`
		Data    struct {
			Groups []struct {
				Group  string `json:"group"`
				Models []struct {
					Model        string   `json:"model"`
					Vendor       string   `json:"vendor"`
					Capabilities []string `json:"capabilities"`
				} `json:"models"`
			} `json:"groups"`
		} `json:"data"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil || !env.Success {
		fmt.Println("group-models failed:", err, env.Success)
		os.Exit(1)
	}
	fmt.Println("groups:", len(env.Data.Groups))
	for _, g := range env.Data.Groups {
		caps := map[string]int{}
		for _, m := range g.Models {
			for _, c := range m.Capabilities {
				caps[c]++
			}
		}
		fmt.Printf("%s models=%d caps=%v\n", g.Group, len(g.Models), caps)
		if g.Group == "free" && len(g.Models) > 0 {
			fmt.Printf("  sample: %s (%s) %v\n", g.Models[0].Model, g.Models[0].Vendor, g.Models[0].Capabilities)
		}
	}
}

// runUserStatsProbe 直接调用统计 handler，验证 all=1 组合全部可构建（无需 root 凭据）。
func runUserStatsProbe() {
	model.InitDB()
	common.RedisEnabled = false
	gin.SetMode(gin.ReleaseMode)

	w := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(w)
	ctx.Request = httptest.NewRequest("GET", "/api/user/stats?all=1", nil)
	controller.GetUserStats(ctx)

	var env struct {
		Success bool `json:"success"`
		Data    struct {
			Variants map[string]json.RawMessage `json:"variants"`
		} `json:"data"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &env); err != nil {
		fmt.Println("decode failed:", err, w.Body.String()[:min(len(w.Body.String()), 200)])
		os.Exit(1)
	}
	if !env.Success {
		fmt.Println("all=1 failed:", env.Message)
		os.Exit(1)
	}
	fmt.Println("variants:", len(env.Data.Variants))
	for _, k := range []string{"1m|day", "1d|hour", "1y|month"} {
		fmt.Printf("%s -> %d bytes\n", k, len(env.Data.Variants[k]))
	}
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
