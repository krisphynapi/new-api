# spec 053 · 任务清单

- [ ] T1 落盘 spec.md / tasks.md（本文件）
- [ ] T2 `service/rankings.go`：赞助榜改 `GetSponsorTotals(0, 0)` + 注释更新
- [ ] T3 `model/usedata_rankings.go`：`GetSponsorTotals` 注释更新（函数体不动）
- [ ] T4 `sponsor-section.tsx`：删 PERIOD_LABEL + 副标题改固定文案
- [ ] T5 i18n 7 语言补 2 key（全时段累计文案 + All time）
- [ ] T6 服务器上传 + grep 校验（pscp 逐文件）
- [ ] T7 `go build` + `go vet` rc=0
- [ ] T8 `bun run build` rc=0
- [ ] T9 test 容器重建镜像 + 换容器
- [ ] T10 API E2E：4 个 period 的 sponsors 完全一致
- [ ] T11 无头浏览器：切 period 赞助榜不变、副标题无周期字样
- [ ] T12 回归：热门用户仍随 period 变化
- [ ] T13 本地 commit + push GitCode + 校验
- [ ] T14 追加 `.workbuddy/memory/2026-10-11.md`
