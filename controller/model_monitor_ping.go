package controller

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	"github.com/QuantumNous/new-api/pkg/perf_metrics"
	"github.com/gin-gonic/gin"
)

// 模型监控「测活」：直接拿渠道自己的上游 Key 打上游，不经过本站中转、
// 不经过用户令牌、不做任何计费 —— 测的是「这条上游通不通」，
// 不是「本站能不能替这个用户转发」。
//
// 历史：早期版本是让本服务以自己域名发起一次正式请求（nginx → 本服务 → 上游），
// 那条链会把用户余额、用户所属分组、本站限流一起卷进来，导致上游明明可用却报
// 「Insufficient account balance」这类与上游无关的错。现已废弃。
// 下面 modelMonitorPingBaseUrl* 这组常量只为兼容历史 option 保留，不再参与测活。

const (
	// modelMonitorPingBaseUrlOptionKey 测活入口（自己域名），默认 test.krisphyn.cc。
	modelMonitorPingBaseUrlOptionKey = "model_monitor_ping_base_url"
	// modelMonitorPingDefaultBaseUrl 默认测活入口（走公网域名，验证完整中转链）。
	modelMonitorPingDefaultBaseUrl = "https://test.krisphyn.cc"
	// modelMonitorPingTimeout 单次测活总超时。
	modelMonitorPingTimeout = 60 * time.Second
	// modelMonitorPingIntervalOptionKey 测活共享速率限制间隔（秒）。全站所有用户共享。
	modelMonitorPingIntervalOptionKey = "model_monitor_ping_interval"
	// modelMonitorPingDefaultInterval 默认间隔（秒）= 60，即 1 分钟内全站只能测活一次。
	modelMonitorPingDefaultInterval = 60
	// modelMonitorPingGroupOptionKey 测活结果计入 perf_metrics 时使用的分组（root 后台可配，默认 free）。
	modelMonitorPingGroupOptionKey = "model_monitor_ping_group"
	// modelMonitorPingDefaultGroup 默认测活计入分组。
	modelMonitorPingDefaultGroup = "free"
)

// 各类型默认测活频率：图片/音频更贵更慢，默认间隔更长；other 为无法归类的模型。
var defaultPingTypeLimits = map[string]pingLimit{
	"chat":  {Count: 1, Window: 60},
	"image": {Count: 1, Window: 300},
	"audio": {Count: 1, Window: 300},
	// 视频生成最慢，与图像同级限流（spec 181）
	"video": {Count: 1, Window: 300},
	"other": {Count: 1, Window: 120},
}

// 测活限流状态（内存）：全站按模型共享。某模型在间隔内被任一管理员测活过，
// 其他人（以及本人）都必须等待倒计时结束才能再次测活。
// 仅当一次测活被放行（未触发限流）时才写入时间戳，被限流的点击不改变窗口，
// 因此倒计时不会被无效点击重置。
var (
	modelPingMu     sync.Mutex
	modelPingStates = map[string]pingState{}
	pingStateLoad   sync.Once
)

// modelMonitorPingStateOptionKey 持久化测活状态（最近调用时间/窗口/结果），重启后仍可显示倒计时。
const modelMonitorPingStateOptionKey = "model_monitor_ping_state"

// pingLimit 测活频率：window 秒内最多 count 次（全站按模型共享）。
type pingLimit struct {
	Count  int   `json:"count"`
	Window int64 `json:"window"`
}

// ensurePingStateLoaded 首次访问时从 option 恢复测活状态（进程重启后倒计时不丢失）。
func ensurePingStateLoaded() {
	pingStateLoad.Do(func() {
		raw := strings.TrimSpace(common.OptionMap[modelMonitorPingStateOptionKey])
		if raw == "" {
			return
		}
		stored := map[string]pingState{}
		if common.UnmarshalJsonStr(raw, &stored) != nil {
			return
		}
		modelPingMu.Lock()
		for name, s := range stored {
			if existing, ok := modelPingStates[name]; !ok || s.LastAt > existing.LastAt {
				modelPingStates[name] = s
			}
		}
		modelPingMu.Unlock()
	})
}

// persistPingStates 将当前测活状态写回 option，保证重启后仍能显示上次状态。
func persistPingStates() {
	modelPingMu.Lock()
	snapshot := make(map[string]pingState, len(modelPingStates))
	for name, s := range modelPingStates {
		snapshot[name] = s
	}
	modelPingMu.Unlock()
	if b, err := common.Marshal(snapshot); err == nil {
		_ = model.UpdateOption(modelMonitorPingStateOptionKey, string(b))
	}
}

