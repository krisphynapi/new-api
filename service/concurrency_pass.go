package service

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/model"
	relaycommon "github.com/QuantumNous/new-api/relay/common"
	"github.com/QuantumNous/new-api/relaykit/types"

	"github.com/gin-gonic/gin"
)

// BillingSourceConcurrencyPass is the funding source for a request served by
// a dedicated concurrency day-pass group. Day passes never touch wallet,
// subscription quota, or token quota; only concurrent in-flight requests are
// limited per user + group.
const BillingSourceConcurrencyPass = "concurrency_pass"

const (
	concurrencyPassLeaseTTL           = 180 * time.Second
	concurrencyPassHeartbeatInterval  = 30 * time.Second
	concurrencyPassLeaseContextKey    = "concurrency_pass_lease"
	concurrencyPassLeaseCounterPrefix = "concurrency_pass:lease:"
	concurrencyPassGroupLeasePrefix   = "concurrency_pass:group_lease:"
	concurrencyPassRedisAcquireScript = `local userKey = KEYS[1]
local groupKey = KEYS[2]
local now = tonumber(ARGV[1])
local expiresAt = tonumber(ARGV[2])
local maxSlots = tonumber(ARGV[3])
local leaseId = ARGV[4]
local groupMember = ARGV[5]
redis.call('ZREMRANGEBYSCORE', userKey, '-inf', now)
redis.call('ZREMRANGEBYSCORE', groupKey, '-inf', now)
if redis.call('ZSCORE', userKey, leaseId) then
  redis.call('ZADD', userKey, expiresAt, leaseId)
  redis.call('ZADD', groupKey, expiresAt, groupMember)
  redis.call('PEXPIRE', userKey, 86400000)
  redis.call('PEXPIRE', groupKey, 86400000)
  return 1
end
if redis.call('ZCARD', userKey) < maxSlots then
  redis.call('ZADD', userKey, expiresAt, leaseId)
  redis.call('ZADD', groupKey, expiresAt, groupMember)
  redis.call('PEXPIRE', userKey, 86400000)
  redis.call('PEXPIRE', groupKey, 86400000)
  return 1
end
return 0`
)

type concurrencyPassLeaseState struct {
	UserId  int
	Group   string
	LeaseID string
	Slots   int
}

var (
	localPassLeaseMu     sync.Mutex
	localPassLeases      = make(map[string]map[string]time.Time) // user key -> leaseID -> expiresAt
	localPassGroupLeases = make(map[string]map[string]time.Time) // group -> member -> expiresAt
	passLeaseCounter     uint64
	passLeaseStops       sync.Map // leaseID -> chan struct{}
)

func concurrencyPassLeaseKey(userId int, group string) string {
	return concurrencyPassLeaseCounterPrefix + strconv.Itoa(userId) + ":" + strings.TrimSpace(group)
}

func concurrencyPassGroupLeaseKey(group string) string {
	return concurrencyPassGroupLeasePrefix + strings.TrimSpace(group)
}

func concurrencyPassGroupLeaseMember(userId int, leaseID string) string {
	return strconv.Itoa(userId) + ":" + leaseID
}

func newConcurrencyPassLeaseID(requestId string) string {
	requestId = strings.TrimSpace(requestId)
	if requestId != "" {
		return requestId
	}
	n := atomic.AddUint64(&passLeaseCounter, 1)
	return fmt.Sprintf("pass-%d-%d", time.Now().UnixNano(), n)
}

func concurrencyPassLeaseExpiresAt(now time.Time) time.Time {
	return now.Add(concurrencyPassLeaseTTL)
}

func pruneLocalPassLeasesLocked(key string, now time.Time) map[string]time.Time {
	leases := localPassLeases[key]
	if leases == nil {
		leases = make(map[string]time.Time)
		localPassLeases[key] = leases
	}
	for id, exp := range leases {
		if !exp.After(now) {
			delete(leases, id)
		}
	}
	return leases
}

func pruneLocalPassGroupLeasesLocked(group string, now time.Time) map[string]time.Time {
	leases := localPassGroupLeases[group]
	if leases == nil {
		leases = make(map[string]time.Time)
		localPassGroupLeases[group] = leases
	}
	for member, exp := range leases {
		if !exp.After(now) {
			delete(leases, member)
		}
	}
	return leases
}

func acquireConcurrencyPassLease(userId int, group, leaseID string, slots int) (bool, error) {
	group = strings.TrimSpace(group)
	if userId <= 0 || group == "" || leaseID == "" || slots <= 0 {
		return false, nil
	}
	now := time.Now()
	expiresAt := concurrencyPassLeaseExpiresAt(now)
	key := concurrencyPassLeaseKey(userId, group)
	member := concurrencyPassGroupLeaseMember(userId, leaseID)
	if common.RedisEnabled && common.RDB != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		res, err := common.RDB.Eval(ctx, concurrencyPassRedisAcquireScript, []string{key, concurrencyPassGroupLeaseKey(group)},
			now.UnixMilli(), expiresAt.UnixMilli(), slots, leaseID, member).Int()
		if err != nil {
			// Strict mode: never silently fall back to local memory when Redis is
			// configured but unavailable, otherwise multi-instance limits leak.
			return false, err
		}
		return res == 1, nil
	}
	localPassLeaseMu.Lock()
	defer localPassLeaseMu.Unlock()
	leases := pruneLocalPassLeasesLocked(key, now)
	groupLeases := pruneLocalPassGroupLeasesLocked(group, now)
	if _, exists := leases[leaseID]; exists {
		leases[leaseID] = expiresAt
		groupLeases[member] = expiresAt
		return true, nil
	}
	if len(leases) >= slots {
		return false, nil
	}
	leases[leaseID] = expiresAt
	groupLeases[member] = expiresAt
	return true, nil
}

