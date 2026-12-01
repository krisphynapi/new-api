# spec 054 · 任务清单

- [ ] T1 落盘 spec.md / tasks.md
- [ ] T2 后端：`controller/user_stats.go`（用户统计只读接口，实时聚合零存储）
- [ ] T3 后端：`model/ad_submit_stats.go`（提交频率批量计算）
- [ ] T4 后端：`controller/advertisement.go` 补 (a) placement_names + (b) submit_stats
- [ ] T5 后端：路由注册 `GET /api/user/admin/stats`（RootAuth）
- [ ] T6 后端编译：go vet + go build rc=0
- [ ] T7 前端：`features/users/stats/` 用户统计页（总览卡 + 榜单 + 序列图）
- [ ] T8 前端：路由 `/users/stats` + 侧边栏项
- [ ] T9 前端：`ads/admin/index.tsx` 审核卡片补 (a) 放置位置 (b) 提交频率 + 五要素网格排版
- [ ] T10 前端：`ads/api.ts` / `types.ts` 补新字段类型
- [ ] T11 i18n：7 语言补 key
- [ ] T12 前端构建：★ 先 bun build 再 go build（embed）
- [ ] T13 tsgo 类型检查
- [ ] T14 部署 test 容器 + healthz
- [ ] T15 API E2E：统计接口数据与直接查库一致 + 权限 403
- [ ] T16 浏览器 E2E：统计页渲染 + 审核页五要素全可见 + 375px 不溢出
- [ ] T17 commit + push GitCode + 校验
- [ ] T18 写记忆