// pingState 保存某模型最近测活记录与结果，供前端显示倒计时和上次测活状态。
type pingState struct {
	LastAt     int64   `json:"last_at"`
	Pings      []int64 `json:"pings,omitempty"`
	Limit      int     `json:"limit"`
	Window     int64   `json:"window"`
	Success    bool    `json:"success"`
	Status     string  `json:"status,omitempty"`
	Message    string  `json:"message,omitempty"`
	TTFTMs     int64   `json:"ttft_ms,omitempty"`
	TotalMs    int64   `json:"total_ms,omitempty"`
	Throughput float64 `json:"throughput,omitempty"`
	ByUserID   int     `json:"by_user_id,omitempty"`
	ByUsername string  `json:"by_username,omitempty"`
}

// loadPingSettings 从 model_monitor_config 读取测活开关、默认频率与按模型覆盖频率。
// 兼容旧配置：pingInterval（秒）→ {count:1, window}；pingLimits 的数值 → {count:1, window}。
func loadPingSettings() (enabled bool, def pingLimit, perModel, typeLimits map[string]pingLimit) {
	enabled = true
	def = pingLimit{Count: 1, Window: pingIntervalSeconds()}
	perModel = map[string]pingLimit{}
	typeLimits = map[string]pingLimit{}
	for k, v := range defaultPingTypeLimits {
		typeLimits[k] = v
	}
	raw := strings.TrimSpace(common.OptionMap["model_monitor_config"])
	if raw == "" {
		return
	}
	var m struct {
		PingEnabled    *bool                      `json:"pingEnabled"`
		PingLimit      *pingLimit                 `json:"pingLimit"`
		PingInterval   int64                      `json:"pingInterval"`
		PingLimits     map[string]json.RawMessage `json:"pingLimits"`
		PingTypeLimits map[string]json.RawMessage `json:"pingTypeLimits"`
	}
	if common.UnmarshalJsonStr(raw, &m) != nil {
		return
	}
	if m.PingEnabled != nil {
		enabled = *m.PingEnabled
	}
	if m.PingInterval > 0 {
		def.Window = m.PingInterval
	}
	if m.PingLimit != nil && m.PingLimit.Count > 0 && m.PingLimit.Window > 0 {
		def = *m.PingLimit
	}
	for name, rawLimit := range m.PingLimits {
		var legacy int64
		if common.Unmarshal(rawLimit, &legacy) == nil && legacy > 0 {
			perModel[name] = pingLimit{Count: 1, Window: legacy}
			continue
		}
		var l pingLimit
		if common.Unmarshal(rawLimit, &l) == nil && l.Count > 0 && l.Window > 0 {
			perModel[name] = l
		}
	}
	for kind, rawLimit := range m.PingTypeLimits {
		var l pingLimit
		if common.Unmarshal(rawLimit, &l) == nil && l.Count > 0 && l.Window > 0 {
			typeLimits[kind] = l
		}
	}
	return
}

// pingLimitFor 计算某模型实际生效的测活频率。
// 优先级：后台按模型配置 > 渠道 ModelPingLimit > 全站默认。
func pingLimitFor(modelName, kind string, def pingLimit, perModel, typeLimits, channelLimits map[string]pingLimit) pingLimit {
	if l, ok := perModel[modelName]; ok && l.Count > 0 && l.Window > 0 {
		return l
	}
	if l, ok := typeLimits[kind]; ok && l.Count > 0 && l.Window > 0 {
		return l
	}
	if l, ok := channelLimits[modelName]; ok && l.Window > 0 {
		return l
	}
	return def
}

// loadChannelPingLimits 聚合所有渠道为该模型配置的 ModelPingLimit（取最大值，即最严格）。
func loadChannelPingLimits() map[string]pingLimit {
	out := map[string]pingLimit{}
	channels, err := model.GetAllChannels(0, 10000, true, false)
	if err != nil {
		return out
	}
	for _, ch := range channels {
		os := ch.GetOtherSettings()
		if os.ModelPingLimit == nil {
			continue
		}
		for name, v := range os.ModelPingLimit {
			if v > out[name].Window {
				out[name] = pingLimit{Count: 1, Window: v}
			}
		}
	}
	return out
}

// prunePings 去掉窗口外的调用时间戳。
func prunePings(pings []int64, cutoff int64) []int64 {
	out := pings[:0]
	for _, ts := range pings {
		if ts > cutoff {
			out = append(out, ts)
		}
	}
	return out
}

