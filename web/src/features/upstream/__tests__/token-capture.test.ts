/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import { expect, test } from 'vitest'

import {
  buildUpstreamCaptureBookmarklet,
  decodeTokenCapture,
  encodeTokenCapture,
} from '../token-capture'

test('token capture round-trips through the URL fragment codec', () => {
  const encoded = encodeTokenCapture({
    baseUrl: 'https://sub.example.com/',
    accessToken: 'access-123',
    refreshToken: 'refresh-456',
    sessionExpiresAt: 1893456000,
    username: 'admin@example.com',
    upstreamType: 'sub2api',
  })
  expect(encoded).not.toMatch(/[+/=]/)
  expect(decodeTokenCapture(encoded)).toEqual({
    baseUrl: 'https://sub.example.com',
    accessToken: 'access-123',
    refreshToken: 'refresh-456',
    sessionExpiresAt: 1893456000,
    username: 'admin@example.com',
    upstreamType: 'sub2api',
  })
})

test('token capture decoder rejects malformed payloads', () => {
  expect(decodeTokenCapture('not-base64!')).toBeNull()
  expect(
    decodeTokenCapture(
      encodeTokenCapture({
        baseUrl: 'ftp://example.com',
        accessToken: 'tok',
        refreshToken: '',
        sessionExpiresAt: 0,
        username: '',
      })
    )
  ).toBeNull()
})

test('capture bookmarklet reads the Sub2API session and returns to the panel', () => {
  const bookmarklet = buildUpstreamCaptureBookmarklet(
    'https://api.krisphyn.cc/'
  )
  expect(bookmarklet).toMatch(/^javascript:/)
  expect(bookmarklet).toContain("localStorage.getItem('auth_token')")
  expect(bookmarklet).toContain("localStorage.getItem('refresh_token')")
  expect(bookmarklet).toContain('https://api.krisphyn.cc')
  expect(bookmarklet).toContain('/upstream-accounts#uc=')
  expect(
    () => new Function(bookmarklet.replace(/^javascript:/, ''))
  ).not.toThrow()
})