func releaseConcurrencyPassLeaseRaw(userId int, group, leaseID string) error {
	group = strings.TrimSpace(group)
	if userId <= 0 || group == "" || leaseID == "" {
		return nil
	}
	key := concurrencyPassLeaseKey(userId, group)
	member := concurrencyPassGroupLeaseMember(userId, leaseID)
	if common.RedisEnabled && common.RDB != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		pipe := common.RDB.Pipeline()
		pipe.ZRem(ctx, key, leaseID)
		pipe.ZRem(ctx, concurrencyPassGroupLeaseKey(group), member)
		_, err := pipe.Exec(ctx)
		return err
	}
	localPassLeaseMu.Lock()
	defer localPassLeaseMu.Unlock()
	if leases := localPassLeases[key]; leases != nil {
		delete(leases, leaseID)
		if len(leases) == 0 {
			delete(localPassLeases, key)
		}
	}
	if groupLeases := localPassGroupLeases[group]; groupLeases != nil {
		delete(groupLeases, member)
		if len(groupLeases) == 0 {
			delete(localPassGroupLeases, group)
		}
	}
	return nil
}

func startConcurrencyPassHeartbeat(userId int, group, leaseID string, slots int) {
	stop := make(chan struct{})
	if _, loaded := passLeaseStops.LoadOrStore(leaseID, stop); loaded {
		// A previous heartbeat for this request id is still running; keep it.
		return
	}
	go func() {
		ticker := time.NewTicker(concurrencyPassHeartbeatInterval)
		defer ticker.Stop()
		for {
			select {
			case <-stop:
				return
			case <-ticker.C:
				if ok, err := acquireConcurrencyPassLease(userId, group, leaseID, slots); err != nil || !ok {
					common.SysLog(common.LogText("concurrency pass lease heartbeat failed (user=%d group=%s lease=%s): ok=%v err=%v", userId, group, leaseID, ok, err))
				}
			}
		}
	}()
}

func stopConcurrencyPassHeartbeat(leaseID string) {
	if v, ok := passLeaseStops.LoadAndDelete(leaseID); ok {
		if stop, ok := v.(chan struct{}); ok {
			close(stop)
		}
	}
}

// GetConcurrencyPassInUse returns the number of currently active in-flight
// leases for one user + group. Expired leases are ignored.
func GetConcurrencyPassInUse(userId int, group string) (int, error) {
	group = strings.TrimSpace(group)
	if userId <= 0 || group == "" {
		return 0, nil
	}
	now := time.Now()
	key := concurrencyPassLeaseKey(userId, group)
	if common.RedisEnabled && common.RDB != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		n, err := common.RDB.ZCount(ctx, key, strconv.FormatInt(now.UnixMilli(), 10), "+inf").Result()
		if err != nil {
			return 0, err
		}
		return int(n), nil
	}
	localPassLeaseMu.Lock()
	defer localPassLeaseMu.Unlock()
	leases := pruneLocalPassLeasesLocked(key, now)
	return len(leases), nil
}

// GetConcurrencyPassGroupInUse returns the number of currently active
// in-flight leases across all users for one dedicated group.
func GetConcurrencyPassGroupInUse(group string) (int, error) {
	group = strings.TrimSpace(group)
	if group == "" {
		return 0, nil
	}
	now := time.Now()
	if common.RedisEnabled && common.RDB != nil {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		n, err := common.RDB.ZCount(ctx, concurrencyPassGroupLeaseKey(group), strconv.FormatInt(now.UnixMilli(), 10), "+inf").Result()
		if err != nil {
			return 0, err
		}
		return int(n), nil
	}
	localPassLeaseMu.Lock()
	defer localPassLeaseMu.Unlock()
	leases := pruneLocalPassGroupLeasesLocked(group, now)
	return len(leases), nil
}

func concurrencyPassError(status int, msg string) *types.NewAPIError {
	return types.NewErrorWithStatusCode(errors.New(msg), types.ErrorCodeAccessDenied, status,
		types.ErrOptionWithSkipRetry(), types.ErrOptionWithNoRecordErrorLog())
}