// tryAcquireModelPing 全站按模型测活限流（窗口内次数）。返回 ok 是否放行、wait 还需等待秒数。
// 关键：只有放行的调用才写入时间戳；被限流的调用不改状态，倒计时不会被无效点击重置。
func tryAcquireModelPing(modelName string) (ok bool, waitSeconds int64) {
	if modelName == "" {
		return true, 0
	}
	ensurePingStateLoaded()
	enabled, def, perModel, typeLimits := loadPingSettings()
	if !enabled {
		return false, 0
	}
	limit := pingLimitFor(modelName, pingKindForModel(modelName), def, perModel, typeLimits, loadChannelPingLimits())
	modelPingMu.Lock()
	now := time.Now().Unix()
	s := modelPingStates[modelName]
	s.Pings = prunePings(s.Pings, now-limit.Window)
	if len(s.Pings) >= limit.Count {
		wait := s.Pings[0] + limit.Window - now
		modelPingMu.Unlock()
		if wait < 1 {
			wait = 1
		}
		return false, wait
	}
	s.Pings = append(s.Pings, now)
	s.LastAt = now
	s.Limit = limit.Count
	s.Window = limit.Window
	modelPingStates[modelName] = s
	modelPingMu.Unlock()
	persistPingStates()
	return true, 0
}

// recordPingResult 写入某模型最近一次测活的最终结果（保留放行时的时间戳与频率）。
func recordPingResult(modelName string, res pingState) {
	modelPingMu.Lock()
	s := modelPingStates[modelName]
	if s.LastAt == 0 {
		s.LastAt = time.Now().Unix()
	}
	s.Success = res.Success
	s.Status = res.Status
	s.Message = res.Message
	s.TTFTMs = res.TTFTMs
	s.TotalMs = res.TotalMs
	s.Throughput = res.Throughput
	s.ByUserID = res.ByUserID
	s.ByUsername = res.ByUsername
	modelPingStates[modelName] = s
	modelPingMu.Unlock()
	persistPingStates()
}

// pingSnapshot 读取某模型当前测活窗口（供响应回显倒计时）。
func pingSnapshot(modelName string) (lastAt int64, pings []int64, limit pingLimit) {
	modelPingMu.Lock()
	defer modelPingMu.Unlock()
	s := modelPingStates[modelName]
	return s.LastAt, append([]int64(nil), s.Pings...), pingLimit{Count: s.Limit, Window: s.Window}
}

// ModelMonitorPingState 返回所有测活过的模型状态：上次测活时间、当前间隔、上次结果。
// 前端用它显示「全站倒计时 + 上次测活状态」。
func ModelMonitorPingState(c *gin.Context) {
	ensurePingStateLoaded()
	modelPingMu.Lock()
	snapshot := make(map[string]pingState, len(modelPingStates))
	for name, s := range modelPingStates {
		snapshot[name] = s
	}
	modelPingMu.Unlock()
	// 频率以当前配置为准（管理员可能刚改过），并裁掉窗口外的旧调用。
	enabled, def, perModel, typeLimits := loadPingSettings()
	channelLimits := loadChannelPingLimits()
	now := time.Now().Unix()
	for name, s := range snapshot {
		limit := pingLimitFor(name, pingKindForModel(name), def, perModel, typeLimits, channelLimits)
		s.Limit = limit.Count
		s.Window = limit.Window
		s.Pings = prunePings(s.Pings, now-limit.Window)
		snapshot[name] = s
	}
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"enabled": enabled,
		"data":    snapshot,
	})
}

// ModelMonitorConfig 只返回模型监控配置，避免设置页拉取全部 option（更快）。
func ModelMonitorConfig(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"data":    common.OptionMap["model_monitor_config"],
	})
}

// ModelMonitorModels 返回当前有启用渠道的模型名，供设置页配置每模型测活间隔。
func ModelMonitorModels(c *gin.Context) {
	models := model.GetEnabledModels()
	sort.Strings(models)
	c.JSON(http.StatusOK, gin.H{"success": true, "data": models})
}

// pingIntervalSeconds 读取测活限流间隔（秒），未配置回退默认 60。
func pingIntervalSeconds() int64 {
	raw := strings.TrimSpace(common.OptionMap[modelMonitorPingIntervalOptionKey])
	if raw == "" {
		return modelMonitorPingDefaultInterval
	}
	n, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || n <= 0 {
		return modelMonitorPingDefaultInterval
	}
	return n
}

