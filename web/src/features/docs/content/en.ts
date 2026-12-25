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

export const en: DocContent = {
  title: 'API Documentation',
  subtitle:
    'This site aggregates several model providers under one domain and exposes OpenAI, Anthropic and Gemini compatible protocols, plus built-in playground, image, speech and video capabilities. Use the official SDKs directly, or point coding tools such as Claude Code, Codex CLI, Cline and Cursor at this site. The guide is ordered the way you actually integrate: get it working, connect your tools, understand the parameters and errors, then billing and concurrency.',
  quickInfo: {
    baseUrlLabel: 'Base URL',
    baseUrlHint: 'Production',
    keyLabel: 'API key',
    keyHint: 'Console → API Keys',
    modelLabel: 'Models',
    modelHint: 'Model marketplace / GET v1/models',
  },
  sections: [
    {
      id: 'quickstart',
      icon: 'rocket',
      title: 'Quick start',
      summary:
        'Five minutes to your first request: get a key, confirm group and model, call, verify.',
      blocks: [
        {
          kind: 'callout',
          tone: 'tip',
          title: 'One key, three protocols',
          text: 'OpenAI traffic goes to /v1/chat/completions, Anthropic traffic to /v1/messages and Gemini traffic to /v1beta/models/{model}:generateContent — same key, same domain.',
        },
        {
          kind: 'table',
          columns: ['Environment', 'Base URL', 'Notes'],
          rows: [
            [
              'Production',
              'https://api.krisphyn.cc',
              'Live traffic; use this domain',
            ],
            [
              'Test',
              'https://test.krisphyn.cc',
              'Integration testing; shares the production database, so avoid destructive changes',
            ],
          ],
        },
        {
          kind: 'steps',
          items: [
            {
              title: 'Create an API key',
              text: 'Open Console → API Keys and create one. The key is shown only once, so store it immediately.',
            },
            {
              title: 'Pick one or more groups',
              text: 'A key can be bound to a single group or to several. With one group the key is limited to that group. With several, requests fall back in the order you selected them — see "Groups and fallback order" below.',
            },
            {
              title: 'Confirm models and prices',
              text: 'The model marketplace lists live prices, context length and capability tags. GET /v1/models returns the models your key can actually call.',
            },
            {
              title: 'Send the first request',
              text: 'Put the key in the Authorization header. Any of the snippets below works.',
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
      {"role": "system", "content": "You are a concise assistant"},
      {"role": "user", "content": "Explain vector databases in one sentence"}
    ],
    "stream": false
  }'`,
                },
                {
                  kind: 'text',
                  text: 'The response follows the OpenAI chat completion shape: choices[0].message.content holds the answer, usage reports token consumption and finish_reason explains why generation stopped (stop / length / tool_calls / content_filter).',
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
    messages=[{"role": "user", "content": "Hello"}],
)

print(resp.choices[0].message.content)
print(resp.usage)`,
                },
                {
                  kind: 'callout',
                  tone: 'info',
                  title: 'SDK versions',
                  text: 'openai SDK 1.x and 2.x both work; base_url must include /v1. Older 0.x releases should be upgraded because their parameter models differ a lot.',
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
  messages: [{ role: 'user', content: 'Hello' }],
})

console.log(resp.choices[0].message.content)`,
                },
                {
                  kind: 'code',
                  language: 'javascript',
                  filename: 'stream.mjs',
                  code: `const stream = await client.chat.completions.create({
  model: 'gpt-4o-mini',
  messages: [{ role: 'user', content: 'Write a short poem about autumn' }],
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
              label: 'Claude protocol',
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
    "system": "You are a strict code reviewer",
    "messages": [{"role": "user", "content": "Review this SQL"}]
  }'`,
                },
                {
                  kind: 'list',
                  items: [
                    'system is a separate field; messages only accept user and assistant',
                    'max_tokens is required and rejected upstream when missing',
                    'Both auth styles work: Authorization: Bearer sk-xxx and x-api-key: sk-xxx',
                    'Streaming events are message_start / content_block_start / content_block_delta / message_delta / message_stop',
                  ],
                },
              ],
            },
            {
              id: 'gemini',
              label: 'Gemini protocol',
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
      {"role": "user", "parts": [{"text": "Introduce yourself"}]}
    ],
    "generationConfig": {"temperature": 0.5, "maxOutputTokens": 1024}
  }'`,
                },
                {
                  kind: 'text',
                  text: 'The native Gemini protocol uses contents/parts and puts the model in the URL path. An OpenAI-compatible path is available at /v1beta/openai/models so the same code can switch protocols.',
                },
              ],
            },
          ],
        },
        {
          kind: 'callout',
          tone: 'warn',
          title: 'Mind the trailing /v1',
          text: 'OpenAI compatible SDKs and tools expect the base URL to end with /v1, while Anthropic clients such as Claude Code expect it without /v1 because they append /v1/messages themselves.',
        },
        {
          kind: 'callout',
          tone: 'danger',
          title: 'Never commit keys',
          text: 'Inject keys through environment variables or a secret manager. Files like .env, .cursor/rules or .continue/config.yaml are easy to commit by accident, which publishes the key.',
        },
      ],
    },
    {
      id: 'image-models',
      icon: 'image',
      title: 'Image models',
      summary:
        'Choose the right image group and endpoint: text-to-image, reference-image edits, Gemini image models, and saving the result.',
      blocks: [
        {
          kind: 'callout',
          tone: 'info',
          title: 'First, make sure the key has an image group',
          text: 'Image models are not in the default chat group. Open Console → API Keys and create or edit a key that includes the group containing your target image model (for example GPT-图片, Image, Image-自部署, or Gemini-Banana). Use the model marketplace or GET /v1/models to see which models your key can actually call.',
        },
        {
          kind: 'table',
          caption: 'Common image models and endpoints',
          columns: ['Model / series', 'Examples on this site', 'Endpoint'],
          rows: [
            [
              'GPT Image series',
              'gpt-image-2, gpt-image-2.5, gpt-image-1.5',
              'POST /v1/images/generations; use POST /v1/images/edits for edits',
            ],
            [
              'Seedream / Agnes',
              'seedream-5.5, agnes-image-2.5-flash',
              'POST /v1/images/generations; Seedream and similar models accept POST /v1/images/edits for edits',
            ],
            [
              'Gemini image models',
              'gemini-nano-banana-3, gemini-3.1-flash-image-preview',
              'Native Gemini POST /v1beta/models/{model}:generateContent; check the marketplace for supported endpoints',
            ],
          ],
        },
        {
          kind: 'steps',
          items: [
            {
              title: 'Prepare the key and group',
              text: 'The model name must exactly match the model marketplace. If you get 503 "no available channel", first check whether the key includes the image group that owns the model.',
            },
            {
              title: 'Text to image: POST /v1/images/generations',
              text: 'Pass model and prompt; add n, size, quality and response_format according to what the model supports.',
              blocks: [
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'image-generate.sh',
                  code: `curl https://api.krisphyn.cc/v1/images/generations \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "gpt-image-2",
    "prompt": "Tokyo street on a rainy night, neon reflections on wet pavement, cinematic composition",
    "n": 1,
    "size": "1024x1024"
  }'`,
                },
                {
                  kind: 'code',
                  language: 'json',
                  filename: 'image-response.json',
                  code: `{
  "created": 1798200000,
  "data": [
    {
      "url": "https://.../generated.png"
    }
  ]
}`,
                },
                {
                  kind: 'text',
                  text: 'Depending on the model, results may come back as data[].url or data[].b64_json. URLs usually expire, so download the image promptly to your own storage; for b64_json, decode it from Base64 and save it.',
                },
              ],
            },
            {
              title: 'Edit / use a reference image: POST /v1/images/edits',
              text: 'OpenAI-compatible models such as GPT-image accept multipart/form-data with the reference image in the image field. Some models also accept an image URL or data URL in a JSON body.',
              blocks: [
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'image-edit.sh',
                  code: `curl https://api.krisphyn.cc/v1/images/edits \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -F "model=gpt-image-2" \\
  -F "image=@input.png" \\
  -F "prompt=Replace the background with a pure white studio, keep the subject and original lighting" \\
  -F "size=1024x1024"`,
                },
                {
                  kind: 'text',
                  text: 'Seedream and similar models also accept a reference image URL in the JSON image field. If a model does not support mask or n > 1, it returns 400 with an explanation; adjust the request accordingly.',
                },
              ],
            },
            {
              title: 'Generate and save an image in Python',
              text: 'The example below handles both url and b64_json responses.',
              blocks: [
                {
                  kind: 'code',
                  language: 'python',
                  filename: 'image_generate.py',
                  code: `import base64
import requests

BASE = "https://api.krisphyn.cc"
API_KEY = "sk-xxxxxxxx"
resp = requests.post(
    f"{BASE}/v1/images/generations",
    headers={"Authorization": f"Bearer {API_KEY}"},
    json={
        "model": "gpt-image-2",
        "prompt": "Tokyo street on a rainy night, cinematic composition",
        "n": 1,
        "size": "1024x1024",
    },
    timeout=180,
)
resp.raise_for_status()
item = resp.json()["data"][0]

if item.get("b64_json"):
    data = base64.b64decode(item["b64_json"])
else:
    data = requests.get(item["url"], timeout=120).content
with open("output.png", "wb") as f:
    f.write(data)`,
                },
              ],
            },
          ],
        },
        {
          kind: 'params',
          caption: 'Common image endpoint parameters',
          rows: [
            {
              name: 'model',
              type: 'string',
              required: true,
              description:
                'Exact image model name from the marketplace or GET /v1/models.',
            },
            {
              name: 'prompt',
              type: 'string',
              required: true,
              description:
                'Prompt; describe subject, style, composition and lighting for generation, or the change to make for edits.',
            },
            {
              name: 'image',
              type: 'file / string',
              description:
                'Reference image for /v1/images/edits; upload a file with multipart, or pass a URL / data URL when supported.',
            },
            {
              name: 'n',
              type: 'integer',
              description:
                'Number of images, default 1, billed per image; Seedream and similar models only accept 1.',
            },
            {
              name: 'size',
              type: 'string',
              description:
                'e.g. 1024x1024, 1536x1024, 2K, auto — model dependent.',
            },
            {
              name: 'quality',
              type: 'string',
              description: 'e.g. auto, standard, hd, high where supported.',
            },
            {
              name: 'response_format',
              type: 'string',
              description:
                'url or b64_json; some models support only one of them.',
            },
          ],
        },
        {
          kind: 'callout',
          tone: 'tip',
          title: 'Gemini image models use the native Gemini protocol',
          text: 'Gemini image models such as gemini-nano-banana-3 and gemini-3.1-flash-image-preview use /v1beta/models/{model}:generateContent. Do not call them through /v1/images/generations; authentication is identical to any other Gemini request.',
        },
        {
          kind: 'code',
          language: 'bash',
          filename: 'gemini-image.sh',
          code: `curl "https://api.krisphyn.cc/v1beta/models/gemini-nano-banana-3:generateContent" \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "contents": [
      {"role": "user", "parts": [{"text": "A ginger cat wearing a chef hat, watercolor illustration"}]}
    ],
    "generationConfig": {"responseModalities": ["TEXT", "IMAGE"]}
  }'`,
        },
        {
          kind: 'text',
          text: 'Gemini returns images inside candidates[0].content.parts[] as inlineData: data is the Base64 image and mimeType is its format. Iterate over parts, find the one containing inlineData, then decode and save it.',
        },
        {
          kind: 'list',
          items: [
            '400 "Model xxx is an image model. Use /v1/images/generations.": move the request to the matching image endpoint instead of /v1/chat/completions',
            '400/404 "Images API is not supported for this platform" or "model does not support this endpoint": use the native Gemini endpoint or check the endpoint listed in the marketplace',
            '400 "n must be 1" / "mask is not supported": the model does not support that parameter; remove it or set n to 1 and retry',
            '503 "no available channel": add the image group containing that model to the API key',
          ],
        },
        {
          kind: 'callout',
          tone: 'info',
          title: 'Billing',
          text: 'Image models bill per image or per request; size, quality and n all affect the amount. Check the model marketplace for the exact price and your usage logs for the actual charge. Failed requests are usually free; read the error in the logs before retrying.',
        },
      ],
    },
    {
      id: 'video-models',
      icon: 'video',
      title: 'Video models',
      summary:
        'Video is asynchronous: submit, poll, download — and polling GET requests never bill again.',
      blocks: [
        {
          kind: 'callout',
          tone: 'info',
          title: 'Use /v1/videos with a key that includes the Video group',
          text: 'Video models cannot be called through /v1/chat/completions; chat endpoints return "Model xxx is a video model. Use /v1/videos." Add a group that contains your target video model (for example Video) to the API key first. Check the model marketplace or GET /v1/models for what your key can call.',
        },
        {
          kind: 'table',
          caption:
            'Video models available on this site (examples; check the marketplace)',
          columns: ['Series', 'Model examples', 'Notes'],
          rows: [
            [
              'Seedance',
              'doubao-seedance-2.5, doubao-seedance-2.5-flash, doubao-seedance-2.0-fast',
              'Text-to-video and image-to-video; duration and resolution vary by model',
            ],
            [
              'Veo',
              'veo-3.1, veo-3.1-fast, veo-3.1-lite',
              'Typical durations 4 / 6 / 8s; resolutions 720p / 1080p / 4k',
            ],
            [
              'Grok Imagine',
              'grok-imagine-video-1.5',
              'Text-to-video and image-to-video; duration 1–15s',
            ],
            [
              'Wan',
              'wan3.0-video, wan3.0-video-prime',
              'Text-to-video and image-to-video; up to 30s',
            ],
            [
              'Other',
              'minimax-h3, viduq3-pro, viduq3-turbo, muse-video, gemini-omni-1.1-flash',
              'Parameters and limits follow the marketplace and actual responses',
            ],
          ],
        },
        {
          kind: 'table',
          caption: 'Video endpoints (all require Authorization: Bearer sk-xxx)',
          columns: ['Endpoint', 'Method', 'Purpose'],
          rows: [
            [
              '/v1/videos',
              'POST',
              'Submit a generation task and return its id; JSON or multipart/form-data',
            ],
            ['/v1/videos/{task_id}', 'GET', 'Poll task status and progress'],
            [
              '/v1/videos/{task_id}/content',
              'GET',
              'Download the finished video file as a binary stream',
            ],
          ],
        },
        {
          kind: 'steps',
          items: [
            {
              title: 'Submit: POST /v1/videos',
              text: 'At minimum pass model and prompt; add seconds / duration and resolution / size according to the model.',
              blocks: [
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'video-submit.sh',
                  code: `curl https://api.krisphyn.cc/v1/videos \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "doubao-seedance-2.5",
    "prompt": "An orange cat stretching on a windowsill after rain, slow dolly-in, cinematic",
    "seconds": 8,
    "resolution": "720p"
  }'`,
                },
                {
                  kind: 'code',
                  language: 'json',
                  filename: 'video-task.json',
                  code: `{
  "id": "task_xxxxxxxx",
  "object": "video",
  "model": "doubao-seedance-2.5",
  "status": "queued",
  "progress": 0
}`,
                },
                {
                  kind: 'text',
                  text: 'Save the returned id (some models may put it in task_id); you will use it for polling and downloading.',
                },
              ],
            },
            {
              title: 'Poll: GET /v1/videos/{task_id}',
              text: 'status is queued / in_progress / completed / failed and progress is 0–100. Start polling after 5s, multiply the interval by 1.5 each time, and cap it at 30s.',
              blocks: [
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'video-poll.sh',
                  code: `curl https://api.krisphyn.cc/v1/videos/<task_id> \\
  -H "Authorization: Bearer sk-xxxxxxxx"`,
                },
              ],
            },
            {
              title: 'Download: GET /v1/videos/{task_id}/content',
              text: 'Once status becomes completed, request /content with the same task id and write the body as a binary .mp4 file; the response is not JSON.',
              blocks: [
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'video-download.sh',
                  code: `curl -L https://api.krisphyn.cc/v1/videos/<task_id>/content \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  --output result.mp4`,
                },
              ],
            },
            {
              title: 'Complete Python example',
              text: 'Replace BASE and API_KEY with your own values; the script submits, polls, and saves the result as output.mp4.',
              blocks: [
                {
                  kind: 'code',
                  language: 'python',
                  filename: 'video_generate.py',
                  code: `import time
import requests

BASE = "https://api.krisphyn.cc"
API_KEY = "sk-xxxxxxxx"
HEADERS = {"Authorization": f"Bearer {API_KEY}"}

resp = requests.post(
    f"{BASE}/v1/videos",
    headers={**HEADERS, "Content-Type": "application/json"},
    json={
        "model": "doubao-seedance-2.5",
        "prompt": "An orange cat stretching on a windowsill after rain, slow dolly-in",
        "seconds": 8,
        "resolution": "720p",
    },
    timeout=60,
)
resp.raise_for_status()
task_id = resp.json().get("id") or resp.json().get("task_id")
if not task_id:
    raise RuntimeError(resp.text)

delay = 5
while True:
    state = requests.get(
        f"{BASE}/v1/videos/{task_id}", headers=HEADERS, timeout=30
    )
    state.raise_for_status()
    data = state.json()
    status = data.get("status")
    print(status, data.get("progress"))
    if status == "completed":
        video = requests.get(
            f"{BASE}/v1/videos/{task_id}/content",
            headers=HEADERS,
            timeout=300,
        )
        video.raise_for_status()
        with open("output.mp4", "wb") as f:
            f.write(video.content)
        print("saved output.mp4")
        break
    if status == "failed":
        raise RuntimeError(data)
    time.sleep(delay)
    delay = min(delay * 1.5, 30)`,
                },
              ],
            },
          ],
        },
        {
          kind: 'params',
          caption: 'Common POST /v1/videos fields',
          rows: [
            {
              name: 'model',
              type: 'string',
              required: true,
              description: 'Exact video model name.',
            },
            {
              name: 'prompt',
              type: 'string',
              required: true,
              description:
                'Scene description; for image-to-video, describe how the image should move.',
            },
            {
              name: 'seconds',
              type: 'number',
              description:
                'Video duration in seconds; some models also accept the duration alias. Allowed values are model-specific (Veo only accepts 4 / 6 / 8).',
            },
            {
              name: 'resolution',
              type: 'string',
              description:
                'e.g. 480p, 720p, 1080p, 4k; some models use size for WxH or aspect ratio.',
            },
            {
              name: 'images',
              type: 'string[]',
              description:
                'URL array for image-to-video / reference images; supported by Seedance, Wan, xAI and others.',
            },
            {
              name: 'input_reference',
              type: 'file / string',
              description:
                'First-frame reference for Veo, Grok and others; send a file with multipart, or a URL in JSON where supported.',
            },
            {
              name: 'metadata',
              type: 'object',
              description:
                'Advanced upstream options such as aspect_ratio, resolution, or plugin-specific fields.',
            },
          ],
        },
        {
          kind: 'callout',
          tone: 'tip',
          title: 'Image-to-video',
          text: 'The most common form is a JSON images array of public image URLs; if the model supports file upload, use -F "input_reference=@first.png". Plugins accept slightly different fields and will name the unsupported field in the error.',
        },
        {
          kind: 'code',
          language: 'bash',
          filename: 'video-image-to-video.sh',
          code: `curl https://api.krisphyn.cc/v1/videos \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "doubao-seedance-2.5",
    "prompt": "The ginger cat slowly turns its head toward the camera while keeping the original lighting",
    "seconds": 5,
    "resolution": "720p",
    "images": ["https://your-public-host/first-frame.png"]
  }'`,
        },
        {
          kind: 'list',
          items: [
            'Polling GET /v1/videos/{task_id} does not bill again; do not submit duplicate POSTs just to check progress or you may be charged twice',
            'status=failed follows the settlement rules and is usually refunded automatically; keep the task id and error message for troubleshooting',
            'Video generation often takes tens of seconds to several minutes; use generous client timeouts and back off polling from 5s to 30s',
            'Downloading /content requires the same API key; do not treat it as a public link',
          ],
        },
      ],
    },
    {
      id: 'tools',
      icon: 'terminal',
      title: 'Coding tools',
      summary:
        'Every mainstream assistant accepts a custom base URL and API key. Copy the configuration for the tool you use.',
      blocks: [
        {
          kind: 'callout',
          tone: 'info',
          title: 'The three values',
          text: 'Base URL, API key and model name. The model name must exist on this site (model marketplace or GET /v1/models); upstream vendor codes return 404.',
        },
        {
          kind: 'tabs',
          tabs: [
            {
              id: 'claude-code',
              label: 'Claude Code',
              hint: 'Anthropic protocol, base URL without /v1',
              blocks: [
                {
                  kind: 'steps',
                  items: [
                    {
                      title: 'Export the environment variables',
                      blocks: [
                        {
                          kind: 'code',
                          language: 'bash',
                          filename: '~/.zshrc',
                          code: `export ANTHROPIC_BASE_URL="https://api.krisphyn.cc"
export ANTHROPIC_AUTH_TOKEN="sk-xxxxxxxx"
# Optional: pin the models (otherwise the tool defaults are used)
export ANTHROPIC_MODEL="claude-sonnet-4-5"
export ANTHROPIC_SMALL_FAST_MODEL="claude-haiku-4-5"`,
                        },
                      ],
                    },
                    {
                      title: 'Run it in your project',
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
                      title: 'Optionally use a settings file',
                      text: 'The same values work in the "env" block of ~/.claude/settings.json.',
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
                  title: '"Model not found"',
                  text: "Claude Code's built-in model names may not exist here. Point ANTHROPIC_MODEL (and ANTHROPIC_SMALL_FAST_MODEL) at the exact names from the marketplace.",
                },
                {
                  kind: 'callout',
                  tone: 'warn',
                  title: 'Do not add /v1',
                  text: 'Claude Code appends /v1/messages itself. Using https://api.krisphyn.cc/v1 produces /v1/v1/messages and a 404.',
                },
              ],
            },
            {
              id: 'codex',
              label: 'OpenAI Codex CLI',
              hint: 'OpenAI protocol, wire_api = responses recommended',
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
wire_api = "responses"   # use "chat" when the model only supports chat`,
                },
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'terminal',
                  code: `export KRISPHYN_API_KEY="sk-xxxxxxxx"
codex "refactor this function"`,
                },
                {
                  kind: 'list',
                  items: [
                    'wire_api selects the protocol: responses hits /v1/responses, chat hits /v1/chat/completions',
                    'Both protocols are available here; pick the one the model supports',
                    'Codex also calls /v1/responses/compact and /v1/alpha/search and degrades gracefully',
                  ],
                },
              ],
            },
            {
              id: 'cline',
              label: 'Cline / Roo / Kilo',
              hint: 'VS Code extensions, use OpenAI Compatible',
              blocks: [
                {
                  kind: 'list',
                  items: [
                    'Open the extension settings and choose the "OpenAI Compatible" provider',
                    'Base URL: https://api.krisphyn.cc/v1',
                    'API key: sk-xxxxxxxx',
                    'Model ID: an existing model name, e.g. gpt-4o-mini, claude-sonnet-4-5, deepseek-chat',
                    'Enable image support and set the context length if you need them',
                    'Add several models to switch between them in chat',
                  ],
                },
                {
                  kind: 'callout',
                  tone: 'warn',
                  title: 'Model IDs are not validated locally',
                  text: 'A wrong name only fails at request time with 404. Copy the name from the marketplace.',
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
                      title: 'Open settings',
                      text: 'Cursor Settings → Models → OpenAI API Key.',
                    },
                    {
                      title: 'Fill key and base URL',
                      text: 'Enter the key, tick "Override OpenAI Base URL" and use https://api.krisphyn.cc/v1.',
                    },
                    {
                      title: 'Add the model',
                      text: 'Add a custom model with the exact site name and enable it; Cursor rejects unknown model names.',
                    },
                    {
                      title: 'Optionally use the Anthropic protocol',
                      text: 'For Claude models use https://api.krisphyn.cc (no /v1) with the same key.',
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
                  text: 'roles decides what the model is used for (chat, edit, autocomplete, embeddings). Wrong roles silently do nothing and waste quota.',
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
                  title: 'Provider prefix',
                  text: 'Aider expects a provider prefix such as openai/xxx. For the Anthropic protocol use anthropic/claude-sonnet-4-5 together with ANTHROPIC_BASE_URL.',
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
              label: 'OpenCode / terminal agents',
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
                  text: 'Any OpenAI-compatible agent that allows a custom baseURL follows the same recipe: point it here, pass the key, list the model names.',
                },
              ],
            },
            {
              id: 'desktop',
              label: 'Desktop clients',
              hint: 'Cherry Studio / NextChat / Chatbox / LobeChat',
              blocks: [
                {
                  kind: 'table',
                  columns: ['Client', 'Where', 'Base URL'],
                  rows: [
                    [
                      'Cherry Studio',
                      'Settings → Model providers → Add (OpenAI compatible)',
                      'https://api.krisphyn.cc/v1',
                    ],
                    [
                      'NextChat',
                      'Settings → Custom endpoint',
                      'https://api.krisphyn.cc',
                    ],
                    [
                      'Chatbox',
                      'Settings → Models → OpenAI API compatible',
                      'https://api.krisphyn.cc/v1',
                    ],
                    [
                      'LobeChat',
                      'Providers → OpenAI → Proxy URL',
                      'https://api.krisphyn.cc/v1',
                    ],
                  ],
                },
                {
                  kind: 'list',
                  items: [
                    'The API key is always sk-xxxxxxxx',
                    'Models usually need to be added manually: built-in lists contain upstream names that may not exist here',
                    'Most clients append /v1/chat/completions themselves, so the base URL should stop at /v1',
                  ],
                },
              ],
            },
            {
              id: 'server',
              label: 'Self-hosted',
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

print(llm.invoke("Introduce yourself in one sentence").content)`,
                },
                {
                  kind: 'list',
                  items: [
                    'Dify: Settings → Model provider → OpenAI-API-compatible, base URL https://api.krisphyn.cc/v1',
                    'Server-side integrations should use keys, not accounts: keys can be limited, revoked and audited individually',
                    'Set stream to true for streaming responses',
                    'Keep batch jobs serial or low-concurrency: the site shares one concurrency pool',
                  ],
                },
              ],
            },
            {
              id: 'routing',
              label: 'Groups and fallback order',
              hint: 'A key can be bound to several groups',
              blocks: [
                {
                  kind: 'text',
                  text: 'When creating or editing a key, the group field accepts multiple selections and the selection order is the fallback order. Groups are tried in order: when the current group has no available channel for the model, the next one is used automatically. Billing uses the group that succeeded.',
                },
                {
                  kind: 'list',
                  items: [
                    'One group = classic behaviour: only that group’s models and multiplier apply',
                    'Several groups = ordered fallback: useful for "cheap primary, premium backup" setups',
                    'The key list renders the order as groupA → groupB; hover for details',
                    'Multi-group keys enable cross-group retry: retries inside a group are exhausted before moving on',
                    'The model list of a multi-group key is the union of the selected groups',
                  ],
                },
                {
                  kind: 'callout',
                  tone: 'tip',
                  title: 'Recommended setup',
                  text: 'Put the stable but expensive group first and the cheap but flaky one after it: you keep costs down without a single group outage breaking everything.',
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
      title: 'Parameters',
      summary:
        'Common parameters per endpoint. Unlisted fields are forwarded to the upstream protocol unchanged.',
      blocks: [
        {
          kind: 'callout',
          tone: 'info',
          title: 'The upstream protocol decides',
          text: 'This site is a gateway: parameters are forwarded as-is. Whether a parameter has an effect depends on the model itself — a reasoning model may ignore temperature.',
        },
        {
          kind: 'tabs',
          tabs: [
            {
              id: 'chat',
              label: 'Chat /v1/chat/completions',
              blocks: [
                {
                  kind: 'params',
                  caption: 'Request body',
                  rows: [
                    {
                      name: 'model',
                      type: 'string',
                      required: true,
                      description: 'Model name as shown on this site.',
                    },
                    {
                      name: 'messages',
                      type: 'array',
                      required: true,
                      description:
                        'Roles: system / user / assistant / tool / developer. content may be a string or an array of parts.',
                    },
                    {
                      name: 'stream',
                      type: 'boolean',
                      description:
                        'SSE streaming: each line starts with data:, the stream ends with data: [DONE]. Interrupted streams are not rolled back.',
                    },
                    {
                      name: 'stream_options',
                      type: 'object',
                      description:
                        '{ "include_usage": true } appends a usage message at the end of the stream.',
                    },
                    {
                      name: 'temperature',
                      type: 'number',
                      description:
                        '0–2. Use 0–0.3 for code, extraction and structured output; 0.8+ for creative writing.',
                    },
                    {
                      name: 'top_p',
                      type: 'number',
                      description:
                        'Nucleus sampling, 0–1. Usually tune one of temperature / top_p.',
                    },
                    {
                      name: 'max_tokens',
                      type: 'integer',
                      description:
                        'Output cap (some newer models use max_completion_tokens). Reasoning tokens may count toward it.',
                    },
                    {
                      name: 'presence_penalty',
                      type: 'number',
                      description: 'Topic repetition penalty, -2–2.',
                    },
                    {
                      name: 'frequency_penalty',
                      type: 'number',
                      description: 'Token frequency penalty, -2–2.',
                    },
                    {
                      name: 'stop',
                      type: 'string | string[]',
                      description: 'Stop sequences, up to four.',
                    },
                    {
                      name: 'n',
                      type: 'integer',
                      description:
                        'Number of candidates. Values above 1 are billed accordingly.',
                    },
                    {
                      name: 'seed',
                      type: 'integer',
                      description:
                        'Random seed; usually reproduces results but not guaranteed by every upstream.',
                    },
                    {
                      name: 'tools',
                      type: 'array',
                      description:
                        'Function calling definitions following the OpenAI JSON Schema.',
                    },
                    {
                      name: 'tool_choice',
                      type: 'string | object',
                      description:
                        'auto / none / required, or a specific function.',
                    },
                    {
                      name: 'parallel_tool_calls',
                      type: 'boolean',
                      description:
                        'Allow multiple tool calls per turn; useful for agent loops.',
                    },
                    {
                      name: 'response_format',
                      type: 'object',
                      description:
                        '{ "type": "json_object" } for JSON output; json_schema for strict schemas.',
                    },
                    {
                      name: 'reasoning_effort',
                      type: 'string',
                      description:
                        'low / medium / high for reasoning models; matches the "reasoning effort" control in the playground.',
                    },
                    {
                      name: 'user',
                      type: 'string',
                      description:
                        'End-user identifier for upstream safety and analytics.',
                    },
                  ],
                },
                {
                  kind: 'code',
                  language: 'json',
                  filename: 'chat-request.json',
                  code: `{
  "model": "gpt-4o-mini",
  "messages": [{"role": "user", "content": "Group these log lines by level"}],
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
        "description": "Look up the weather for a city",
        "parameters": {
            "type": "object",
            "properties": {"city": {"type": "string"}},
            "required": ["city"],
        },
    },
}]

resp = client.chat.completions.create(
    model="gpt-4o-mini",
    messages=[{"role": "user", "content": "What is the weather in Beijing?"}],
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
              label: 'Image input',
              blocks: [
                {
                  kind: 'text',
                  text: 'Pass content as an array; images use the image_url structure with a public URL or a data:base64 payload.',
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
        {"type": "text", "text": "What is wrong in this screenshot?"},
        {"type": "image_url", "image_url": {"url": "https://example.com/a.png"}}
      ]
    }
  ]
}`,
                },
                {
                  kind: 'callout',
                  tone: 'warn',
                  title: 'Vision costs',
                  text: 'Not every model accepts images, and images are billed as vision tokens. Downscale large screenshots to about 1024px first.',
                },
              ],
            },
            {
              id: 'anthropic',
              label: 'Claude /v1/messages',
              blocks: [
                {
                  kind: 'params',
                  caption: 'Differences from the OpenAI shape',
                  rows: [
                    {
                      name: 'model',
                      type: 'string',
                      required: true,
                      description: 'e.g. claude-sonnet-4-5.',
                    },
                    {
                      name: 'max_tokens',
                      type: 'integer',
                      required: true,
                      description: 'Required, unlike the OpenAI protocol.',
                    },
                    {
                      name: 'system',
                      type: 'string',
                      description:
                        'System prompt is a separate field; messages only accept user and assistant.',
                    },
                    {
                      name: 'messages[].content',
                      type: 'string | array',
                      description:
                        'A string, or [{type:"text"},{type:"image",source:{...}}].',
                    },
                    {
                      name: 'tools',
                      type: 'array',
                      description: 'Shape: {name, description, input_schema}.',
                    },
                    {
                      name: 'tool_choice',
                      type: 'object',
                      description:
                        '{ "type": "auto" | "any" | "tool", "name": ... }.',
                    },
                    {
                      name: 'stream',
                      type: 'boolean',
                      description:
                        'SSE events: message_start → content_block_start → content_block_delta → message_delta → message_stop.',
                    },
                    {
                      name: 'thinking',
                      type: 'object',
                      description:
                        'Extended thinking; adds thinking blocks and extra token consumption.',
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
    "system": "You are a strict code reviewer",
    "messages": [{"role": "user", "content": "Review this SQL"}]
  }'`,
                },
                {
                  kind: 'callout',
                  tone: 'info',
                  title: 'Both auth headers work',
                  text: 'Authorization: Bearer sk-xxx and the Anthropic style x-api-key: sk-xxx are both accepted.',
                },
              ],
            },
            {
              id: 'embedding',
              label: 'Embeddings /v1/embeddings',
              blocks: [
                {
                  kind: 'params',
                  rows: [
                    {
                      name: 'model',
                      type: 'string',
                      required: true,
                      description: 'e.g. text-embedding-3-small.',
                    },
                    {
                      name: 'input',
                      type: 'string | string[]',
                      required: true,
                      description: 'Keep batches under ~96 items.',
                    },
                    {
                      name: 'encoding_format',
                      type: 'string',
                      description: 'float (default) or base64.',
                    },
                    {
                      name: 'dimensions',
                      type: 'integer',
                      description: 'Output size where supported.',
                    },
                    {
                      name: 'user',
                      type: 'string',
                      description: 'End-user identifier.',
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
    input=["first chunk", "second chunk"],
)

for item in resp.data:
    print(item.index, len(item.embedding))`,
                },
              ],
            },
            {
              id: 'image',
              label: 'Images /v1/images/generations',
              blocks: [
                {
                  kind: 'params',
                  rows: [
                    {
                      name: 'model',
                      type: 'string',
                      required: true,
                      description:
                        'Image model name available in an image-capable group.',
                    },
                    {
                      name: 'prompt',
                      type: 'string',
                      required: true,
                      description:
                        'Subject, style, composition, lighting and lens.',
                    },
                    {
                      name: 'n',
                      type: 'integer',
                      description: 'Number of images, billed per image.',
                    },
                    {
                      name: 'size',
                      type: 'string',
                      description:
                        'e.g. 1024x1024, 1792x1024 — model dependent.',
                    },
                    {
                      name: 'quality',
                      type: 'string',
                      description: 'standard / hd where supported.',
                    },
                    {
                      name: 'response_format',
                      type: 'string',
                      description: 'url (default) or b64_json.',
                    },
                    {
                      name: 'user',
                      type: 'string',
                      description: 'End-user identifier.',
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
    "model": "gpt-image-2",
    "prompt": "cyberpunk Tokyo street on a rainy night, neon reflections, cinematic",
    "n": 1,
    "size": "1024x1024"
  }'`,
                },
                {
                  kind: 'callout',
                  tone: 'warn',
                  title: 'Pick an image-capable group',
                  text: 'The API key must include a group that contains the image model (for example GPT-图片, Image, or Gemini-Banana), otherwise the request returns 503 "no available channel". See Image models below for the full guide, edits, and Gemini examples.',
                },
              ],
            },
            {
              id: 'audio',
              label: 'Audio /v1/audio/*',
              blocks: [
                {
                  kind: 'params',
                  caption: 'POST /v1/audio/speech',
                  rows: [
                    {
                      name: 'model',
                      type: 'string',
                      required: true,
                      description: 'Speech model name.',
                    },
                    {
                      name: 'input',
                      type: 'string',
                      required: true,
                      description: 'Text to synthesize.',
                    },
                    {
                      name: 'voice',
                      type: 'string',
                      required: true,
                      description: 'Voice id, listable via GET /v1/voices.',
                    },
                    {
                      name: 'response_format',
                      type: 'string',
                      description: 'mp3 / opus / aac / flac / wav / pcm.',
                    },
                    {
                      name: 'speed',
                      type: 'number',
                      description: '0.25–4.0.',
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
  -d '{"model":"tts-1","input":"Hello world","voice":"alloy","response_format":"mp3"}' \\
  --output hello.mp3`,
                },
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'transcription.sh',
                  code: `# transcription and translation use multipart/form-data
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
                    'Transcription response formats: json / text / srt / vtt',
                    'Keep audio under ~25MB and split long files; long audio may time out',
                    'Audio models must be available in an audio-tagged group',
                  ],
                },
              ],
            },
            {
              id: 'video',
              label: 'Video tasks /v1/videos',
              blocks: [
                {
                  kind: 'text',
                  text: 'Video models all use /v1/videos: POST to submit, GET to poll, then download the file from /content. See Video models below for the full fields, image-to-video examples and a complete Python script.',
                },
                {
                  kind: 'code',
                  language: 'bash',
                  filename: 'video-task.sh',
                  code: `# 1) Submit a task and keep the returned id
curl https://api.krisphyn.cc/v1/videos \
  -H "Authorization: Bearer sk-xxxxxxxx" \
  -H "Content-Type: application/json" \
  -d '{"model":"doubao-seedance-2.5","prompt":"an orange cat stretching on a windowsill","seconds":8,"resolution":"720p"}'

# 2) Poll: status is queued / in_progress / completed / failed
curl https://api.krisphyn.cc/v1/videos/<task_id> \
  -H "Authorization: Bearer sk-xxxxxxxx"

# 3) Download the MP4 once completed
curl -L https://api.krisphyn.cc/v1/videos/<task_id>/content \
  -H "Authorization: Bearer sk-xxxxxxxx" \
  --output result.mp4`,
                },
                {
                  kind: 'callout',
                  tone: 'info',
                  title: 'Polling advice',
                  text: 'Start at 5s and back off to 15–30s. Polling GET requests do not bill again; do not submit the same task twice. Failed tasks follow the settlement rules and are usually refunded automatically.',
                },
              ],
            },
            {
              id: 'tts-native',
              label: 'Native TTS',
              blocks: [
                {
                  kind: 'text',
                  text: 'Besides the OpenAI compatible /v1/audio/speech, the native asynchronous speech protocol is available for long text, batches and custom voices.',
                },
                {
                  kind: 'table',
                  columns: ['Endpoint', 'Method', 'Purpose'],
                  rows: [
                    ['/v1/tts', 'POST', 'Submit a synthesis task'],
                    ['/v1/tts/stream', 'POST', 'Streaming synthesis'],
                    [
                      '/v1/speech/results?uuid=...',
                      'GET',
                      'Poll your own task',
                    ],
                    ['/v1/voices', 'GET', 'List voices'],
                  ],
                },
                {
                  kind: 'code',
                  language: 'json',
                  filename: 'tts-native.json',
                  code: `{
  "model": "doubao-tts",
  "text": "Long text to synthesize",
  "voice": "zh_female_qingxin",
  "format": "mp3",
  "speed": 1.0,
  "stream": false
}`,
                },
                {
                  kind: 'callout',
                  tone: 'tip',
                  title: 'When to use which',
                  text: 'Short sentence and mp3 → /v1/audio/speech. Long text, batches, many voices → /v1/tts plus polling.',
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
      title: 'Errors',
      summary:
        'Read the status code and message, then check channels and groups. Every request has a request id in the logs.',
      blocks: [
        {
          kind: 'table',
          columns: ['Status', 'Typical message', 'Cause', 'Fix'],
          rows: [
            [
              '400',
              'invalid request body',
              'Missing field, wrong type, or unsupported parameter',
              'Check the JSON against the parameter tables',
            ],
            [
              '401',
              'invalid access token',
              'Missing or invalid key',
              'Send Authorization: Bearer sk-xxx',
            ],
            [
              '403',
              'group not allowed / quota insufficient',
              'The key group cannot use the model, or quota is exhausted',
              'Use a key from the right group, or top up',
            ],
            [
              '403',
              'identity declaration required',
              'The group requires the overseas-user declaration',
              'Complete the declaration on the profile page',
            ],
            [
              '404',
              'model not found',
              'Wrong model name, or not in this group',
              'Copy the exact name from GET /v1/models',
            ],
            [
              '413',
              'request entity too large',
              'Long context or a large base64 image',
              'Trim the context or downscale images',
            ],
            [
              '429',
              'queue timeout / rate limited',
              'The shared concurrency pool is full',
              'Retry with exponential backoff',
            ],
            [
              '500',
              'relay error / upstream error',
              'Upstream failure or rejected parameters',
              'Capture the request id and retry',
            ],
            [
              '502',
              'bad gateway',
              'The connection to the upstream was reset',
              'Retry later; frequent errors mean an unstable upstream',
            ],
            [
              '503',
              'no available channel',
              'No channel for this model in this group',
              'Retry, or use another group/model; multi-group keys fall back automatically',
            ],
          ],
        },
        {
          kind: 'callout',
          tone: 'tip',
          title: 'Triage order',
          text: '① Read the status code and message → ② look up the request id in the usage log to see the channel, group and token usage → ③ decide whether it is a request-side or channel-side problem → ④ fix parameters or switch groups.',
        },
        {
          kind: 'list',
          items: [
            '"No available channel" is not a key problem: the group simply has no usable channel for that model',
            '"Upstream error" means the request reached the channel and the upstream rejected it or failed',
            '"Quota insufficient" means balance and subscription quota are both exhausted',
            '"Group not allowed" means the model is not available in the groups bound to the key',
            'Interrupted streams are not rolled back and are billed for the tokens already produced',
            'If one group returns intermittent 503 while others work, bind an extra group as a fallback',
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
            if exc.status_code in RETRYABLE and attempt < retries - 1:
                delay = min(2 ** attempt + random.random(), 30)
                time.sleep(delay)
                continue
            raise`,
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
      return await client.chat.completions.create({ model: 'gpt-4o-mini', messages })
    } catch (err) {
      const retryable = [429, 500, 502, 503].includes(err?.status)
      if (!retryable || attempt === retries - 1) throw err
      await sleep(Math.min(2 ** attempt * 1000 + Math.random() * 500, 30000))
    }
  }
}`,
        },
        {
          kind: 'callout',
          tone: 'danger',
          title: 'Never retry without delay',
          text: 'Immediate retries after 429 keep the pool saturated and cause an avalanche. Always back off exponentially, cap the retries, and avoid firing many parallel requests.',
        },
        {
          kind: 'code',
          language: 'bash',
          filename: 'debug-curl.sh',
          code: `# shortest debugging path: status, body and request id
curl -sS -D - https://api.krisphyn.cc/v1/chat/completions \\
  -H "Authorization: Bearer sk-xxxxxxxx" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"gpt-4o-mini","messages":[{"role":"user","content":"hi"}]}' \\
  | tee /tmp/resp.txt`,
        },
      ],
    },
    {
      id: 'billing',
      icon: 'wallet',
      title: 'Billing',
      summary:
        'Subscription quota is consumed before the wallet balance, and each modality is billed differently.',
      blocks: [
        {
          kind: 'table',
          columns: ['Modality', 'Billing', 'Notes'],
          rows: [
            [
              'Text',
              'Per token',
              'Input, output, cache read and cache write priced separately',
            ],
            ['Images', 'Per image', 'Price depends on size and quality'],
            [
              'Speech synthesis',
              'Per character / call',
              'Defined by the channel',
            ],
            ['Speech recognition', 'Per second', 'Billed by audio duration'],
            [
              'Video tasks',
              'Per second / call',
              'Defined by the task plugin; failures refunded',
            ],
          ],
        },
        {
          kind: 'list',
          items: [
            'Balance, subscription quota and usage details live in Wallet, Subscriptions & Payment and Usage Logs',
            'Cache hits cost far less than regular input — reuse identical prefixes for long contexts',
            'Subscription quota is consumed before the wallet balance',
            'The final price is model multiplier × group multiplier, so switching groups changes the bill',
            'Failed requests are usually free; streams are billed for produced tokens',
          ],
        },
        {
          kind: 'callout',
          tone: 'info',
          title: 'Why a log row shows "-"',
          text: 'Failed requests, refunds and unsettled task usage show no cost until settlement completes.',
        },
      ],
    },
    {
      id: 'limits',
      icon: 'gauge',
      title: 'Concurrency, fallback and priority pass',
      summary:
        'One shared concurrency pool, ordered fallback for multi-group keys, and a priority pass that only changes queue order.',
      blocks: [
        {
          kind: 'text',
          text: 'The whole site shares one concurrency pool, with optional per-group limits. When the pool is full, requests wait in a queue and 429 is returned once the wait exceeds the limit.',
        },
        {
          kind: 'list',
          items: [
            'Multi-group keys fall back in the selected order: no channel in the current group switches to the next',
            'Multi-group keys enable cross-group retry: retries inside a group are exhausted first',
            'A priority pass grants no quota and changes no pricing; it only wins a slot earlier when the pool is full',
            'Eligibility is evaluated per request and only while the pass is valid',
            'Usage logs mark every request made while holding a pass with a gold badge',
            'Back off exponentially on 429 instead of firing many requests at once',
          ],
        },
        {
          kind: 'callout',
          tone: 'info',
          title: 'Checking your own pass',
          text: 'Open Subscriptions & Payment; pass plans are listed with a gold "Priority pass" badge.',
        },
      ],
    },
  ],
}
