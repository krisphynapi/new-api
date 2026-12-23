export const meta = {
  apiVersion: 1,
  key: "request-filter",
  name: { en: "Request filter", zh: "请求过滤" },
  description: {
    en: "Rejects, masks or replaces keyword and regular expression matches in requests, with optional reply filtering",
    zh: "对请求中命中关键词或正则表达式的内容执行拒绝、打码或替换，也可检查回复",
  },
  version: "1.1.0",
  author: { name: "QuantumNous" },
  configSchema: {
    type: "object",
    properties: {
      action: {
        type: "string",
        title: { en: "Action on match", zh: "命中后的处理" },
        description: { en: "What to do when a rule or keyword matches", zh: "命中规则或关键词时的处理方式" },
        enum: ["reject", "mask", "replace"],
        enumTitles: [
          { en: "Reject the request", zh: "拒绝请求" },
          { en: "Mask matches", zh: "打码替换" },
          { en: "Replace matches", zh: "替换为指定文本" },
        ],
        default: "reject",
      },
      replacement: {
        type: "string",
        title: { en: "Replacement text", zh: "替换文本" },
        description: { en: "Text that replaces each match", zh: "替换每处命中的文本" },
        default: "[filtered]",
        minLength: 1,
        maxLength: 64,
        visibleWhen: { action: ["replace"] },
      },
      userIds: {
        type: "array",
        format: "users",
        title: { en: "Apply only to users", zh: "仅对指定用户生效" },
        description: {
          en: "Leave empty to check every user; otherwise only these users are checked",
          zh: "留空时检查所有用户；填写后只检查这些用户",
        },
        default: [],
        maxItems: 100,
        uniqueItems: true,
        items: {
          type: "string",
          title: { en: "User", zh: "用户" },
          pattern: "^[1-9][0-9]{0,15}$",
        },
      },
      exemptUserIds: {
        type: "array",
        format: "users",
        title: { en: "Exempt users (whitelist)", zh: "豁免用户（白名单）" },
        description: {
          en: "These users always skip the filter, even when they match",
          zh: "这些用户始终跳过过滤，即使命中也不处理",
        },
        default: [],
        maxItems: 100,
        uniqueItems: true,
        items: {
          type: "string",
          title: { en: "User", zh: "用户" },
          pattern: "^[1-9][0-9]{0,15}$",
        },
      },
      groups: {
        type: "array",
        format: "groups",
        title: { en: "Apply only to groups", zh: "仅对指定分组生效" },
        description: {
          en: "Leave empty to check every group; otherwise only these groups are checked",
          zh: "留空时检查所有分组；填写后只检查这些分组",
        },
        default: [],
        maxItems: 100,
        uniqueItems: true,
        items: {
          type: "string",
          title: { en: "Group", zh: "分组" },
          minLength: 1,
          maxLength: 64,
        },
      },
      exemptGroups: {
        type: "array",
        format: "groups",
        title: { en: "Exempt groups (whitelist)", zh: "豁免分组（白名单）" },
        description: {
          en: "Requests from these groups always skip the filter",
          zh: "这些分组下的请求始终跳过过滤",
        },
        default: [],
        maxItems: 100,
        uniqueItems: true,
        items: {
          type: "string",
          title: { en: "Group", zh: "分组" },
          minLength: 1,
          maxLength: 64,
        },
      },
      rules: {
        type: "array",
        title: { en: "Rules", zh: "规则" },
        description: { en: "A matching rule triggers the chosen action", zh: "命中任一规则时触发所选处理" },
        default: [],
        maxItems: 500,
        items: {
          type: "object",
          title: { en: "Rule", zh: "规则" },
          description: { en: "Text that causes a rejection", zh: "会导致拒绝的文本" },
          required: ["pattern"],
          properties: {
            pattern: {
              type: "string",
              title: { en: "Keyword or expression", zh: "关键词或表达式" },
              description: { en: "Keyword or regular expression to match", zh: "要匹配的关键词或正则表达式" },
              minLength: 1,
              maxLength: 1024,
              examples: ["internal use only"],
            },
            type: {
              type: "string",
              title: { en: "Match type", zh: "匹配方式" },
              description: { en: "How the pattern is matched", zh: "匹配内容的方式" },
              enum: ["keyword", "regex"],
              enumTitles: [
                { en: "Keyword", zh: "关键词" },
                { en: "Regular expression", zh: "正则表达式" },
              ],
              default: "keyword",
            },
            caseSensitive: {
              type: "boolean",
              title: { en: "Case sensitive", zh: "区分大小写" },
              description: { en: "Whether letter case must match", zh: "是否区分大小写" },
              default: false,
            },
            id: {
              type: "string",
              title: { en: "Rule ID", zh: "规则 ID" },
              description: {
                en: "Recorded in logs when the rule matches; leave empty to number rules in order",
                zh: "命中时记录在日志中，留空时按顺序编号",
              },
              maxLength: 64,
              examples: ["internal-docs"],
            },
          },
        },
      },
      keywords: {
        type: "string",
        format: "keywords",
        title: { en: "Keyword list", zh: "关键词列表" },
        description: {
          en: "One per line; a keyword match triggers the chosen action",
          zh: "每行一个，命中关键词时触发所选处理",
        },
        default: "",
        maxLength: 1048576,
      },
      keywordsCaseSensitive: {
        type: "boolean",
        title: { en: "Keywords are case sensitive", zh: "关键词区分大小写" },
        default: false,
      },
      message: {
        type: "string",
        title: { en: "Rejection message", zh: "拒绝提示" },
        description: {
          en: "Shown to the client; leave empty for the default message",
          zh: "返回给客户端，留空时使用默认提示",
        },
        default: "",
        maxLength: 256,
        examples: ["This request contains content that is not allowed"],
        visibleWhen: { action: ["reject"] },
      },
      replies: {
        type: "boolean",
        title: { en: "Check replies", zh: "检查回复" },
        description: {
          en: "Also stop or mask model replies that match a rule",
          zh: "同时中止或遮盖命中规则的模型回复",
        },
        default: false,
      },
    },
  },
  samples: [
    {
      name: { en: "Internal memo", zh: "内部备忘录" },
      lang: "en",
      format: "openai",
      body: {
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: "Summarize this memo. It is marked internal use only: Q3 revenue grew 12 percent." }],
      },
      reply: "This memo is for internal use only. It reports that Q3 revenue grew 12 percent.",
    },
    {
      name: { en: "Internal memo", zh: "内部备忘录" },
      lang: "zh",
      format: "openai",
      body: {
        model: "gpt-4o-mini",
        messages: [{ role: "user", content: "总结这份备忘录，它标注了仅限内部使用：第三季度收入增长 12%。" }],
      },
      reply: "这份备忘录仅限内部使用，内容是第三季度收入增长 12%。",
    },
  ],
};

