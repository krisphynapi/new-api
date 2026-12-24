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
import { describe, expect, test } from 'vitest'

import type { UserTokenOption } from '../api'
import { tokenGroups, tokensForGroup, tokenServesGroup } from '../token-groups'

function token(
  group: string,
  id = 1,
  autoGroups: string[] = []
): UserTokenOption {
  return { id, name: `t${id}`, group, autoGroups, status: 1 }
}

describe('tokenGroups', () => {
  test('splits comma-separated groups and trims spaces', () => {
    expect(tokenGroups(token('image generations, audio '))).toEqual([
      'image generations',
      'audio',
    ])
  })

  test('returns an empty list for a blank group', () => {
    expect(tokenGroups(token(' , '))).toEqual([])
  })
})

describe('tokenServesGroup', () => {
  test('matches a token that covers the group among several', () => {
    // 一个密钥绑定多个分组时，等值比较会漏判；这里必须命中。
    const multi = token('free,image generations,audio')
    expect(tokenServesGroup(multi, 'image generations')).toBe(true)
    expect(tokenServesGroup(multi, 'audio')).toBe(true)
    expect(tokenServesGroup(multi, 'video generations')).toBe(false)
  })

  test('never matches an empty group', () => {
    expect(tokenServesGroup(token('free'), '')).toBe(false)
  })
})

describe('tokenServesGroup with auto tokens', () => {
  test('matches an auto token through its configured auto groups', () => {
    const auto = token('auto', 1, ['image generations'])
    expect(tokenServesGroup(auto, 'image generations')).toBe(true)
    expect(tokenServesGroup(auto, 'video generations')).toBe(false)
    expect(tokenServesGroup(auto, 'auto')).toBe(true)
  })
})

describe('tokensForGroup', () => {
  // 之前所有密钥都会出现在媒体页，选中之后提交才报分组不支持。
  test('only lists keys that can submit in the selected group', () => {
    const tokens = [
      token('image generations', 1),
      token('audio', 2),
      token('free,image generations', 3),
      token('video generations', 4),
      token('auto', 5, ['image generations']),
    ]
    expect(
      tokensForGroup(tokens, 'image generations').map((t) => t.id)
    ).toEqual([1, 3, 5])
    expect(
      tokensForGroup(tokens, 'video generations').map((t) => t.id)
    ).toEqual([4])
  })

  test('keeps an auto key without a configured list for server validation', () => {
    expect(tokensForGroup([token('auto', 7)], 'image generations')).toHaveLength(
      1
    )
  })

  test('keeps the key selector populated when no group is selected', () => {
    expect(tokensForGroup([token('free')], '')).toEqual([token('free')])
  })
})
