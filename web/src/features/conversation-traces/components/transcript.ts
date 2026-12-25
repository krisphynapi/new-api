type RecordValue = Record<string, unknown>
type Entry = {
  role:
    | 'system'
    | 'developer'
    | 'user'
    | 'assistant'
    | 'call'
    | 'result'
    | 'reasoning'
    | 'compaction'
    | 'other'
  text: string
  name?: string
  id?: string
}

export type TranscriptEntry = Entry & { key: string }

function object(value: unknown): RecordValue {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as RecordValue)
    : {}
}
function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}
function str(value: unknown): string {
  return typeof value === 'string' ? value : ''
}
function text(value: unknown): string {
  if (value == null) return ''
  if (Array.isArray(value)) {
    return value
      .map((part) => {
        const item = object(part)
        return str(item.text) || str(item.refusal) || text(part)
      })
      .join('\n')
  }
  return typeof value === 'string' ? value : JSON.stringify(value, null, 2)
}

function toolCall(item: RecordValue): Entry {
  const fn = object(item.function ?? item.custom ?? item)
  return {
    role: 'call',
    id: str(item.call_id ?? item.id),
    name: str(fn.name ?? item.type),
    text: text(fn.arguments ?? fn.input ?? item.action ?? item.code ?? item),
  }
}

function message(value: unknown, fallback: 'user' | 'assistant'): Entry[] {
  if (typeof value === 'string') return [{ role: fallback, text: value }]
  const item = object(value)
  const type = str(item.type)
  const role = str(item.role) || fallback
  if (role === 'tool' || role === 'function' || type.endsWith('_call_output')) {
    return [
      {
        role: 'result',
        id: str(item.call_id ?? item.tool_call_id),
        name: str(item.name),
        text: text(item.output ?? item.content),
      },
    ]
  }
  if (type.endsWith('_call')) {
    const entries = [toolCall(item)]
    if (item.output != null || item.results != null) {
      entries.push({
        role: 'result',
        id: entries[0].id,
        text: text(item.output ?? item.results),
      })
    }
    return entries
  }
  if (type === 'compaction') {
    return [{ role: 'compaction', text: text(item.summary ?? item.content) }]
  }
  if (type === 'reasoning') {
    return [{ role: 'reasoning', text: text(item.summary ?? item.content) }]
  }
  const entries: Entry[] = []
  const reasoning = text(item.reasoning_content ?? item.reasoning)
  if (reasoning) entries.push({ role: 'reasoning', text: reasoning })
  const body = text(item.content ?? item.text ?? item.refusal)
  if (body) {
    const label =
      role === 'user' ||
      role === 'assistant' ||
      role === 'system' ||
      role === 'developer'
        ? role
        : 'other'
    entries.push({ role: label, text: body, name: str(item.name) })
  }
  for (const call of list(item.tool_calls)) entries.push(toolCall(object(call)))
  if (item.function_call) entries.push(toolCall(object(item.function_call)))
  if (!entries.length && Object.keys(item).length) {
    entries.push({ role: 'other', name: type, text: text(item) })
  }
  return entries
}

// Responses may replay the same output in deltas, item.done and completed.
// Select one representation per output index, keeping concurrent calls apart.
function responseStream(frames: RecordValue[]): Entry[] {
  const items = new Map<number, RecordValue>()
  const finished = new Map<number, unknown>()
  const ids = new Map<string, number>()
  for (const frame of frames) {
    const type = str(frame.type)
    const item = object(frame.item)
    const id = str(frame.item_id ?? item.id)
    const index =
      typeof frame.output_index === 'number'
        ? frame.output_index
        : (ids.get(id) ?? 0)
    if (id) ids.set(id, index)
    if (type === 'response.output_item.done') finished.set(index, item)
    if (type === 'response.output_item.added') items.set(index, { ...item })
    const part = items.get(index) ?? {}
    if (
      type === 'response.output_text.delta' ||
      type === 'response.refusal.delta'
    ) {
      part.content = str(part.content) + str(frame.delta)
    } else if (type === 'response.output_text.done') {
      part.content = frame.text
    } else if (
      type.startsWith('response.function_call_arguments.') ||
      type.startsWith('response.custom_tool_call_input.')
    ) {
      part.type ??= 'function_call'
      part.name ??= frame.name
      part.arguments =
        frame.arguments ?? frame.input ?? str(part.arguments) + str(frame.delta)
    } else if (type.startsWith('response.reasoning_summary_text.')) {
      part.type = 'reasoning'
      part.summary = frame.text ?? str(part.summary) + str(frame.delta)
    } else continue
    items.set(index, part)
  }
  const indices = new Set([...items.keys(), ...finished.keys()])
  return [...indices]
    .sort((a, b) => a - b)
    .flatMap((i) => message(finished.get(i) ?? items.get(i), 'assistant'))
}