type pingRequest struct {
	Model string `json:"model"`
}

type pingResponse struct {
	Success    bool    `json:"success"`
	Message    string  `json:"message,omitempty"`
	Status     string  `json:"status,omitempty"`     // ok / error
	TTFTMs     int64   `json:"ttft_ms,omitempty"`    // 首字延迟（毫秒）
	TotalMs    int64   `json:"total_ms,omitempty"`   // 总耗时
	Throughput float64 `json:"throughput,omitempty"` // 吞吐（token/秒）
	LastAt     int64   `json:"last_at,omitempty"`    // 本次测活放行时间（Unix 秒）
	Pings      []int64 `json:"pings,omitempty"`      // 窗口内的测活时间戳
	Limit      int     `json:"limit,omitempty"`      // 窗口内最多测活次数
	Window     int64   `json:"window,omitempty"`     // 限流窗口（秒）
}

// ModelMonitorPing 对指定模型发一个真实请求，走自己的域名验证整条中转链。
// 仅 root 可调用（防扒接口）。返回首字延迟、状态、吞吐。
func ModelMonitorPing(c *gin.Context) {
	var req pingRequest
	if err := c.ShouldBindJSON(&req); err != nil || strings.TrimSpace(req.Model) == "" {
		c.JSON(http.StatusBadRequest, pingResponse{Success: false, Message: "model is required"})
		return
	}

	// 后台未开启测活时，直接拦截接口（即使绕过前端隐藏按钮也无法调用）。
	if enabled, _, _, _ := loadPingSettings(); !enabled {
		c.JSON(http.StatusForbidden, pingResponse{
			Success: false,
			Message: "测活功能还未开启",
			Status:  "error",
		})
		return
	}

	// 限流：全站按模型共享窗口。window 秒内最多 count 次，任何用户测过都会占用名额；
	// 只有放行的测活才计时，被限流的点击不会重置倒计时。
	if ok, wait := tryAcquireModelPing(req.Model); !ok {
		c.JSON(http.StatusTooManyRequests, pingResponse{
			Success: false,
			Message: fmt.Sprintf("测活频率过高：请 %d 秒后再试", wait),
			Status:  "error",
		})
		return
	}

	// 走系统内部渠道测试：与「渠道测试」一致，直接选渠道→适配器→上游，
	// 不依赖任何用户令牌，也不会在 root 账号下创建密钥。
	group := resolvePingGroup(req.Model)
	status, ttftMs, totalMs, throughput, errMsg := pingModelInternal(req.Model, group)
	ok := status == "ok"
	message := resultMessage(status)
	// 成功时也带上「实际测的是哪条渠道」——否则用户无法判断这次测活
	// 验证的到底是哪条上游，出问题时也无从对照「渠道测试」的结论。
	if errMsg != "" {
		message = errMsg
	}
	// 测活请求计入 perf_metrics，使成功率/延迟/吞吐反映在模型监控统计中
	// （点测活成功，模型成功率会上升）。group 由 root 在后台配置，默认取测活 token 的组。
	userId := c.GetInt("id")
	username := c.GetString("username")
	recordPingPerf(req.Model, group, ok, ttftMs, totalMs, throughput)
	recordPingResult(req.Model, pingState{
		Success:    ok,
		Status:     status,
		Message:    message,
		TTFTMs:     ttftMs,
		TotalMs:    totalMs,
		Throughput: throughput,
		ByUserID:   userId,
		ByUsername: username,
	})
	// 审计：记录是谁在什么时候测活了哪个模型（后台审计日志可查）。
	model.RecordOperationAuditLog(
		userId, c.GetInt("role"),
		fmt.Sprintf("ping model %s: %s", req.Model, status),
		c.ClientIP(), "model_monitor.ping",
		map[string]any{"model": req.Model, "status": status, "success": ok},
		nil, nil, c,
	)
	lastAt, pings, limit := pingSnapshot(req.Model)
	c.JSON(http.StatusOK, pingResponse{
		Success:    ok,
		Status:     status,
		Message:    message,
		TTFTMs:     ttftMs,
		TotalMs:    totalMs,
		Throughput: throughput,
		LastAt:     lastAt,
		Pings:      pings,
		Limit:      limit.Count,
		Window:     limit.Window,
	})
}

func resultMessage(status string) string {
	if status == "ok" {
		return "测活成功，中转链路正常"
	}
	return "测活失败，中转链路异常"
}