// EnsureConcurrencyPassLease enforces the user's concurrency day-pass lease for
// the request. It is safe to call more than once for the same request: a lease
// already held for the same group is reused; if the group changed on retry the
// old lease is released before acquiring the new group's lease.
func EnsureConcurrencyPassLease(c *gin.Context, userId int, group, requestId string) *types.NewAPIError {
	group = strings.TrimSpace(group)
	if group == "" || !model.IsConcurrencyPassGroup(group) {
		return nil
	}
	if userId <= 0 {
		return concurrencyPassError(http.StatusUnauthorized, "请先登录后再使用并发日卡分组")
	}
	leaseID := newConcurrencyPassLeaseID(requestId)

	if c != nil {
		if value, exists := c.Get(concurrencyPassLeaseContextKey); exists {
			if state, ok := value.(*concurrencyPassLeaseState); ok && state != nil {
				if state.UserId == userId && state.Group == group {
					return nil
				}
				// Retry moved to another group; drop the previous lease first.
				releaseConcurrencyPassLeaseState(c, state)
			}
		}
	}

	entitlements, err := model.GetUserConcurrencyPassEntitlements(userId)
	if err != nil {
		return types.NewError(err, types.ErrorCodeQueryDataError, types.ErrOptionWithSkipRetry())
	}
	entitlement, ok := entitlements[group]
	if !ok || entitlement.Slots <= 0 {
		return concurrencyPassError(http.StatusForbidden, "当前分组需要有效的并发日卡，请先购买或续费日卡")
	}

	acquired, err := acquireConcurrencyPassLease(userId, group, leaseID, entitlement.Slots)
	if err != nil {
		common.SysLog(common.LogText("concurrency pass lease acquire failed (user=%d group=%s): %v", userId, group, err))
		return concurrencyPassError(http.StatusServiceUnavailable, "并发日卡并发校验暂不可用，请稍后重试")
	}
	if !acquired {
		return concurrencyPassError(http.StatusTooManyRequests,
			fmt.Sprintf("当前并发日卡并发已满（%d/%d 路正在使用），请等待进行中的请求结束后重试", entitlement.Slots, entitlement.Slots))
	}
	startConcurrencyPassHeartbeat(userId, group, leaseID, entitlement.Slots)
	if c != nil {
		c.Set(concurrencyPassLeaseContextKey, &concurrencyPassLeaseState{
			UserId:  userId,
			Group:   group,
			LeaseID: leaseID,
			Slots:   entitlement.Slots,
		})
	}
	return nil
}

func releaseConcurrencyPassLeaseState(c *gin.Context, state *concurrencyPassLeaseState) {
	if state == nil {
		return
	}
	stopConcurrencyPassHeartbeat(state.LeaseID)
	if err := releaseConcurrencyPassLeaseRaw(state.UserId, state.Group, state.LeaseID); err != nil {
		common.SysLog(common.LogText("concurrency pass lease release failed (user=%d group=%s lease=%s): %v", state.UserId, state.Group, state.LeaseID, err))
	}
	if c != nil {
		c.Set(concurrencyPassLeaseContextKey, nil)
	}
}

// ReleaseConcurrencyPassLease releases any lease stored on the request context.
// Middleware defers it so successful, failed, client-cancelled, and streaming
// requests all release their concurrency slot when the handler returns.
func ReleaseConcurrencyPassLease(c *gin.Context) {
	if c == nil {
		return
	}
	value, exists := c.Get(concurrencyPassLeaseContextKey)
	if !exists || value == nil {
		return
	}
	state, ok := value.(*concurrencyPassLeaseState)
	if !ok || state == nil {
		c.Set(concurrencyPassLeaseContextKey, nil)
		return
	}
	releaseConcurrencyPassLeaseState(c, state)
}

// ConcurrencyPassFunding is a zero-cost funding source. The real cost is the
// purchased day pass; usage is recorded from tokens in consume logs with quota 0.
type ConcurrencyPassFunding struct{}

func (f *ConcurrencyPassFunding) Source() string         { return BillingSourceConcurrencyPass }
func (f *ConcurrencyPassFunding) PreConsume(_ int) error { return nil }
func (f *ConcurrencyPassFunding) Settle(_ int) error     { return nil }
func (f *ConcurrencyPassFunding) Refund() error          { return nil }

// newConcurrencyPassBillingSession creates a zero-cost billing session for a
// dedicated day-pass group after verifying entitlement and acquiring a slot.
func newConcurrencyPassBillingSession(c *gin.Context, relayInfo *relaycommon.RelayInfo, preConsumedQuota int) (*BillingSession, *types.NewAPIError) {
	group := strings.TrimSpace(relayInfo.UsingGroup)
	requestID := relayInfo.RequestId
	if requestID == "" && c != nil {
		requestID = c.GetString(common.RequestIdKey)
	}
	if apiErr := EnsureConcurrencyPassLease(c, relayInfo.UserId, group, requestID); apiErr != nil {
		return nil, apiErr
	}
	session := &BillingSession{
		relayInfo: relayInfo,
		funding:   &ConcurrencyPassFunding{},
		lang:      i18n.StatedLang(c),
	}
	// No token quota and no wallet/subscription pre-consume; calling preConsume
	// only synchronizes relayInfo compatibility fields.
	if apiErr := session.preConsume(c, preConsumedQuota); apiErr != nil {
		return nil, apiErr
	}
	return session, nil
}