function chatStream(frames: RecordValue[]): Entry[] {
  const choices = new Map<
    number,
    { content: string; reasoning: string; tools: Map<number, Entry> }
  >()
  for (const frame of frames) {
    for (const [i, value] of list(frame.choices).entries()) {
      const choice = object(value)
      const index = typeof choice.index === 'number' ? choice.index : i
      const delta = object(choice.delta ?? choice.message)
      const output = choices.get(index) ?? {
        content: '',
        reasoning: '',
        tools: new Map<number, Entry>(),
      }
      output.content += text(delta.content ?? delta.refusal)
      output.reasoning += str(delta.reasoning_content ?? delta.reasoning)
      const calls = delta.function_call
        ? [{ function: delta.function_call }]
        : list(delta.tool_calls)
      for (const [j, raw] of calls.entries()) {
        const call = object(raw)
        const key = typeof call.index === 'number' ? call.index : j
        const fn = object(call.function ?? call.custom)
        const previous = output.tools.get(key)
        output.tools.set(key, {
          role: 'call',
          id: str(call.id) || previous?.id,
          name: (previous?.name ?? '') + str(fn.name),
          text: (previous?.text ?? '') + text(fn.arguments ?? fn.input),
        })
      }
      choices.set(index, output)
    }
  }
  const entries: Entry[] = []
  for (const output of choices.values()) {
    if (output.reasoning) {
      entries.push({ role: 'reasoning', text: output.reasoning })
    }
    if (output.content) {
      entries.push({ role: 'assistant', text: output.content })
    }
    entries.push(...output.tools.values())
  }
  return entries
}

// The existing sanitized stream uses one positive index per request. Index zero
// contains the outer JSON wrapper. Decode one event, never the whole document.
export class Transcript {
  readonly entries: TranscriptEntry[] = []
  private add(...rows: Entry[]): void {
    for (const row of rows) {
      this.entries.push({ ...row, key: `${this.index}:${this.entries.length}` })
    }
  }
  private index = 0
  private pieces: string[] = []
  private instructions = ''
  invalid = false

  append(index: number, value: string): void {
    if (this.index !== index) this.finish()
    this.index = index
    if (index > 0) this.pieces.push(value)
  }

  finish(): void {
    if (!this.pieces.length) return
    const serialized = this.pieces.join('').trimStart().replace(/^,\s*/, '')
    this.pieces = []
    if (!serialized) return
    let event: RecordValue
    try {
      event = object(JSON.parse(serialized))
    } catch {
      this.invalid = true
      return
    }
    const request = object(event.request)
    const instructions = str(request.instructions)
    if (instructions && instructions !== this.instructions) {
      this.add({ role: 'system', text: instructions })
    }
    this.instructions = instructions
    const messages = list(event.messages)
    const inputs = messages.length ? messages : list(request.messages)
    for (const input of inputs) this.add(...message(input, 'user'))
    if (typeof request.input === 'string') {
      this.add({ role: 'user', text: request.input })
    }
    for (const input of list(request.input)) this.add(...message(input, 'user'))
    const frames = list(event.stream).map((raw) => {
      const frame = object(raw)
      const data = object(frame.data)
      return data.type ? data : { ...data, type: frame.event }
    })
    let response = object(event.response)
    if (!list(response.output).length) {
      for (let i = frames.length - 1; i >= 0; i--) {
        const snapshot = object(frames[i].response)
        if (list(snapshot.output).length || str(snapshot.output_text)) {
          response = snapshot
          break
        }
      }
    }
    if (list(response.output).length) {
      for (const item of list(response.output)) {
        this.add(...message(item, 'assistant'))
      }
    } else if (list(response.choices).length) {
      for (const choice of list(response.choices)) {
        this.add(...message(object(choice).message, 'assistant'))
      }
    } else if (str(response.output_text)) {
      this.add({ role: 'assistant', text: str(response.output_text) })
    } else if (frames.some((frame) => Array.isArray(frame.choices))) {
      this.add(...chatStream(frames))
    } else {
      this.add(...responseStream(frames))
    }
  }
}