const TEXT_PART_TYPES = ["text", "input_text", "output_text"];
const MEDIA_PLACEHOLDER = /^\[media:\d+\]$/;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function pointerToken(token) {
  return String(token).replace(/~/g, "~0").replace(/\//g, "~1");
}

function pushText(texts, path, value) {
  if (typeof value === "string" && value !== "" && !MEDIA_PLACEHOLDER.test(value)) texts.push({ path: path, text: value });
}

// pushJSON adds a string as it is and any other value, such as a parameter
// schema or the arguments of a tool call, as its JSON text. The field keeps
// the JSON value so a match can be rewritten where it sits.
function pushJSON(texts, path, value) {
  if (typeof value === "string") pushText(texts, path, value);
  else if (value !== undefined && value !== null) {
    const text = JSON.stringify(value);
    if (typeof text === "string" && text !== "" && !MEDIA_PLACEHOLDER.test(text)) texts.push({ path: path, text: text, json: value });
  }
}

// Message content: a string, or parts in the OpenAI, Responses, Claude or
// Gemini shape. Claude tool calls and results and Gemini function calls and
// responses count too; a tool result block other than text or a file counts
// as its JSON. A Claude document may carry its text in the body.
function collectContent(texts, path, content, inToolResult) {
  if (typeof content === "string") {
    pushText(texts, path, content);
    return;
  }
  if (!Array.isArray(content)) return;
  for (let i = 0; i < content.length; i++) {
    const partPath = path + "/" + i;
    const part = content[i];
    if (typeof part === "string") {
      pushText(texts, partPath, part);
      continue;
    }
    if (!isObject(part) || part.thought === true) continue;
    const call = part.functionCall || part.function_call;
    const response = part.functionResponse || part.function_response;
    if (typeof part.text === "string" && (part.type === undefined || TEXT_PART_TYPES.includes(part.type))) {
      pushText(texts, partPath + "/text", part.text);
    } else if (part.type === "tool_use") {
      pushText(texts, partPath + "/name", part.name);
      pushJSON(texts, partPath + "/input", part.input);
    } else if (part.type === "tool_result") {
      collectContent(texts, partPath + "/content", part.content, true);
    } else if (part.type === "document" && isObject(part.source)) {
      if (part.source.type === "text") pushText(texts, partPath + "/source/data", part.source.data);
      else if (part.source.type === "content") collectContent(texts, partPath + "/source/content", part.source.content);
    } else if (isObject(call)) {
      const callKey = part.functionCall ? "functionCall" : "function_call";
      pushText(texts, partPath + "/" + callKey + "/name", call.name);
      pushJSON(texts, partPath + "/" + callKey + "/args", call.args);
    } else if (isObject(response)) {
      const responseKey = part.functionResponse ? "functionResponse" : "function_response";
      pushText(texts, partPath + "/" + responseKey + "/name", response.name);
      if (isObject(response.response)) {
        for (const [key, value] of Object.entries(response.response)) {
          pushJSON(texts, partPath + "/" + responseKey + "/response/" + pointerToken(key), value);
        }
      }
    } else if (inToolResult && part.type !== "image") {
      pushJSON(texts, partPath, part);
    }
  }
}

// Responses input items: messages, tool calls with their names, arguments or
// input, and tool outputs.
const OUTPUT_ITEM_TYPES = ["function_call_output", "custom_tool_call_output", "local_shell_call_output"];

function collectInputItems(texts, path, items) {
  for (let i = 0; i < items.length; i++) {
    const itemPath = path + "/" + i;
    const item = items[i];
    if (typeof item === "string") {
      pushText(texts, itemPath, item);
      continue;
    }
    if (!isObject(item)) continue;
    pushText(texts, itemPath + "/name", item.name);
    if (item.content !== undefined) collectContent(texts, itemPath + "/content", item.content);
    else if (item.type === "function_call") pushJSON(texts, itemPath + "/arguments", item.arguments);
    else if (item.type === "custom_tool_call") pushJSON(texts, itemPath + "/input", item.input);
    else if (OUTPUT_ITEM_TYPES.includes(item.type)) collectContent(texts, itemPath + "/output", item.output);
    else if (TEXT_PART_TYPES.includes(item.type)) pushText(texts, itemPath + "/text", item.text);
  }
}

// Task text fields beside prompt: negative prompts, and song lyrics and
// descriptions.
const TASK_TEXT_KEYS = ["negative_prompt", "negativePrompt", "lyrics", "gpt_description_prompt"];
// Members of a Responses request that hold text as JSON.
const RESPONSES_JSON_KEYS = ["metadata", "text", "tool_choice"];
// Formats whose whole body is text to check: Codex web search, and DeepSeek
// search and fetch.
const WHOLE_BODY_FORMATS = ["openai_alpha_search", "deepseek_tools"];

// The text of a request in any format: chat messages with their names and
// tool calls, Claude system, Responses instructions and input items, Gemini
// contents and system instruction, tool declarations, the prompt of image
// and completion requests, embedding inputs and rerank queries and
// documents. A Responses compaction is checked as the JSON of its
// instructions and input. Task submissions add their prompts: at the top
// level, under input or parameters, in instances and in content parts.
function collectTexts(body, format) {
  const texts = [];
  if (!isObject(body)) return texts;
  if (WHOLE_BODY_FORMATS.includes(format)) {
    pushJSON(texts, "", body);
    return texts;
  }
  if (format === "openai_responses_compaction") {
    pushJSON(texts, "/instructions", body.instructions);
    pushJSON(texts, "/input", body.input);
    return texts;
  }
  if (Array.isArray(body.messages)) {
    for (let i = 0; i < body.messages.length; i++) {
      const message = body.messages[i];
      if (!isObject(message)) continue;
      const messagePath = "/messages/" + i;
      collectContent(texts, messagePath + "/content", message.content);
      pushText(texts, messagePath + "/name", message.name);
      // Tools a message declares count as top-level tools do.
      pushJSON(texts, messagePath + "/tools", message.tools);
      if (!Array.isArray(message.tool_calls)) continue;
      for (let j = 0; j < message.tool_calls.length; j++) {
        const call = message.tool_calls[j];
        if (!isObject(call)) continue;
        const callPath = messagePath + "/tool_calls/" + j;
        if (call.custom !== undefined) {
          pushJSON(texts, callPath + "/custom", call.custom);
        } else if (isObject(call.function)) {
          pushText(texts, callPath + "/function/name", call.function.name);
          pushJSON(texts, callPath + "/function/arguments", call.function.arguments);
        }
      }
    }
  }
  collectContent(texts, "/system", body.system);
  if (Array.isArray(body.instructions)) collectInputItems(texts, "/instructions", body.instructions);
  else pushText(texts, "/instructions", body.instructions);
  if (isObject(body.prompt)) pushJSON(texts, "/prompt", body.prompt);
  else collectContent(texts, "/prompt", body.prompt);
  if (typeof body.input === "string") pushText(texts, "/input", body.input);
  else if (Array.isArray(body.input)) collectInputItems(texts, "/input", body.input);
  if (Array.isArray(body.contents)) {
    for (let i = 0; i < body.contents.length; i++) {
      const content = body.contents[i];
      if (isObject(content)) collectContent(texts, "/contents/" + i + "/parts", content.parts);
    }
  }
  for (const key of ["systemInstruction", "system_instruction"]) {
    if (isObject(body[key])) collectContent(texts, "/" + key + "/parts", body[key].parts);
  }
  // Tool names, descriptions and parameter schemas, in every format.
  pushJSON(texts, "/tools", body.tools);
  if (format === "openai_responses") {
    for (const key of RESPONSES_JSON_KEYS) pushJSON(texts, "/" + key, body[key]);
  }
  // Gemini embedding requests: one content, or a batch of requests.
  if (isObject(body.content)) collectContent(texts, "/content/parts", body.content.parts);
  if (Array.isArray(body.requests)) {
    for (let i = 0; i < body.requests.length; i++) {
      const request = body.requests[i];
      if (isObject(request) && isObject(request.content)) collectContent(texts, "/requests/" + i + "/content/parts", request.content.parts);
    }
  }
  pushText(texts, "/query", body.query);
  if (Array.isArray(body.documents)) {
    for (let i = 0; i < body.documents.length; i++) pushJSON(texts, "/documents/" + i, body.documents[i]);
  }
  for (const key of TASK_TEXT_KEYS) collectContent(texts, "/" + key, body[key]);
  if (isObject(body.input)) {
    collectContent(texts, "/input/prompt", body.input.prompt);
    pushText(texts, "/input/negative_prompt", body.input.negative_prompt);
    if (Array.isArray(body.input.messages)) {
      for (let i = 0; i < body.input.messages.length; i++) {
        const message = body.input.messages[i];
        if (isObject(message)) collectContent(texts, "/input/messages/" + i + "/content", message.content);
      }
    }
  }
  if (isObject(body.parameters)) pushText(texts, "/parameters/negative_prompt", body.parameters.negative_prompt);
  if (Array.isArray(body.instances)) {
    for (let i = 0; i < body.instances.length; i++) {
      const instance = body.instances[i];
      if (isObject(instance)) pushText(texts, "/instances/" + i + "/prompt", instance.prompt);
    }
  }
  if (Array.isArray(body.content)) collectContent(texts, "/content", body.content);
  return texts;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Go-style patterns often start with (?i); JavaScript takes it as a flag.
function compileRule(rule, id) {
  const caseSensitive = rule.caseSensitive === true;
  if (rule.type !== "regex") {
    return {
      id: id,
      pattern: rule.pattern,
      keyword: caseSensitive ? rule.pattern : rule.pattern.toLowerCase(),
      caseSensitive: caseSensitive,
      keywordRegex: new RegExp(escapeRegex(rule.pattern), caseSensitive ? "g" : "gi"),
    };
  }
  let source = rule.pattern;
  let insensitive = !caseSensitive;
  if (source.startsWith("(?i)")) {
    source = source.slice(4);
    insensitive = true;
  }
  try {
    return { id: id, pattern: rule.pattern, regex: new RegExp(source, insensitive ? "gi" : "g") };
  } catch (error) {
    throw new Error('Rule "' + id + '" has an invalid regular expression');
  }
}

// A rule without an id is named by its position in the list: rule-1, rule-2.
function compileRules(config) {
  const rules = config.rules || [];
  const compiled = [];
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i];
    if (isObject(rule) && rule.pattern) compiled.push(compileRule(rule, rule.id || "rule-" + (i + 1)));
  }
  return compiled;
}