// isTimeoutErr 判断是否为超时类错误（供测活报错区分）。
func isTimeoutErr(err error) bool {
	if err == nil {
		return false
	}
	var urlErr *url.Error
	if errors.As(err, &urlErr) && urlErr.Timeout() {
		return true
	}
	return strings.Contains(strings.ToLower(err.Error()), "timeout")
}

// pingGroupOptionValue 读取测活计入 perf_metrics 的分组，未配置回退默认。
func pingGroupOptionValue() string {
	g := strings.TrimSpace(common.OptionMap[modelMonitorPingGroupOptionKey])
	if g == "" {
		return modelMonitorPingDefaultGroup
	}
	return g
}

// resolvePingGroup 选择该模型实际可用的分组：优先使用后台配置的测活分组，
// 若该分组没有该模型的可用渠道，则回退到该模型已启用渠道所属的分组。
func resolvePingGroup(modelName string) string {
	configured := pingGroupOptionValue()
	groups := model.GetModelEnableGroups(modelName)
	if len(groups) == 0 {
		return configured
	}
	for _, g := range groups {
		if g == configured {
			return configured
		}
	}
	sort.Strings(groups)
	return groups[0]
}

// recordPingPerf 将一次测活结果写入 perf_metrics，使成功率/首字延迟/吞吐反映到
// 模型监控等统计页面。失败也计入（success=false，拉低成功率），成功则推高成功率。
func recordPingPerf(model, group string, ok bool, ttftMs, totalMs int64, throughput float64) {
	if model == "" {
		return
	}
	if totalMs < 0 {
		totalMs = 0
	}
	perfmetrics.Record(perfmetrics.Sample{
		Model:        model,
		Group:        group,
		LatencyMs:    totalMs,
		TtftMs:       ttftMs,
		HasTtft:      ttftMs >= 0,
		Success:      ok,
		OutputTokens: 0,
		GenerationMs: 0,
	})
}

// pingModelInternal 直接对上游测活：按分组列出该模型的可用渠道，按优先级
// 从高到低逐条发真实请求，任何一条成功即判定「这个模型的上游是通的」。
//
// 为什么不再随机挑一条：随机挑到一条欠费 / 异常的渠道会把整组判成失败，
// 而管理员在「渠道」页单独测另一条却是通的 —— 用户看到的就是自相矛盾的
// 「渠道测试成功、测活失败」。测活要回答的问题是「上游到底通不通」，
// 不是「此刻随机抽到的那条通不通」。
//
// 成本控制：最多试 pingMaxChannelsPerPing 条，第一条通了立刻停。
func pingModelInternal(modelName, group string) (status string, ttftMs, totalMs int64, throughput float64, errMsg string) {
	testUserID, err := resolveChannelTestUserID(nil)
	if err != nil {
		return "error", 0, 0, 0, "测活初始化失败: " + err.Error()
	}
	endpointType, isStream := pingEndpointFor(modelName)
	start := time.Now()

	tried := 0
	lastErr := ""
	lastGroup := ""
	for _, g := range pingCandidateGroups(modelName, group) {
		lastGroup = g
		channels := model.GetChannelsByGroupAndModel(g, modelName)
		if len(channels) == 0 {
			// 内存缓存未启用（或该组该模型走的是能力表动态匹配）时回退到单条随机。
			ch, err := model.GetRandomSatisfiedChannel(g, modelName, 0, nil)
			if err != nil {
				if lastErr == "" {
					lastErr = "选择渠道失败: " + err.Error()
				}
				continue
			}
			if ch == nil {
				continue
			}
					channels = []*model.Channel{ch}
		}
		for _, ch := range channels {
			if tried >= pingMaxChannelsPerPing {
				break
			}
			tried++
			// 上下文分组用「渠道实际所属的分组」，而不是测试用户自己的分组：
			// 两边不一致会让模型映射、分组倍率错位，测出来的是另一条链。
			res := testChannelWithGroupOverride(context.Background(), ch, testUserID, g, modelName, endpointType, isStream, false)
			if res.newAPIError == nil && res.localErr == nil {
				elapsed := time.Since(start).Milliseconds()
				return "ok", elapsed, elapsed, 0, fmt.Sprintf("渠道 #%d %s · 分组 %s", ch.Id, ch.Name, g)
			}
			msg := ""
			if res.newAPIError != nil {
				msg = res.newAPIError.Error()
			} else if res.localErr != nil {
				msg = res.localErr.Error()
			}
			if msg != "" {
				lastErr = fmt.Sprintf("渠道 #%d %s: %s", ch.Id, ch.Name, msg)
			}
			lastGroup = g
		}
	}

	if tried == 0 {
		return "error", 0, time.Since(start).Milliseconds(), 0,
			fmt.Sprintf("分组 %s 下没有可用渠道", lastGroup)
	}
	if lastErr == "" {
		lastErr = "全部候选渠道均测活失败"
	}
	return "error", 0, time.Since(start).Milliseconds(), 0, lastErr
}

