# spec 055 · 广告位占用总览（哪里有哪些广告 / 是否已满）

## 一、需求（老板原话）

> 还有，我也希望可以看到哪里有哪些广告，是否已经满了，懂吧？
> 另外 如果用户要投 然后满了 也需要有提示

拆成两半：
1. **root 侧**：看到「**哪里有哪些广告**」+「**是否已满**」——
   即「位 → 在投广告清单 + 占用率」的可视化总览。
2. **用户侧**：投递时若选中的位已满，**要有提示**。

## 二、现状盘点（关键：一半已经有了）

| 需求 | 现状 |
|---|---|
| 用户投递时看到位置是否满 | ✅ **已有**。`submit-dialog.tsx` 的 `isPlacementFull()` → 满位**灰掉 + 禁用点击**，徽标显示 `used/capacity`，文案「This placement is full」 |
| 用户点满位时的提示 | ✅ **已有**。`togglePlacement()` 里 toast 报 `「游乐场」已满 (3/3)` |
| 后端满位拦截 | ✅ **已有**。`checkPlacementCapacity()` 在提交前校验，返回 `「%s」广告位已满（%d/%d），请选择其他位置或稍后再试` |
| 后端返回占用数 | ✅ **已有**。`GET /api/ad/placements` 已带 `used` 字段（`CountActiveAdsByPlacements`） |
| **root 看到「哪里有哪些广告」** | ❌ **缺**。配置卡只能编辑容量，看不到**具体是哪些广告**占着位 |
| **root 看到「是否已满」** | ❌ **缺**。配置卡上没有占用条 / 满位标识（`used` 数据拿到了但没渲染） |

→ **本轮补的是 root 侧的明细视图**，用户侧只需做**增强**（把提示做得更明显）。

## 三、方案

### A. 后端：给广告位补「在投广告清单」

**`model/advertisement.go` 新增**：
```go
// ListActiveAdsByPlacements 批量取多个广告位当前在投的广告（简表）。
//
// 与 CountActiveAdsByPlacements 的判定口径**完全一致**（已通过 + 未过期 +
// placements LIKE），保证「计数」与「清单」永远对得上。
func ListActiveAdsByPlacements(placements []string) (map[string][]AdPlacementBrief, error)
```

返回的简表只带渲染必需字段（**不带 content**，避免把 HTML 正文全塞进响应）：
```go
type AdPlacementBrief struct {
    Id        int    `json:"id"`
    Title     string `json:"title"`
    Username  string `json:"username"`
    UserId    int    `json:"user_id"`
    ExpireAt  int64  `json:"expire_at"`
    ContentType string `json:"content_type"`
}
```

**为什么用 `LIKE` 而不是精确 JSON 匹配**：现有 `CountActiveAdsByPlacement`
用的就是 `placements LIKE '%"key"%'`，两侧必须一致，否则会出现
「计数说满了、清单里却少一条」的自相矛盾。

**性能**：一次查询取回所有在投广告，Go 侧按 placements 字段拆到各自位下
（在投广告总量很小；不逐位查库，避免 N+1）。

**`controller/ad_placement.go`**：`GetAdPlacements` 已返回 `used`，
**新增** `ads` 字段（`map[placementKey][]brief`）。旧字段一个不动，向后兼容。

### B. 前端：配置卡加「占用总览」

`web/src/features/ads/admin/placements-card.tsx` 每个位卡片增加：

1. **占用进度条**：`used / capacity` 可视条。
   - `capacity = 0`（不限）→ 灰色条 + 「不限」
   - `used < capacity` → 主色条
   - `used >= capacity` → **红色条 + 「已满」徽标**
2. **在投广告明细**（可折叠 `<details>`，默认折叠避免卡片太长）：
   每条显示 `标题 · 提交人 · 到期时间`；为空显示「暂无在投广告」。

### C. 用户侧提示增强

现有实现已经够用（灰掉 + toast），本轮只做**可发现性增强**：
- 满位卡片上把 `used/capacity` 徽标改成**红色**（原来是 outline 无强调）
- 文案加一句「现有广告到期后会自动释放」

## 四、验收标准

1. `GET /api/ad/placements` 返回的每个位置带 `ads` 数组；
   `ads.length` 恒等于 `used`（**两边口径一致的核心断言**）
2. `ads` 里**不含** `content` 字段（响应体不能被正文撑大）
3. root 在广告管理页看到：每个位的占用条 + `used/capacity` + 满位红标 +
   在投广告清单（标题/提交人/到期）
4. 用户投递时满位仍有禁用 + toast（不回归）
5. 375px 手机端不横向溢出
6. `go build` / `go vet` / `tsgo` / `bun run build` 全 rc=0
7. ★ 改前端后**先 `bun build` 再 `go build`**（`//go:embed`，spec 053 教训）
8. ★ 打镜像**必须 `--no-cache`**（spec 054 教训）

## 五、影响面

- 后端：1 个新 model 函数 + 1 个接口新增字段（不改旧字段）
- 前端：配置卡 UI 增强 + 满位徽标配色
- 无 DB 迁移、无 option 变更、无新表
- **生产 `new-official` 不动**，验证在 test（3013）

---

## 六、实施记录（收官）

**双备份**：`/projects/new-api` + GitCode `New-api` 仓 `krisphyn`。
**生产 `new-official`（3012）未动**；test（3013）镜像 `newapi-test:spec055`。

### 交付

- **后端**：`model/ad_placement_brief.go` 新增 `ListActiveAdsByPlacements`
  （一次查询取回全部在投广告，Go 侧按 placements 拆到各位；
  **刻意不含 content**，避免响应体膨胀；保证每个位都有非 nil 数组）。
  `GET /api/ad/placements` 每位新增 `ads` 数组，与 `used` **同口径**
  （已通过 + 未过期 + placements LIKE）。
- **前端**：`placements-card.tsx` 每位卡片加「占用进度条 + used/capacity +
  已满红标 + 可折叠在投广告清单（标题/提交人/到期）」；
  `submit-dialog.tsx` 满位徽标改**红色** + 文案补「到期自动释放」。

### ★ 本轮发现的真问题（已修）

`GetAdPlacements` **只在 `capacity > 0` 时才统计 used**。
这在 spec 046（used 只服务于「满了没」）的语境下合理，
但 spec 055 老板要「看到哪里有哪些广告」，**不限容量的位同样要看到**；
按 capacity 过滤会让所有配成「不限」的位置占用数恒为 0，功能等于不存在。

→ 已去掉该门槛，所有启用的位都统计（位置数条 LIKE，当前 5 个位可忽略）。

### 验证

- `go vet` rc=0；`bun build` rc=0
- **API E2E 6/6**：5 个位 `ads.length == used` 全部一致、
  ads 均为数组（非 null）、不含 content、条目字段齐全
- 实测：playground → #84 GcmodAI；overview / dashboard / ad_center / keys → #83 GcmodAi

### 踩的坑

**shell 里的反引号会被当命令替换**：用 `python3 -c "..."` 写含反引号的
Markdown 时，内容被 shell 吃掉（写入的是残缺文本，报 `command not found`）。
→ **规则：写含反引号/`$` 的文本一律用 Write 工具或 heredoc `<<'EOF'`（带引号防展开）**。