function matches(rule, text, lowered) {
  if (rule.regex) {
    rule.regex.lastIndex = 0;
    return rule.regex.test(text);
  }
  return (rule.caseSensitive ? text : lowered).includes(rule.keyword);
}

// The keyword list stays in Go: a hook reads ctx.config.keywords as
// {count, longest}, and utils.keywords finds the words in a text.
function hasKeywords(config) {
  return isObject(config.keywords) && config.keywords.count > 0;
}

const MAX_FINDINGS = 64;

// matchHits returns every hit of the configured rules or, when no rule hits,
// of the keyword list: rule id, the text that triggered it and its category.
// The matched keyword/pattern is carried in findings so users and the client
// know what was rejected in logs; a finding holds at most 256 runes.
function matchHits(config, rules, texts) {
  const hits = [];
  const seen = new Set();
  const add = (id, matched, category) => {
    const text = findingText(matched);
    const key = category + "\u0000" + text;
    if (seen.has(key)) return false;
    seen.add(key);
    hits.push({ id, matched: text, category });
    return true;
  };
  if (rules.length > 0) {
    const lowered = texts.map((text) => text.toLowerCase());
    for (const rule of rules) {
      for (let i = 0; i < texts.length; i++) {
        if (matches(rule, texts[i], lowered[i])) {
          add(rule.id, rule.pattern, "rule");
          break;
        }
      }
      if (hits.length >= MAX_FINDINGS) return hits;
    }
  }
  if (hits.length > 0) return hits;
  // A keyword is one line, so joining the texts by line breaks finds no
  // keyword that none of them holds.
  if (hasKeywords(config) && texts.length > 0) {
    const found = utils.keywords("keywords", texts.join("\n"), { caseSensitive: config.keywordsCaseSensitive === true });
    for (const keyword of found) {
      add("keywords", keyword, "keyword");
      if (hits.length >= MAX_FINDINGS) break;
    }
  }
  return hits;
}