// pingMaxChannelsPerPing 单次测活最多尝试的渠道条数。
// 测活要真实打上游，试太多条等于连续消耗多次额度；3 条足够覆盖「主用 + 两条备用」。
const pingMaxChannelsPerPing = 3

// pingCandidateGroups 返回该模型可用于测活的分组列表：配置分组在最前，其后是模型可用分组。
func pingCandidateGroups(modelName, configured string) []string {
	out := make([]string, 0, 4)
	seen := map[string]struct{}{}
	push := func(g string) {
		g = strings.TrimSpace(g)
		if g == "" {
			return
		}
		if _, ok := seen[g]; ok {
			return
		}
		seen[g] = struct{}{}
		out = append(out, g)
	}
	push(configured)
	groups := model.GetModelEnableGroups(modelName)
	sort.Strings(groups)
	for _, g := range groups {
		push(g)
	}
	return out
}

// pingEndpointFor 按模型类型选择渠道测试端点：chat/image/embeddings/rerank，音频走 chat 兼容端点。
func pingEndpointFor(modelName string) (endpointType string, isStream bool) {
	lower := strings.ToLower(modelName)
	if perfmetrics.ClassifyModelType(modelName) == "image" {
		return string(constant.EndpointTypeImageGeneration), false
	}
	if strings.Contains(lower, "rerank") {
		return string(constant.EndpointTypeJinaRerank), false
	}
	kind := perfmetrics.ClassifyModelType(modelName)
	if kind == "other" {
		return string(constant.EndpointTypeEmbeddings), false
	}
	if kind == "audio" {
		return testEndpointAudioSpeech, false
	}
	// 视频模型走 OpenAI 视频端点；渠道测试链路暂不支持异步视频任务，
	// 这里回落到对话端点做一次连通性验证（spec 181）。
	if kind == "video" {
		return string(constant.EndpointTypeOpenAIVideo), false
	}
	return string(constant.EndpointTypeOpenAI), true
}

// pingKindForModel 返回测活使用的端点类型：chat / image / audio / other。
func pingKindForModel(modelName string) string {
	return perfmetrics.ClassifyModelType(modelName)
}

// loadPingRequestConfig 读取测活请求体配置（存于 option model_monitor_config 的 pingRequest）。
func loadPingRequestConfig() (stream bool, randomLength int, toolCall bool) {
	stream = true
	randomLength = 20
	toolCall = false
	raw := strings.TrimSpace(common.OptionMap["model_monitor_config"])
	if raw == "" {
		return
	}
	var m struct {
		PingRequest *struct {
			Stream       *bool `json:"stream"`
			RandomLength int   `json:"randomLength"`
			ToolCall     bool  `json:"toolCall"`
		} `json:"pingRequest"`
	}
	if common.UnmarshalJsonStr(raw, &m) != nil || m.PingRequest == nil {
		return
	}
	if m.PingRequest.Stream != nil {
		stream = *m.PingRequest.Stream
	}
	if m.PingRequest.RandomLength > 0 {
		randomLength = m.PingRequest.RandomLength
	}
	toolCall = m.PingRequest.ToolCall
	return
}

// randomPingPrompt 随机拼接一段自然请求文本，长度约 length 个字符。
func randomPingPrompt(length int) string {
	if length <= 0 {
		length = 20
	}
	pool := []string{
		"请用简洁的语言介绍", "今天天气怎么样", "推荐一本值得读的书", "解释一下什么是", "写一句关于",
		"描述一下", "总结一下", "翻译成英文：", "列举三个", "为什么", "如何高效学习", "简单说明",
		"谈谈你对", "用一句话概括", "给出一段关于", "开个玩笑", "做个自我介绍", "有什么建议",
	}
	var b strings.Builder
	for b.Len() < length {
		// 每轮打乱词序，长文本也不会总是同一种拼接顺序。
		for _, i := range rand.Perm(len(pool)) {
			if b.Len() >= length {
				break
			}
			b.WriteString(pool[i])
		}
	}
	r := []rune(b.String())
	if len(r) > length {
		r = r[:length]
	}
	return string(r)
}
