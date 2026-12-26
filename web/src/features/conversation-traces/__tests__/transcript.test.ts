import { expect, it } from 'vitest'

import { Transcript } from '../components/transcript'

it('matches repeated Responses instructions and only shows the final version of streamed tools and text', () => {
  const transcript = new Transcript()
  const call = {
    type: 'function_call',
    call_id: 'id-1',
    name: 'lookup',
    arguments: '{"n":1}',
  }
  const first = JSON.stringify({
    request: {
      instructions: 'Keep it short',
      input: [
        { role: 'developer', content: 'In Chinese' },
        { role: 'user', content: [{ type: 'input_text', text: '查一下' }] },
      ],
    },
    stream: [
      { data: { type: 'response.output_item.done', item: call } },
      { data: { type: 'response.completed', response: { output: [call] } } },
    ],
  })
  transcript.append(0, '{"events":[')
  transcript.append(1, first.slice(0, 12))
  transcript.append(1, first.slice(12))
  transcript.append(2, ',\n')
  expect(transcript.entries.map((row) => row.role)).toEqual([
    'system',
    'developer',
    'user',
    'call',
  ])
  transcript.append(
    2,
    JSON.stringify({
      request: {
        instructions: 'Keep it short',
        input: [
          {
            type: 'function_call_output',
            call_id: 'id-1',
            output: { city: '苏州' },
          },
        ],
      },
      stream: [
        { data: { type: 'response.output_text.delta', delta: '苏' } },
        { data: { type: 'response.output_text.delta', delta: '州' } },
        {
          data: {
            type: 'response.output_item.done',
            item: {
              type: 'message',
              role: 'assistant',
              content: [{ type: 'output_text', text: '苏州' }],
            },
          },
        },
      ],
    })
  )
  transcript.append(
    3,
    `, ${JSON.stringify({
      request: { instructions: 'New rules' },
      response: {
        output: [{ type: 'compaction', encrypted_content: 'opaque' }],
      },
    })}`
  )
  transcript.append(0, ']}')
  expect(transcript.entries.map((row) => row.role)).toEqual([
    'system',
    'developer',
    'user',
    'call',
    'result',
    'assistant',
    'system',
    'compaction',
  ])
  expect(transcript.entries[3]).toMatchObject({
    name: 'lookup',
    text: '{\n  "n": 1\n}',
    id: 'id-1',
  })
  expect(transcript.entries[4].text).toContain('苏州')
  expect(transcript.entries[5].text).toBe('苏州')
  expect(transcript.entries[7].text).not.toContain('opaque')
})

it('reconstructs Chat deltas and tool arguments without duplicating legacy messages', () => {
  const messages = [
    { role: 'system', content: 'Be concise' },
    { role: 'user', content: 'Question' },
  ]
  const transcript = new Transcript()
  const stream = [
    { reasoning_content: 'Reason' },
    { content: 'Hello ' },
    { content: 'world' },
    {
      tool_calls: [
        { index: 0, id: 'a', function: { name: 'run', arguments: '{"a":' } },
        { index: 1, id: 'b', function: { name: 'check', arguments: '{}' } },
      ],
    },
    { tool_calls: [{ index: 0, function: { arguments: '2}' } }] },
  ].map((delta) => ({ data: { choices: [{ index: 0, delta }] } }))
  transcript.append(
    1,
    JSON.stringify({ messages, request: { messages }, stream })
  )
  transcript.append(
    2,
    `, ${JSON.stringify({
      messages: [{ role: 'tool', tool_call_id: 'a', content: 'done' }],
      response: {
        choices: [{ message: { role: 'assistant', content: 'all done' } }],
      },
    })}`
  )
  transcript.finish()
  expect(transcript.entries.map((row) => row.text)).toEqual([
    'Be concise',
    'Question',
    'Reason',
    'Hello world',
    '{"a":2}',
    '{}',
    'done',
    'all done',
  ])
  expect(transcript.entries.map((row) => row.role)).toEqual([
    'system',
    'user',
    'reasoning',
    'assistant',
    'call',
    'call',
    'result',
    'assistant',
  ])
})

it('retains readable entries after a malformed event and flags the preview', () => {
  const transcript = new Transcript()
  transcript.append(1, '{broken')
  transcript.append(
    2,
    ', {"request":{"input":"next"},"stream":[{"event":"response.output_text.delta","data":{"delta":"ok"}}]}'
  )
  transcript.finish()
  expect(transcript.invalid).toBe(true)
  expect(transcript.entries.map((row) => row.text)).toEqual(['next', 'ok'])
})