function findingsOf(hits) {
  return hits.map((hit) => ({ rule: hit.matched, category: hit.category, count: 1 }));
}

function findingText(text) {
  const runes = Array.from(text);
  return runes.length > 256 ? runes.slice(0, 256).join("") : text;
}

function addFinding(findings, rule, category, count) {
  const text = findingText(rule);
  for (const finding of findings) {
    if (finding.rule === text && finding.category === category) {
      finding.count += count;
      return;
    }
  }
  if (findings.length < MAX_FINDINGS) findings.push({ rule: text, category: category, count: count });
}

// The keyword utility returns at most 32 distinct keywords. When it reaches
// that bound, the text is split to find the rest; overlapping halves keep a
// keyword that crosses the split whole.
function keywordsIn(config, text) {
  const caseSensitive = config.keywordsCaseSensitive === true;
  const longest = Math.max(1, config.keywords.longest || 1);
  const found = new Set();
  const scan = (start, end) => {
    if (end <= start) return;
    const words = utils.keywords("keywords", text.slice(start, end), { caseSensitive });
    if (words.length < 32 || end - start <= 2 * longest) {
      for (const word of words) found.add(word);
      return;
    }
    const mid = start + Math.floor((end - start) / 2);
    scan(start, Math.min(end, mid + longest - 1));
    scan(Math.max(start + 1, mid - longest + 1), end);
  };
  scan(0, text.length);
  return [...found];
}

