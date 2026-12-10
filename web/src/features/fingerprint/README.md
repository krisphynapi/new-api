# 模型指纹检测（/fingerprint）

判断某个分组下的某个模型「最像参考库里的哪个模型」。方法是让模型凭第一反应写约 300 个 1–355 的整数，比较这组数的分布特征。

## 组成

| 位置 | 作用 |
|---|---|
| `vendor/shared/` | 原样移植自 [Dubias](https://github.com/Ikaleio/dubias)（MIT）：`challenge-browser`（出题）、`fingerprint-core` / `positional` / `shared-detector`（评分）、`detector-codec`（读二进制）。改算法会让结论和官方页面不可比。 |
| `lib/detector.ts` | 拉 `/api/fingerprint/detector`（后端已解压）+ `/api/fingerprint/bundle`（模型清单）。进程内只加载一次。 |
| `lib/score.ts` | 评分入口，`allowPartial` 打开：1–2 条有效回答也给排名，只是没有置信度。 |
| `api.ts` | 目录 / 采样 / 记录三个接口的封装。 |
| `index.tsx` | 页面：选分组和模型 → 3 条并发采样 → 评分 → 落一条公开记录。 |

## 后端接口

| 方法 | 路径 | 鉴权 | 说明 |
|---|---|---|---|
| GET | `/api/fingerprint/detector` | 无 | 解压后的 `shared_detector.bin`，服务端缓存 6 小时 |
| GET | `/api/fingerprint/bundle` | 无 | 模型清单（显示名 / 家族 / 参考条数） |
| GET | `/api/fingerprint/records` | 无 | 公开测试记录，支持 `limit/offset/group/model` |
| GET | `/api/fingerprint/catalog` | 登录 | 分组 → 可用模型 |
| POST | `/api/fingerprint/sample` | 登录 | 用该分组下该模型的渠道发一道题，返回原文 |
| POST | `/api/fingerprint/records` | 登录 | 写一条记录（测试人只入库，不对外） |

## 采样怎么走

`controller/fingerprint.go` 按渠道类型直接请求上游，不经过计费链路、不写消费日志：

- Anthropic（type 14）→ `/v1/messages`，`x-api-key`
- Gemini（type 24）→ `/v1beta/models/{model}:generateContent`，`key` 查询参数
- 其余按 OpenAI 兼容处理 → `/v1/chat/completions`，`Bearer`

渠道配了模型映射时用映射后的模型名。同一分组下有多条渠道时最多试 2 条，全失败才报错。

## 记录口径

`fingerprint_records` 只存：分组、模型、结论、置信度、有效样本数、前 10 名候选快照、时间。
`user_id` / `username` 入库但接口永远不返回——记录公开，测试人不公开。
