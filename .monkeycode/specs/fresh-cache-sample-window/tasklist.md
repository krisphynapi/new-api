# Implementation Tasklist: fresh-cache-sample-window

## Task 1: 改造 recentCacheHitRate 的时间窗与样本上限
- 文件：`model/cache_hit_rate.go`
- 新增包内常量 `cacheHitSampleWindowHours = 2`、`cacheHitSampleLimit = 30`
- 查询追加 `created_at >= now-2h`（cutoff 用 `time.Now().Add(-2h).Unix()`，与 Log.created_at 秒级一致）
- `LIMIT` 由 200 改为 `cacheHitSampleLimit`
- 计算前判定 `len(logs) < cacheHitSampleLimit` 时返回 `nil`
- 保留 trim（>6 去头尾各 3）、token 占比公式、`other` 解析失败按 0 计入
- 验证：`go build ./model/...`

## Task 2: 新增单元测试
- 文件：`model/cache_hit_rate_test.go`（新增）
- 覆盖：时间窗外样本排除、样本上限 30、样本不足返回 nil、30 条返回非空、trim 极值与 ≤6 条、other 解析失败、两维度一致
- 验证：`go test ./model/ -run TestRecentCacheHitRate -count=1`

## Task 3: 构建与部署 test
- 在 golang 容器编译新二进制（内嵌已构建 web/dist）
- 构建镜像 `newapi:krisphyn-1.5.4-ui`
- 蓝绿部署到 test 3039（保留旧容器回滚）
- 验证：容器健康、`/api/perf-metrics/cache-hit-rates` 对样本不足分组返回 null

## Task 4: 上生产（用户确认后）
- 用 test 验证通过的镜像重建生产 3036
- 验证 api.krisphyn.cc 200、缓存命中率接口正常
- 清理临时回滚容器

## Task 5: 收尾
- 提交实现代码（不含 bun.lock）
- 更新任务状态