function ruleSpans(rule, text) {
  const regex = rule.regex || rule.keywordRegex;
  regex.lastIndex = 0;
  const spans = [];
  for (const match of text.matchAll(regex)) {
    if (match[0] !== "") spans.push({ start: match.index, end: match.index + match[0].length });
  }
  return spans;
}

// matchSpans finds every match of the rules and the keyword list in text, in
// UTF-16 code units, and adds a finding for each rule or keyword.
function matchSpans(config, rules, text, findings) {
  const spans = [];
  for (const rule of rules) {
    const found = ruleSpans(rule, text);
    if (found.length === 0) continue;
    spans.push(...found);
    addFinding(findings, rule.pattern, "rule", found.length);
  }
  if (hasKeywords(config) && text !== "") {
    const caseSensitive = config.keywordsCaseSensitive === true;
    for (const keyword of keywordsIn(config, text)) {
      const regex = new RegExp(escapeRegex(keyword), caseSensitive ? "g" : "gi");
      let count = 0;
      for (const match of text.matchAll(regex)) {
        if (match[0] === "") continue;
        spans.push({ start: match.index, end: match.index + match[0].length });
        count++;
      }
      if (count > 0) addFinding(findings, keyword, "keyword", count);
    }
  }
  return spans;
}

function mergeSpans(spans) {
  const sorted = spans.slice().sort((a, b) => a.start - b.start || a.end - b.end);
  const merged = [];
  for (const span of sorted) {
    const last = merged[merged.length - 1];
    if (last && span.start < last.end) {
      if (span.end > last.end) last.end = span.end;
    } else {
      merged.push({ start: span.start, end: span.end });
    }
  }
  return merged;
}

