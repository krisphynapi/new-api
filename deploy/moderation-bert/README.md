# 自部署内容审核适配层（moderation-bert）

为 new-api 中转站的 `content-moderation` 插件提供本地 OpenAI 兼容审核接口，替代 Qwen3Guard-Gen 0.6B（生成式护栏在共享 CPU 上 prefill 过慢，曾导致全站 500，已放弃）。

## 模型

- 仓库：[Horizon-Labs/multilingual-toxicity-small](https://huggingface.co/Horizon-Labs/multilingual-toxicity-small)（ModernBERT 141M，量化 ONNX，约 256MB），覆盖 33 种语言（含中文）。
- 模型与 tokenizer 文件位于生产机 `/data/moderation-bert/`（`model_quantized.onnx`、`tokenizer.json`、`tokenizer_config.json`、`config.json`），体积大不入库；目录以只读卷挂进容器 `/models`。
- 标签：`toxicity / severe_toxicity / obscene / threat / insult / identity_attack / sexual_explicit`。

## 阈值

| 标签 | 阈值 |
|---|---|
| toxicity / obscene / insult / identity_attack | 0.60 |
| severe_toxicity / threat / sexual_explicit | 0.50 |

输入按 `MAX_TOKENS=768` 截断；响应额外带 `category_scores`（各类概率，保留 4 位小数），供后续在拦截详情里展示命中类别。

## 并发模型（关键）

宿主是共享 vCPU（AMD EPYC），事件循环一旦被阻塞，突发并发下请求排队超过插件 5s 调用超时，插件 fail-closed 直接 500。因此：

- 接口为 `async def`，但阻塞推理通过 `run_in_threadpool` 丢进线程池，事件循环不被卡住；
- `threading.Semaphore(MAX_CONCURRENT=2)` 限制并行 ORT 会话，避免 CPU 打满；
- 实测 12 路并发全部 200，P95 ≈ 0.33s。

环境变量：`MAX_TOKENS`、`MAX_CONCURRENT`、`N_THREADS`（ORT 内线程数）。

## 部署（生产机）

```bash
cd /data/moderation-bert
docker build -q -t moderation-bert .
docker rm -f moderation-bert
docker run -d --name moderation-bert --restart unless-stopped \
  --memory=1g --memory-swap=1g --cpus=3 --cpuset-cpus=1,2,3 \
  -v /data/moderation-bert:/models:ro \
  -p 127.0.0.1:3051:8000 -p 172.17.0.1:3051:8000 \
  moderation-bert
```

- 健康检查：`GET /health`；审核接口：`POST /v1/moderations`（`{"input": "文本"}`）。
- 插件实例 `rp_q3guard01` 的 `url` 指向 `http://172.17.0.1:3051/v1/moderations`，`categories=[]`（模型判罚即拦）。

## 已知限制

- 该分类器不覆盖违法指令类（炸弹/枪支/毒品制作），这类靠 `request-filter` 关键词层兜底；
- 模型只给类别概率，**没有词级归因**，详情页只能标到类别，无法指出具体是哪个词；
- 当前 DB 实例 `rp_q3guard01` 保持 **disabled**，待并发与误拦率验证后再启用。
