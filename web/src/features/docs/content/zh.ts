/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import type { DocContent } from '../types'

export const zh: DocContent = {
  title: 'API 接入文档',
  subtitle:
    '本站在同一个域名下聚合了多家大模型服务，对外提供 OpenAI、Anthropic、Gemini 兼容协议，并内置游乐场、图像生成、语音与视频能力。你既可以用官方 SDK 直接调用，也可以把 Claude Code、Codex CLI、Cline、Cursor 这类编码工具直接接进来。本文按「先跑通 → 再接入工具 → 再看懂参数与报错 → 最后是计费与并发」的顺序展开。',
  quickInfo: {
    baseUrlLabel: '接入地址 Base URL',
    baseUrlHint: '生产环境',
    keyLabel: 'API 密钥',
    keyHint: '控制台 → API 密钥',
    modelLabel: '可用模型',
    modelHint: '模型广场 / GET v1/models',
  },
  sections: [
    {
      id: 'quickstart',
      icon: 'rocket',
      title: '快速开始',
      summary:
        '五分钟跑通第一个请求：拿密钥、确认分组与模型、发起调用、验证返回。',
      blocks: [
        {
          kind: 'callout',
          tone: 'tip',
          title: '一套密钥同时支持三种主流协议',
          text: 'OpenAI 协议走 /v1/chat/completions，Anthropic 协议走 /v1/messages，Gemini 协议走 /v1beta/models/{model}:generateContent。同一个密钥、同一个域名，不需要为不同协议分别申请账号。',
        },
        {
          kind: 'table',
          columns: ['环境', 'Base URL', '说明'],
          rows: [
            [
              '生产',
              'https://api.krisphyn.cc',
              '正式调用与线上业务，推荐接入这个域名',
            ],
            [
              '测试',
              'https://test.krisphyn.cc',
              '联调验证用；与生产共用同一份数据库，请勿执行破坏性操作',
            ],
          ],
        },
        {
          kind: 'steps',
          items: [
            {
              title: '创建 API 密钥',
              text: '登录后进入「控制台 → API 密钥」点击新建。密钥形如 sk-xxxxxxxx，只在创建时完整显示一次，请立刻保存；丢失后只能删除重建。',
            },
            {
              title: '确认分组（可多选）',
              text: '密钥可以绑定一个或多个分组。单个分组时该密钥只能调用该分组的模型；选择多个分组时，请求会按选择顺序尝试，前一个分组没有可用渠道就自动切到下一个，下文的「分组与回退顺序」会详细说明。',
            },
            {
              title: '确认模型与价格',
              text: '在「模型广场」查看实时价格、上下文长度与能力标签；或调用 GET /v1/models 拿到当前密钥真正可用的模型清单。模型名必须与站内完全一致。',
            },
            {
              title: '发起第一个请求',
              text: '把密钥放进 Authorization 头即可。下面三种写法任选其一，成功即返回 JSON。',
            },
          ],
        },
        {
          kind: 'tabs',
          tabs: [
            {
              id: 'curl',
              label: 'curl',
              blocks: [
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'first-request.sh',
                  code: `curl https://api.krisphyn.cc/v1/chat/completions \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-4o-mini",
    "messages": [
      {"role": "system", "content": "你是一个简洁、务实的助手"},
      {"role": "user", "content": "用一句话解释什么是向量数据库"}
    ],
    "stream": false
  }'`,
                },
                {
                  kind: 'text',
                  text: '返回体是标准 OpenAI chat completion 结构：choices[0].message.content 是模型输出，usage 里是 token 用量，finish_reason 说明结束原因（stop / length / tool_calls / content_filter）。',
                },
              ],
            },
            {
              id: 'python',
              label: 'Python',
              blocks: [
                {
                  kind: 'code',
                  language: 'python',
                  filename: 'first_request.py',
                  code: `from openai import OpenAI

client = OpenAI(
    api_key="sk-xxxxxxxx",
    base_url="https://api.krisphyn.cc/v1",
)

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "你好"}],
)

print(resp.choices[0].message.content)
print(resp.usage)`,
                },
                {
                  kind: 'callout',
                  tone: 'info',
                  title: 'SDK 版本',
                  text: '官方 openai SDK 1.x 与 2.x 都可用；base_url 必须带 /v1。老版本 SDK（0.x）请升级，因为 0.x 的参数模型与新版差异较大。',
                },
              ],
            },
            {
              id: 'node',
              label: 'Node.js',
              blocks: [
                {
                  kind: 'code',
                  language: 'javascript',
                  filename: 'first-request.mjs',
                  code: `import OpenAI from 'openai'

const client = new OpenAI({
  apiKey: 'sk-xxxxxxxx',
  baseURL: 'https://api.krisphyn.cc/v1',
})

const resp = await client.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: '你好' }],
})

console.log(resp.choices[0].message.content)`,
                },
                {
                  kind: 'code',
                  language: 'javascript',
                  filename: 'stream.mjs',
                  code: `const stream = await client.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: '写一首关于秋天的短诗' }],
  stream: true,
})

for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content ?? '')
}`,
                },
              ],
            },
            {
              id: 'anthropic',
              label: 'Claude 协议',
              blocks: [
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'messages.sh',
                  code: `curl https://api.krisphyn.cc/v1/messages \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "claude-sonnet-4-5",
    "max_tokens": 1024,
    "system": "你是一个严谨的代码审查助手",
    "messages": [{"role": "user", "content": "帮我看看这段 SQL 有没有问题"}]
  }'`,
                },
                {
                  kind: 'list',
                  items: [
                    'system 是独立字段，不放进 messages；messages 只接受 user 与 assistant',
                    'max_tokens 是必填项，不填会被上游直接拒绝',
                    '鉴权头两种都收：Authorization: Bearer sk-xxx 或 Anthropic 官方的 x-api-key: sk-xxx',
                    '流式返回的 SSE 事件类型是 message_start / content_block_delta / message_delta / message_stop',
                  ],
                },
              ],
            },
            {
              id: 'gemini',
              label: 'Gemini 协议',
              blocks: [
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'gemini.sh',
                  code: `curl "https://api.krisphyn.cc/v1beta/models/gemini-2.5-pro:generateContent" \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "contents": [
      {"role": "user", "parts": [{"text": "介绍一下你自己"}]}
    ],
    "generationConfig": {"temperature": 0.5, "maxOutputTokens": 1024}
  }'`,
                },
                {
                  kind: 'text',
                  text: 'Gemini 原生协议使用 contents/parts 结构，模型名写在 URL 路径里。站内同时提供 /v1beta/openai/models 兼容路径，方便同一套代码切换。',
                },
              ],
            },
          ],
        },
        {
          kind: 'callout',
          tone: 'warn',
          title: 'Base URL 结尾的 /v1 很容易填错',
          text: 'OpenAI 兼容的 SDK 与工具一般要求 Base URL 带 /v1（https://api.krisphyn.cc/v1）；而 Anthropic 协议的客户端（如 Claude Code）要求不带 /v1，只填 https://api.krisphyn.cc，因为客户端会自己拼 /v1/messages。',
        },
        {
          kind: 'callout',
          tone: 'danger',
          title: '密钥不要提交进代码仓库',
          text: '请使用环境变量或密钥管理工具注入。仓库里的 .env、.cursor/rules、.continue/config.yaml 这类文件很容易被误提交，等于把密钥公开。',
        },
      ],
    },
    {
      id: 'tools',
      icon: 'terminal',
      title: '接入到编码工具',
      summary:
        '主流编码助手都支持自定义 Base URL 与 API Key。下面按工具给出可直接复制的配置。',
      blocks: [
        {
          kind: 'callout',
          tone: 'info',
          title: '通用三件套',
          text: '无论哪个工具，都需要三个值：Base URL、API Key、模型名称。模型名必须是站内真实存在的模型（在模型广场或 GET /v1/models 里能看到），填上游厂商的内部代号会 404。',
        },
        {
          kind: 'tabs',
          tabs: [
            {
              id: 'claude-code',
              label: 'Claude Code',
              hint: 'Anthropic 协议，Base URL 不带 /v1',
              blocks: [
                {
                  kind: 'steps',
                  items: [
                    {
                      title: '设置环境变量',
                      blocks: [
                        {
                          kind: 'code',
                          language: 'bash',
                          filename: '~/.zshrc',
                          code: `export ANTHROPIC_BASE_URL="https://api.krisphyn.cc"
export ANTHROPIC_AUTH_TOKEN="sk-xxxxxxxx"
# 可选：显式指定模型（不填则用工具默认模型名）
export ANTHROPIC_MODEL="claude-sonnet-4-5"
export ANTHROPIC_SMALL_FAST_MODEL="claude-haiku-4-5"`,
                        },
                      ],
                    },
                    {
                      title: '在项目目录启动',
                      blocks: [
                        {
                          kind: 'code',
                          language: 'bash',
                          filename: 'terminal',
                          code: `cd your-project
claude`,
                        },
                      ],
                    },
                    {
                      title: '（可选）写进配置文件',
                      text: '也可以写进 ~/.claude/settings.json 的 env 字段，效果与导��环境变量相同。',
                      blocks: [
                        {
                          kind: 'code',
                          language: 'json',
                          filename: '~/.claude/settings.json',
                          code: `{
  "env": {
    "ANTHROPIC_BASE_URL": "https://api.krisphyn.cc",
    "ANTHROPIC_AUTH_TOKEN": "sk-xxxxxxxx"
  }
}`,
                        },
                      ],
                    },
                  ],
                },
                {
                  kind: 'callout',
                  tone: 'tip',
                  title: '模型名报「不存在」怎么办',
                  text: 'Claude Code 自带的默认模型名站内可能没有。把 ANTHROPIC_MODEL 指向模型广场里的实际名称即可；小模型同理改 ANTHROPIC_SMALL_FAST_MODEL。',
                },
                {
                  kind: 'callout',
                  tone: 'warn',
                  title: '不要把 ANTHROPIC_BASE_URL 写成带 /v1',
                  text: 'Claude Code 会自己拼 /v1/messages。写成 https://api.krisphyn.cc/v1 会导致请求变成 /v1/v1/messages 而 404。',
                },
              ],
            },
            {
              id: 'codex',
              label: 'OpenAI Codex CLI',
              hint: 'OpenAI 协议，推荐 wire_api = responses',
              blocks: [
                {
                  kind: 'code',
                  language: 'toml',
                  filename: '~/.codex/config.toml',
                  code: `model = "gpt-5"
model_provider = "krisphyn"

[model_providers.krisphyn]
name = "Krisphyn"
base_url = "https://api.krisphyn.cc/v1"
env_key = "KRISPHYN_API_KEY"
wire_api = "responses"   # 若该模型只支持 chat 协议，改成 "chat"`,
                },
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'terminal',
                  code: `export KRISPHYN_API_KEY="sk-xxxxxxxx"
codex "帮我把这个函数重构一下"`,
                },
                {
                  kind: 'list',
                  items: [
                    'wire_api 决定协议：responses 走 /v1/responses，chat 走 /v1/chat/completions',
                    '本站同时支持两种协议，按模型实际能力选择即可',
                    'Codex 还会调用 /v1/responses/compact 与 /v1/alpha/search，若模型不支持会自动降级',
                  ],
                },
              ],
            },
            {
              id: 'cline',
              label: 'Cline / Roo / Kilo',
              hint: 'VS Code 插件，选 OpenAI Compatible',
              blocks: [
                {
                  kind: 'list',
                  items: [
                    '打开插件设置，API Provider 选择「OpenAI Compatible」',
                    'Base URL 填 https://api.krisphyn.cc/v1',
                    'API Key 填 sk-xxxxxxxx',
                    'Model ID 填站内模型名，例如 gpt-4o-mini、claude-sonnet-4-5、deepseek-chat',
                    '需要图片输入时勾选「支持图像」并设置上下文长度',
                    '多个模型可以分别添加，方便在对话里切换',
                  ],
                },
                {
                  kind: 'callout',
                  tone: 'warn',
                  title: 'Model ID 必须精确匹配',
                  text: '插件不会做模型校验，填错只会在请求时报 404 或「模型不存在」。建议直接从模型广场复制名称。',
                },
              ],
            },
            {
              id: 'cursor',
              label: 'Cursor',
              blocks: [
                {
                  kind: 'steps',
                  items: [
                    {
                      title: '打开设置',
                      text: 'Cursor Settings → Models → OpenAI API Key 区域。',
                    },
                    {
                      title: '填入密钥与 Base URL',
                      text: 'API Key 填 sk-xxxxxxxx；勾选 Override OpenAI Base URL，填 https://api.krisphyn.cc/v1。',
                    },
                    {
                      title: '添加自定义模型',
                      text: '在模型列表 Add model，填站内真实模型名后启用；Cursor 会对未在列表中的模型名直接报错。',
                    },
                    {
                      title: '（可选）配置 Anthropic 协议',
                      text: '若要接 Claude 协议，在 Anthropic 区域填 Base URL https://api.krisphyn.cc（不带 /v1）与同一把密钥。',
                    },
                  ],
                },
              ],
            },
            {
              id: 'continue',
              label: 'Continue',
              blocks: [
                {
                  kind: 'code',
                  language: 'yaml',
                  filename: '~/.continue/config.yaml',
                  code: `name: krisphyn
version: 1.0.0
schema: v1
models:
  - name: GPT 4o mini
    provider: openai
    model: gpt-4o-mini
    apiBase: https://api.krisphyn.cc/v1
    apiKey: sk-xxxxxxxx
    roles: [chat, edit, apply]

  - name: Embedding
    provider: openai
    model: text-embedding-3-small
    apiBase: https://api.krisphyn.cc/v1
    apiKey: sk-xxxxxxxx
    roles: [embed]`,
                },
                {
                  kind: 'text',
                  text: 'roles 决定该模型在 Continue 里承担的角色（对话、编辑、补全、向量）。填错的角色不会生效，多余的角色会浪费额度。',
                },
              ],
            },
            {
              id: 'aider',
              label: 'Aider',
              blocks: [
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'terminal',
                  code: `export OPENAI_API_BASE="https://api.krisphyn.cc/v1"
export OPENAI_API_KEY="sk-xxxxxxxx"

aider --model openai/gpt-4o-mini`,
                },
                {
                  kind: 'callout',
                  tone: 'info',
                  title: '模型前缀',
                  text: 'Aider 需要 provider 前缀（如 openai/xxx）。走 Anthropic 协议时用 anthropic/claude-sonnet-4-5，并配合 ANTHROPIC_BASE_URL。',
                },
              ],
            },
            {
              id: 'zed',
              label: 'Zed',
              blocks: [
                {
                  kind: 'code',
                  language: 'json',
                  filename: '~/.config/zed/settings.json',
                  code: `{
  "language_models": {
    "openai": {
      "api_url": "https://api.krisphyn.cc/v1",
      "available_models": [
        { "name": "gpt-4o-mini", "max_tokens": 128000 }
      ]
    }
  }
}`,
                },
              ],
            },
            {
              id: 'opencode',
              label: 'OpenCode / 其他终端代理',
              blocks: [
                {
                  kind: 'code',
                  language: 'json',
                  filename: 'opencode.json',
                  code: `{
  "$schema": "https://opencode.ai/config.json",
  "provider": {
    "krisphyn": {
      "npm": "@ai-sdk/openai-compatible",
      "name": "Krisphyn",
      "options": {
        "baseURL": "https://api.krisphyn.cc/v1",
        "apiKey": "sk-xxxxxxxx"
      },
      "models": {
        "gpt-4o-mini": { "name": "GPT 4o mini" }
      }
    }
  }
}`,
                },
                {
                  kind: 'text',
                  text: '任何基于 OpenAI 兼容协议、允许自定义 baseURL 的终端代理都可以照此配置：指向本站、填密钥、列出模型名即可。',
                },
              ],
            },
            {
              id: 'desktop',
              label: '桌面客户端',
              hint: 'Cherry Studio / NextChat / Chatbox / LobeChat',
              blocks: [
                {
                  kind: 'table',
                  columns: ['客户端', '配置位置', 'Base URL 填法'],
                  rows: [
                    [
                      'Cherry Studio',
                      '设置 → 模型服务 → 添加提供商（OpenAI 兼容）',
                      'https://api.krisphyn.cc/v1',
                    ],
                    [
                      'NextChat',
                      '设置 → 自定义接口',
                      'https://api.krisphyn.cc（客户端会补 /v1）',
                    ],
                    [
                      'Chatbox',
                      '设置 → 模型 → OpenAI API 兼容',
                      'https://api.krisphyn.cc/v1',
                    ],
                    [
                      'LobeChat',
                      '服务商 → OpenAI → 代理地址',
                      'https://api.krisphyn.cc/v1',
                    ],
                  ],
                },
                {
                  kind: 'list',
                  items: [
                    'API Key 统一填 sk-xxxxxxxx',
                    '模型通常需要手动添加：客户端自带的列表是上游官方模型名，站内不一定存在',
                    '部分客户端默认带 /v1/chat/completions 后缀，Base URL 填到 /v1 即可，不要再重复写路径',
                  ],
                },
              ],
            },
            {
              id: 'server',
              label: '自建服务 / 服务端',
              hint: 'Open WebUI / Dify / LangChain / LlamaIndex',
              blocks: [
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'open-webui',
                  code: `docker run -d -p 3000:8080 \\
  -e OPENAI_API_BASE_URL="https://api.krisphyn.cc/v1" \\
  -e OPENAI_API_KEY="sk-xxxxxxxx" \\
  -v open-webui:/app/backend/data \\
  --name open-webui \\
  ghcr.io/open-webui/open-webui:main`,
                },
                {
                  kind: 'code',
                  language: 'python',
                  filename: 'langchain_example.py',
                  code: `from langchain_openai import ChatOpenAI

llm = ChatOpenAI(
    model="gpt-4o-mini",
    api_key="sk-xxxxxxxx",
    base_url="https://api.krisphyn.cc/v1",
    temperature=0.3,
    max_output_tokens=2048,
)

print(llm.invoke("用一句话介绍你自己").content)`,
                },
                {
                  kind: 'list',
                  items: [
                    'Dify：设置 → 模型供应商 → OpenAI-API-compatible，Base URL 填 https://api.krisphyn.cc/v1，模型名照抄站内名称',
                    '服务端集成一律用密钥而不是账号密码：密钥可单独限额、单独吊销、单独看日志',
                    '需要流式输出时把 stream 设为 true，服务端返回标准 SSE',
                    '批量任务建议串行或小并发：站内共用并发池，打满会排队甚至 429',
                  ],
                },
              ],
            },
            {
              id: 'routing',
              label: '分组与回退顺序',
              hint: '一个密钥可以绑定多个分组',
              blocks: [
                {
                  kind: 'text',
                  text: '创建或编辑密钥时，「分组」支持多选，选择顺序即回退顺序。选中的分组会依次尝试：当前分组没有该模型的可用渠道时自动切到下一个分组；一旦某个分组成功返回，就用该分组计费。',
                },
                {
                  kind: 'list',
                  items: [
                    '只选一个分组 = 传统行为：该密钥只能用这个分组的模型与倍率',
                    '选多个分组 = 按顺序回退：适合「主用便宜分组、兜底高质量分组」的场景',
                    '令牌列表的分组列会显示 `分组A → 分组B` 的实际顺序，鼠标悬停可看完整说明',
                    '多分组令牌会开启跨分组重试：同分组内先用完重试次数，再切到下一分组',
                    '任一分组内无可用模型时，模型清单按所选分组的并集计算',
                  ],
                },
                {
                  kind: 'callout',
                  tone: 'tip',
                  title: '推荐搭配',
                  text: '把「稳定但贵」的分组放在第一位、「便宜但偶发 503」的分组放后面，既省钱又不会因为单分组抖动而大面积失败。',
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'params',
      icon: 'sliders',
      title: '参数详解',
      summary:
        '按接口类型列出常用参数、类型与取值建议。未列出的字段会按上游协议原样透传。',
      blocks: [
        {
          kind: 'callout',
          tone: 'info',
          title: '参数以「上游协议」为准',
          text: '本站是网关层，会把你传的参数透传给对应上游。因此参数是否生效取决于该模型本身的能力：同一个 temperature，推理模型可能忽略它。',
        },
        {
          kind: 'tabs',
          tabs: [
            {
              id: 'chat',
              label: '对话 /v1/chat/completions',
              blocks: [
                {
                  kind: 'params',
                  caption: '请求体主要字段',
                  rows: [
                    {
                      name: 'model',
                      type: 'string',
                      required: true,
                      description: '站内模型名，必须与模型广场完全一致。',
                    },
                    {
                      name: 'messages',
                      type: 'array',
                      required: true,
                      description:
                        '消息数组。role 可取 system / user / assistant / tool / developer；content 可以是字符串，也可以是内容数组（多模态）。',
                    },
                    {
                      name: 'stream',
                      type: 'boolean',
                      description:
                        '是否流式。开启后返回 SSE：每行 data: 开头，最后 data: [DONE] 结束；中断后已发送内容不会回滚。',
                    },
                    {
                      name: 'stream_options',
                      type: 'object',
                      description:
                        '{ "include_usage": true } 可在流式结束时补一条 usage 消息，适合统计真实 token 消耗。',
                    },
                    {
                      name: 'temperature',
                      type: 'number',
                      description:
                        '采样温度，0～2。代码、抽取、结构化任务建议 0～0.3；创意写作可以 0.8 以上。',
                    },
                    {
                      name: 'top_p',
                      type: 'number',
                      description:
                        '核采样，0～1。与 temperature 一般只调一个，同时调容易互相干扰。',
                    },
                    {
                      name: 'max_tokens',
                      type: 'integer',
                      description:
                        '最大输出 token（部分新模型用 max_completion_tokens）。推理模型的思考 token 也可能计入其中，注意留足余量。',
                    },
                    {
                      name: 'presence_penalty',
                      type: 'number',
                      description: '话题重复惩罚，-2～2。调大可鼓励模型聊新话题。',
                    },
                    {
                      name: 'frequency_penalty',
                      type: 'number',
                      description: '词频重复惩罚，-2～2。抑制复读、套话。',
                    },
                    {
                      name: 'stop',
                      type: 'string | string[]',
                      description: '停止序列。可以传数组，最多 4 个。',
                    },
                    {
                      name: 'n',
                      type: 'integer',
                      description: '生成候选数。>1 会按倍数计费，多数场景保持 1。',
                    },
                    {
                      name: 'seed',
                      type: 'integer',
                      description:
                        '随机种子。同一模型 + 同一 seed 通常能复现结果，但并非所有上游都保证。',
                    },
                    {
                      name: 'tools',
                      type: 'array',
                      description:
                        '函数调用工具定义，遵循 OpenAI 的 JSON Schema；function name 建议用 snake_case。',
                    },
                    {
                      name: 'tool_choice',
                      type: 'string | object',
                      description:
                        'auto（模型自选）/ none（禁用）/ required（必须调用）/ 指定某个 function。',
                    },
                    {
                      name: 'parallel_tool_calls',
                      type: 'boolean',
                      description: '是否允许一次返回多个工具调用，链式 Agent 场景建议开启。',
                    },
                    {
                      name: 'response_format',
                      type: 'object',
                      description:
                        '{ "type": "json_object" } 要求输出 JSON；需要严格 schema 时可用 json_schema 模式。',
                    },
                    {
                      name: 'reasoning_effort',
                      type: 'string',
                      description:
                        '思考强度 low / medium / high（推理模型支持），在速度与质量之间取舍；游乐场里对应「思考强度」选项。',
                    },
                    {
                      name: 'user',
                      type: 'string',
                      description: '终端用户标识，便于上游做风控与统计，站内不强制。',
                    },
                  ],
                },
                {
                  kind: 'code',
                  language: 'json',
                  filename: 'chat-request.json',
                  code: `{
  "model": "gpt-4o-mini",
  "messages": [{"role": "user", "content": "把这段日志按级别分组并给出统计"}],
  "stream": true,
  "temperature": 0.2,
  "max_tokens": 1024,
  "stream_options": {"include_usage": true}
}`,
                },
                {
                  kind: 'code',
                  language: 'python',
                  filename: 'tool_call.py',
                  code: `from openai import OpenAI

client = OpenAI(api_key="sk-xxxxxxxx", base_url="https://api.krisphyn.cc/v1")

tools = [{
    "type": "function",
    "function": {
        "name": "get_weather",
        "description": "查询城市天气",
        "parameters": {
            "type": "object",
            "properties": {"city": {"type": "string"}},
            "required": ["city"],
        },
    },
}]

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "北京今天天气怎么样"}],
    tools=tools,
)

if resp.choices[0].message.tool_calls:
    call = resp.choices[0].message.tool_calls[0]
    print(call.function.name, call.function.arguments)`,
                },
              ],
            },
            {
              id: 'multimodal',
              label: '图片输入',
              blocks: [
                {
                  kind: 'text',
                  text: 'content 传数组，图片用 image_url 结构，支持公网 URL 或 data:base64；也支持上传文件（file）类型，由上游自行处理。',
                },
                {
                  kind: 'code',
                  language: 'json',
                  filename: 'vision-request.json',
                  code: `{
  "model": "gpt-4o-mini",
  "messages": [
    {
      "role": "user",
      "content": [
        {"type": "text", "text": "这张报错截图里有什么问题？"},
        {"type": "image_url", "image_url": {"url": "https://example.com/a.png"}}
      ]
    }
  ]
}`,
                },
                {
                  kind: 'code',
                  language: 'python',
                  filename: 'vision_base64.py',
                  code: `import base64

with open("screenshot.png", "rb") as fh:
    data = base64.b64encode(fh.read()).decode()

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{
        "role": "user",
        "content": [
            {"type": "text", "text": "描述这张图"},
            {"type": "image_url", "image_url": {"url": f"data:image/png;base64,{data}"}},
        ],
    }],
)`,
                },
                {
                  kind: 'callout',
                  tone: 'warn',
                  title: '视觉输入要额外注意',
                  text: '不是所有模型都支持图片；图片按视觉 token 计费，一张 4K 截图可能比几千字文本还贵，建议先缩放到 1024px 级别再发送。',
                },
              ],
            },
            {
              id: 'anthropic',
              label: 'Claude /v1/messages',
              blocks: [
                {
                  kind: 'params',
                  caption: '与 OpenAI 协议的主要差异',
                  rows: [
                    {
                      name: 'model',
                      type: 'string',
                      required: true,
                      description: '站内模型名，例如 claude-sonnet-4-5。',
                    },
                    {
                      name: 'max_tokens',
                      type: 'integer',
                      required: true,
                      description: '必填项，不填直接被上游拒绝。',
                    },
                    {
                      name: 'system',
                      type: 'string',
                      description: '系统提示词独立字段；messages 只接受 user / assistant。',
                    },
                    {
                      name: 'messages[].content',
                      type: 'string | array',
                      description:
                        '字符串，或 [{type:"text"},{type:"image",source:{type:"base64",media_type,data}}] 数组。',
                    },
                    {
                      name: 'tools',
                      type: 'array',
                      description: '结构为 {name, description, input_schema}。',
                    },
                    {
                      name: 'tool_choice',
                      type: 'object',
                      description: '{ "type": "auto" | "any" | "tool", "name": ... }。',
                    },
                    {
                      name: 'stream',
                      type: 'boolean',
                      description: 'SSE 事件：message_start → content_block_start → content_block_delta → message_delta → message_stop。',
                    },
                    {
                      name: 'thinking',
                      type: 'object',
                      description: '扩展思考开关；开启后会额外返回 thinking 块并产生额外 token 消耗。',
                    },
                  ],
                },
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'messages.sh',
                  code: `curl https://api.krisphyn.cc/v1/messages \\
  -H "x-api-key: sk-xxxxxxxx" \\
  -H "anthropic-version: 2023-06-01" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "claude-sonnet-4-5",
    "max_tokens": 2048,
    "system": "你是一个严谨的代码审查助手",
    "messages": [{"role": "user", "content": "帮我看看这段 SQL"}]
  }'`,
                },
                {
                  kind: 'callout',
                  tone: 'info',
                  title: '两种鉴权头都接受',
                  text: 'Authorization: Bearer sk-xxx 与 Anthropic 官方的 x-api-key: sk-xxx 都可以。Claude Code 用的是 ANTHROPIC_AUTH_TOKEN，落到请求上就是 Authorization 头。',
                },
              ],
            },
            {
              id: 'embedding',
              label: '向量 /v1/embeddings',
              blocks: [
                {
                  kind: 'params',
                  rows: [
                    {
                      name: 'model',
                      type: 'string',
                      required: true,
                      description: '向量模型名，例如 text-embedding-3-small。',
                    },
                    {
                      name: 'input',
                      type: 'string | string[]',
                      required: true,
                      description: '单条或批量文本。批量建议一次不超过 96 条，超长会被上游拒绝。',
                    },
                    {
                      name: 'encoding_format',
                      type: 'string',
                      description: 'float（默认）或 base64，可减少传输体积。',
                    },
                    {
                      name: 'dimensions',
                      type: 'integer',
                      description: '部分模型支持指定输出维度，可显著降低存储与检索成本。',
                    },
                    {
                      name: 'user',
                      type: 'string',
                      description: '终端用户标识，便于上游风控。',
                    },
                  ],
                },
                {
                  kind: 'code',
                  language: 'python',
                  filename: 'embedding.py',
                  code: `from openai import OpenAI

client = OpenAI(api_key="sk-xxxxxxxx", base_url="https://api.krisphyn.cc/v1")

resp = client.embeddings.create(
    model="text-embedding-3-small",
    input=["第一段文本", "第二段文本"],
)

for item in resp.data:
    print(item.index, len(item.embedding))`,
                },
              ],
            },
            {
              id: 'image',
              label: '图像 /v1/images/generations',
              blocks: [
                {
                  kind: 'params',
                  rows: [
                    {
                      name: 'model',
                      type: 'string',
                      required: true,
                      description: '图像模型名，需在「图像」类型分组内可用。',
                    },
                    {
                      name: 'prompt',
                      type: 'string',
                      required: true,
                      description: '提示词。把主体、风格、构图、光线、镜头写全，效果差别很大。',
                    },
                    {
                      name: 'n',
                      type: 'integer',
                      description: '生成张数，按张计费。',
                    },
                    {
                      name: 'size',
                      type: 'string',
                      description: '如 1024x1024、1792x1024，取值取决于模型。',
                    },
                    {
                      name: 'quality',
                      type: 'string',
                      description: 'standard / hd 等，按模型支持情况传递。',
                    },
                    {
                      name: 'response_format',
                      type: 'string',
                      description: 'url（默认）或 b64_json。',
                    },
                    {
                      name: 'user',
                      type: 'string',
                      description: '终端用户标识。',
                    },
                  ],
                },
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'image.sh',
                  code: `curl https://api.krisphyn.cc/v1/images/generations \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-image-1",
    "prompt": "赛博朋克风格���雨夜的东京街头，霓虹反射在湿滑路面，电影感构图",
    "n": 1,
    "size": "1024x1024"
  }'`,
                },
                {
                  kind: 'callout',
                  tone: 'warn',
                  title: '图像需要图像分组',
                  text: '调用图像模型时，密钥所在分组必须被标记为图像类型，否则会返回 503「无可用渠道」。站内媒体处理页只会列出打了对应标签的分组与模型。',
                },
              ],
            },
            {
              id: 'audio',
              label: '语音 /v1/audio/*',
              blocks: [
                {
                  kind: 'params',
                  caption: '语音合成 POST /v1/audio/speech',
                  rows: [
                    {
                      name: 'model',
                      type: 'string',
                      required: true,
                      description: '语音合成模型名。',
                    },
                    {
                      name: 'input',
                      type: 'string',
                      required: true,
                      description: '要合成的文本，长度上限取决于模型。',
                    },
                    {
                      name: 'voice',
                      type: 'string',
                      required: true,
                      description: '音色名，可用 GET /v1/voices 查询。',
                    },
                    {
                      name: 'response_format',
                      type: 'string',
                      description: 'mp3 / opus / aac / flac / wav / pcm，默认 mp3。',
                    },
                    {
                      name: 'speed',
                      type: 'number',
                      description: '语速，0.25～4.0。',
                    },
                  ],
                },
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'speech.sh',
                  code: `curl https://api.krisphyn.cc/v1/audio/speech \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"tts-1","input":"你好，世界","voice":"alloy","response_format":"mp3"}' \\
  --output hello.mp3`,
                },
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'transcription.sh',
                  code: `# 转写与翻译使用 multipart/form-data
curl https://api.krisphyn.cc/v1/audio/transcriptions \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -F "file=@meeting.mp3" \\
  -F "model=whisper-1" \\
  -F "language=zh" \\
  -F "response_format=json"`,
                },
                {
                  kind: 'list',
                  items: [
                    '转写支持的 response_format：json / text / srt / vtt',
                    '音频文件建议 25MB 以内、分段上传，长音频容易超时',
                    '语音类模型需要在「音频」类型分组内可用',
                  ],
                },
              ],
            },
            {
              id: 'video',
              label: '视频任务 /v1/videos',
              blocks: [
                {
                  kind: 'text',
                  text: '视频是异步任务：先提交，拿到任务标识后轮询。具体可填字段由后端任务插件定义，可在「任务日志」里看到实际提交与结算明细。',
                },
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'video-task.sh',
                  code: `# 1) 提交任务
curl https://api.krisphyn.cc/v1/videos \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"sora-2","prompt":"一只橘猫在窗台上伸懒腰","duration":5}'

# 2) 轮询结果：status 为 queued / in_progress / completed / failed
curl https://api.krisphyn.cc/v1/videos/<task_id> \\
  -H "Authorization: Bearer sk-xxxxxxxx"`,
                },
                {
                  kind: 'code',
                  language: 'python',
                  filename: 'video_poll.py',
                  code: `import time
import requests

BASE = "https://api.krisphyn.cc"
HEADERS = {"Authorization": "Bearer sk-xxxxxxxx"}

task = requests.post(
    f"{BASE}/v1/videos",
    headers={**HEADERS, "Content-Type": "application/json"},
    json={"model": "sora-2", "prompt": "一只橘猫在窗台上伸懒腰", "duration": 5},
).json()

task_id = task.get("id") or task.get("task_id")
delay = 5
while True:
    state = requests.get(f"{BASE}/v1/videos/{task_id}", headers=HEADERS).json()
    status = state.get("status")
    if status in ("completed", "failed"):
        print(status, state.get("url") or state.get("error"))
        break
    time.sleep(delay)
    delay = min(delay * 1.5, 30)`,
                },
                {
                  kind: 'callout',
                  tone: 'info',
                  title: '轮询建议',
                  text: '先 5 秒查一次，之后指数退避到 15～30 秒。失败任务按结算规则退款，无需重复提交；重复提交会重复计费。',
                },
              ],
            },
            {
              id: 'tts-native',
              label: '原生异步语音',
              blocks: [
                {
                  kind: 'text',
                  text: '除 OpenAI 兼容的 /v1/audio/speech 外，本站还提供上游原生异步语音协议，适合长文本、批量合成与自定义音色。',
                },
                {
                  kind: 'table',
                  columns: ['接口', '方法', '说明'],
                  rows: [
                    ['/v1/tts', 'POST', '提交合成任务，返回任务标识'],
                    ['/v1/tts/stream', 'POST', '流式合成，直接返回音频流'],
                    [
                      '/v1/speech/results?uuid=...',
                      'GET',
                      '轮询任务结果；只能查询自己提交的任务',
                    ],
                    ['/v1/voices', 'GET', '可用音色列表'],
                  ],
                },
                {
                  kind: 'code',
                  language: 'json',
                  filename: 'tts-native.json',
                  code: `{
  "model": "doubao-tts",
  "text": "需要合成的长文本内容",
  "voice": "zh_female_qingxin",
  "format": "mp3",
  "speed": 1.0,
  "stream": false
}`,
                },
                {
                  kind: 'callout',
                  tone: 'tip',
                  title: '什么时候用原生协议',
                  text: '短句、只要 mp3：用 /v1/audio/speech 最省事。需要长文本、批量、多种音色或上游特有参数：用 /v1/tts 异步提交再轮询。',
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'errors',
      icon: 'bug',
      title: '报错与排查',
      summary:
        '先看状态码与 message，再看渠道与分组；每条请求都能在日志里查到 request id。',
      blocks: [
        {
          kind: 'table',
          columns: ['状态码', '典型 message', '原因', '处理方式'],
          rows: [
            [
              '400',
              'invalid request body / 参数校验失败',
              '请求体字段缺失、类型不对，或参数不被该模型支持',
              '对照参数详解检查 JSON；messages 必须是数组',
            ],
            [
              '401',
              'invalid access token',
              '未带密钥、密钥拼错、密钥已被删除',
              '确认 Authorization: Bearer sk-xxx；密钥只在创建时显示一次',
            ],
            [
              '403',
              '无权访问该分组 / 用户额度不足',
              '密钥分组无权调用该模型，或余额与订阅额度都已用完',
              '换对应分组的密钥，或在钱包充值 / 购买订阅',
            ],
            [
              '403',
              '该分组需先完成身份声明',
              '分组被标记为需声明，未完成「非中国大陆用户身份声明」',
              '前往个人资料页完成声明后重试',
            ],
            [
              '404',
              'model not found',
              '模型名写错，或该模型不在当前分组',
              '用 GET /v1/models 拉当前可用模型，复制完整名称',
            ],
            [
              '413',
              'request entity too large',
              '请求体过大（超长上下文或大图 base64）',
              '裁剪上下文、压缩图片，或改用文件型输入',
            ],
            [
              '429',
              '并发排队超时 / 触发速率限制',
              '全站并发池打满、排队超时，或短时间请求过密',
              '指数退避重试；见下方退避示例',
            ],
            [
              '500',
              '上游返回错误 / relay error',
              '上游服务异常，或参数不被上游接受',
              '记录 request id 后重试；持续失败请把 request id 提供给管理员',
            ],
            [
              '502',
              'bad gateway',
              '网关到上游的连接被重置或超时',
              '稍后重试；频繁出现说明上游不稳定',
            ],
            [
              '503',
              '当前分组没有可用渠道',
              '该模型在当前分组下没有可用渠道，或渠道全部被禁用',
              '稍后重试，或换分组 / 换模型；多分组令牌会自动回退',
            ],
          ],
        },
        {
          kind: 'callout',
          tone: 'tip',
          title: '排查顺序',
          text: '① 看 HTTP 状态码与响应体 message → ② 拿 request id 去「使用日志」查这一条的渠道、分组与 token 用量 → ③ 判断是「请求侧问题」还是「渠道侧问题」→ ④ 请求侧改参数，渠道侧换分组或等渠道恢复。',
        },
        {
          kind: 'list',
          items: [
            '「无可用渠道」不是密钥问题，而是这个分组的渠道侧没有对应模型的可用通道',
            '「上游返回错误」说明请求已到达渠道，是上游服务或参数的问题',
            '「额度不足」= 余额与订阅额度都耗尽，充值或订阅后立即恢复',
            '「无权访问该分组」= 密钥绑定的分组里没有这个模型，或该模型不在你的可用范围',
            '流式请求中途断开时，已返回的内容不会回滚，按已产生的 token 计费',
            '同一个模型偶发 503 但其他分组正常：给密钥多绑一个分组做回退即可',
          ],
        },
        {
          kind: 'code',
          language: 'python',
          filename: 'retry_with_backoff.py',
          code: `import random
import time

from openai import APIStatusError, OpenAI

client = OpenAI(api_key="sk-xxxxxxxx", base_url="https://api.krisphyn.cc/v1")

RETRYABLE = (429, 500, 502, 503)


def chat(messages, retries=4):
    for attempt in range(retries):
        try:
            return client.chat.completions.create(
                model="gpt-4o-mini",
                messages=messages,
            )
        except APIStatusError as exc:
            # 只有 429 与 5xx 值得重试；4xx 多半是请求本身有问题
            if exc.status_code in RETRYABLE and attempt < retries - 1:
                delay = min(2 ** attempt + random.random(), 30)
                time.sleep(delay)
                continue
            raise


print(chat([{"role": "user", "content": "你好"}]))`,
        },
        {
          kind: 'code',
                  language: 'javascript',
                  filename: 'retry.mjs',
                  code: `import OpenAI from 'openai'

const client = new OpenAI({
  apiKey: 'sk-xxxxxxxx',
  baseURL: 'https://api.krisphyn.cc/v1',
})

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function chat(messages, retries = 4) {
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      return await client.chat.completions.create({
        model: 'gpt-4o-mini',
        messages,
      })
    } catch (err) {
      const status = err?.status
      const retryable = [429, 500, 502, 503].includes(status)
      if (!retryable || attempt === retries - 1) throw err
      await sleep(Math.min(2 ** attempt * 1000 + Math.random() * 500, 30000))
    }
  }
}`,
                },
        {
          kind: 'callout',
          tone: 'danger',
          title: '不要无延迟重试',
          text: '429 后立刻重试会继续占满并发池，形成雪崩。必须带指数退避，并给重试设置上限；同时不要在多线程里同时打满。',
        },
        {
          kind: 'code',
          language: 'bash',
          filename: 'debug-curl.sh',
          code: `# 最短排查链路：拿状态码、响应体、request id
curl -sS -D - https://api.krisphyn.cc/v1/chat/completions \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"hi"}]}' \\
  | tee /tmp/resp.txt

# 响应体里的 error.message 是最直接的线索`,
        },
      ],
    },
    {
      id: 'billing',
      icon: 'wallet',
      title: '计费与额度',
      summary: '先扣订阅额度，再扣余额；不同模态的计费口径不一样。',
      blocks: [
        {
          kind: 'table',
          columns: ['类型', '计费方式', '说明'],
          rows: [
            [
              '文本',
              '按 token',
              '输入、输出、缓存命中、缓存写入分别计价，再乘模型倍率与分组倍率',
            ],
            ['图像', '按张 / 按次', '不同尺寸与质量价格不同，n 张按 n 倍计费'],
            ['语音合成', '按字符 / 按次', '由对应渠道定价决定'],
            ['语音识别', '按音频时长', '按秒计价'],
            ['视频任务', '按秒 / 按次', '由任务插件定义；失败按规则退款'],
          ],
        },
        {
          kind: 'list',
          items: [
            '余额、订阅额度、消费明细分别在「钱包」「订阅与支付」「使用日志」查看',
            '缓存命中价格远低于普通输入，长上下文反复对话时建议复用相同前缀',
            '订阅额度优先于余额消耗；额度套餐到期后按套餐规则处理未用完部分',
            '分组倍率与模型倍率相乘得到最终单价，换分组会直接改变账单',
            '失败请求通常不计费；流式请求按已产生的 token 计费',
          ],
        },
        {
          kind: 'callout',
          tone: 'info',
          title: '日志里为什么是「-」',
          text: '失败请求、退款记录，以及按任务计费但尚未结算的条目，都会显示为无成本；结算完成后日志会体现真实用量。',
        },
      ],
    },
    {
      id: 'limits',
      icon: 'gauge',
      title: '并发、回退与优先通行证',
      summary:
        '全站共用一个并发池；多分组密钥可按顺序回退；优先通行证只改变排队顺序，不预留独立额度。',
      blocks: [
        {
          kind: 'text',
          text: '全站共用一个并发池，分组可单独限制并发数。并发已满时请求进入等待队列，排队超过上限时间仍未拿到槽位会返回 429。',
        },
        {
          kind: 'list',
          items: [
            '多分组令牌：按选择的分组顺序回退，当前分组没有可用渠道时自动切下一个',
            '多分组令牌会开启跨分组重试：同分组内先用完重试次数，再切到下一分组',
            '优先通行证（订阅类型之一）不提供额度、不改变计费，只让持证请求在池子满时优先拿到槽位',
            '是否享受优先在每次请求时判定，只对请求发生时刻生效中的通行证有效',
            '使用日志里每条记录会标注请求发生时是否持有通行证（金色「优先通行证」标签）',
            '客户端遇到 429 请指数退避，避免同一时刻大量请求打满并发',
          ],
        },
        {
          kind: 'callout',
          tone: 'info',
          title: '如何查看自己是否持有通行证',
          text: '在「订阅与支付」查看订阅列表，通行证套餐会显示金色「优先通行证」标签。',
        },
      ],
    },
  ],
}