function replaceMatches(config, rules, text, replacement, findings) {
  const spans = matchSpans(config, rules, text, findings);
  if (spans.length === 0) return { text: text, changed: false };
  let result = "";
  let from = 0;
  for (const span of mergeSpans(spans)) {
    result += text.slice(from, span.start) + replacement;
    from = span.end;
  }
  return { text: result + text.slice(from), changed: true };
}

function replaceJSON(config, rules, value, path, replacement, findings, state) {
  if (typeof value === "string") {
    if (MEDIA_PLACEHOLDER.test(value)) return value;
    const replaced = replaceMatches(config, rules, value, replacement, findings);
    if (replaced.changed) {
      state.changed = true;
      state.ops.push({ op: "replace", path: path, value: replaced.text });
    }
    return replaced.text;
  }
  if (Array.isArray(value)) {
    return value.map((item, index) => replaceJSON(config, rules, item, path + "/" + index, replacement, findings, state));
  }
  if (isObject(value)) {
    const result = {};
    for (const [key, item] of Object.entries(value)) {
      const keyReplaced = key === "" ? { text: key, changed: false } : replaceMatches(config, rules, key, replacement, findings);
      if (keyReplaced.changed) {
        state.changed = true;
        state.keysChanged = true;
      }
      result[keyReplaced.text] = replaceJSON(config, rules, item, path + "/" + pointerToken(key), replacement, findings, state);
    }
    return result;
  }
  return value;
}

// patchJSONField returns the json.patch operations that rewrite a JSON field,
// nil when the field cannot be patched safely (a renamed key in a value that
// holds a media placeholder).
function patchJSONField(config, rules, field, replacement, findings) {
  const state = { changed: false, keysChanged: false, ops: [] };
  const value = replaceJSON(config, rules, field.json, field.path, replacement, findings, state);
  if (!state.changed) return [];
  if (!state.keysChanged) return state.ops;
  if (/\[media:\d+\]/.test(JSON.stringify(field.json))) return null;
  return [{ op: "replace", path: field.path, value: value }];
}

// The text of the request's documents: text, PDF and DOCX files, as far as
// the host reads them. Images, and files the request only names by id or
// URL, are not read.
function documentAttachments() {
  const documents = [];
  for (const attachment of utils.attachments()) {
    if (!attachment.ref || attachment.kind !== "document") continue;
    const read = utils.mediaText(attachment.ref);
    if (read && typeof read.text === "string") documents.push({ attachment: attachment, read: read, text: read.text });
  }
  return documents;
}

// The host has already selected instances by group, channel and model. The
// exempt users and groups skip this filter; the remaining user and group
// lists limit it to those users and groups. It reads the authenticated user
// and the request's group, not fields of the request body.
function shouldCheck(config, ctx) {
  const user = ctx.user;
  if (user && Array.isArray(config.exemptUserIds) && config.exemptUserIds.includes(String(user.id))) return false;
  if (ctx.group && Array.isArray(config.exemptGroups) && config.exemptGroups.includes(ctx.group)) return false;
  const groups = Array.isArray(config.groups) ? config.groups : [];
  if (groups.length > 0 && !(ctx.group && groups.includes(ctx.group))) return false;
  const ids = Array.isArray(config.userIds) ? config.userIds : [];
  if (ids.length > 0 && !(user && ids.includes(String(user.id)))) return false;
  return true;
}

function rejectWith(config, findings, ruleId) {
  const result = { action: "reject", code: "request_filtered", findings: findings };
  if (ruleId) result.ruleId = ruleId;
  if (config.message) result.message = config.message;
  return result;
}

function replaceInRequest(config, rules, ctx, req, action) {
  const replacement = action === "mask" ? "***" : config.replacement || "[filtered]";
  const findings = [];
  const ops = [];
  for (const field of collectTexts(req.body, ctx.format)) {
    if (field.json !== undefined) {
      const fieldOps = patchJSONField(config, rules, field, replacement, findings);
      if (fieldOps === null) return rejectWith(config, findings);
      ops.push(...fieldOps);
      continue;
    }
    const replaced = replaceMatches(config, rules, field.text, replacement, findings);
    if (replaced.changed) ops.push({ op: "replace", path: field.path, value: replaced.text });
  }
  const media = [];
  for (const doc of documentAttachments()) {
    const replaced = replaceMatches(config, rules, doc.text, replacement, findings);
    if (!replaced.changed) continue;
    if (doc.attachment.rewritable !== true || doc.read.truncated || !/^\[media:\d+\]$/.test(doc.attachment.ref)) {
      return rejectWith(config, findings);
    }
    media.push({ type: "media.text", media: Number(doc.attachment.ref.slice(7, -1)), text: replaced.text });
  }
  if (findings.length === 0) return { action: "continue" };
  if (ops.length > 512 || (ops.length > 0 ? 1 : 0) + media.length > 32) return rejectWith(config, findings);
  const effects = [];
  if (ops.length > 0) effects.push({ type: "json.patch", ops: ops });
  effects.push(...media);
  return { action: "continue", effects: effects, findings: findings };
}

// check reads the attachments only at ingress, and only when asked. A
// non-reject action rewrites matches at ingress; egress reads the final body
// and can only reject text that still matches.
function check(ctx, req, ingress) {
  const config = ctx.config || {};
  if (!shouldCheck(config, ctx)) return { action: "continue" };
  const rules = compileRules(config);
  if (rules.length === 0 && !hasKeywords(config)) return { action: "continue" };
  const action = config.action || "reject";
  if (ingress && action !== "reject") return replaceInRequest(config, rules, ctx, req, action);
  let hits = matchHits(
    config,
    rules,
    collectTexts(req.body, ctx.format).map((field) => field.text)
  );
  if (hits.length === 0 && ingress)
    hits = matchHits(
      config,
      rules,
      documentAttachments().map((doc) => doc.text)
    );
  if (hits.length === 0) return { action: "continue" };
  return rejectWith(config, findingsOf(hits), hits[0].id);
}

// Runs when an instance is saved, so a rule that cannot compile is refused
// there instead of failing every request.
export function validateConfig(config) {
  config = config || {};
  for (const key of ["userIds", "exemptUserIds"]) {
    if ((config[key] || []).some((id) => !Number.isSafeInteger(Number(id)))) {
      throw new Error("User IDs must be safe integers");
    }
  }
  if ((config.action || "reject") === "replace") {
    const replacement = typeof config.replacement === "string" ? config.replacement : "";
    if (replacement === "") throw new Error("Replacement text must not be empty");
    if (/\[media:\d+\]/.test(replacement)) throw new Error("Replacement text must not contain a media placeholder");
  }
  compileRules(config);
}

export function ingress(ctx, req) {
  return check(ctx, req, true);
}

// The final body may carry text added after ingress, such as a channel's
// parameter override. Attachments are as ingress read them.
export function egress(ctx, req) {
  return check(ctx, req, false);
}

// A regular expression can match text of any length; a stream holds back
// this much text for it.
const REGEX_HOLD = 256;

// A stream holds back enough text for the longest keyword to be found when
// it is split across two chunks.
function replyHold(config, rules) {
  let hold = hasKeywords(config) ? config.keywords.longest - 1 : 0;
  for (const rule of rules) hold = Math.max(hold, rule.regex ? REGEX_HOLD : rule.keyword.length - 1);
  return hold;
}

const MAX_REPLY_MASKS = 1024;

// With replies checked, a reply that matches a rule or the keyword list is
// stopped, or masked when the action is mask or replace. The host masks a
// reply span with its fixed text, so replace uses the same mask there.
export function reply(ctx, res) {
  const config = ctx.config || {};
  if (config.replies !== true || !shouldCheck(config, ctx)) return { action: "pass" };
  const rules = compileRules(config);
  if (rules.length === 0 && !hasKeywords(config)) return { action: "pass" };
  const hold = res.stream ? replyHold(config, rules) : 0;
  if ((config.action || "reject") === "reject") {
    for (const output of res.outputs) {
      if (output.text === "") continue;
      const hits = matchHits(config, rules, [output.text]);
      if (hits.length === 0) continue;
      const result = { action: "stop", code: "request_filtered", findings: findingsOf(hits) };
      if (config.message) result.message = config.message;
      return result;
    }
    return { action: "continue", hold: hold };
  }
  const findings = [];
  const masks = [];
  for (const output of res.outputs) {
    if (output.text === "") continue;
    const spans = mergeSpans(matchSpans(config, rules, output.text, findings));
    if (spans.length === 0) continue;
    if (spans.length > MAX_REPLY_MASKS) {
      masks.push({ index: output.index, start: spans[0].start, end: spans[spans.length - 1].end });
      continue;
    }
    for (const span of spans) masks.push({ index: output.index, start: span.start, end: span.end });
  }
  if (masks.length === 0) return { action: "continue", hold: hold };
  return { action: "continue", mask: masks, hold: hold, findings: findings };
}
