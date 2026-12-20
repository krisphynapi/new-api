/*
Copyright (C) 2023-2026 QuantumNous
GNU Affero General Public License v3.0+
*/
import type { UpstreamAccountType } from './api'

export type UpstreamTokenCapture = {
  baseUrl: string
  accessToken: string
  refreshToken: string
  sessionExpiresAt: number
  username: string
  upstreamType?: UpstreamAccountType
}

type EncodedCapture = {
  v: number
  b: string
  t: string
  r?: string
  e?: number
  u?: string
  k?: string
}

function base64UrlEncode(input: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < input.length; i += 1) {
    binary += String.fromCharCode(input[i])
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlDecode(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4))
  const result = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    result[i] = binary.charCodeAt(i)
  }
  return result
}

export function encodeTokenCapture(capture: UpstreamTokenCapture): string {
  const payload: EncodedCapture = {
    v: 1,
    b: capture.baseUrl,
    t: capture.accessToken,
    r: capture.refreshToken || undefined,
    e: capture.sessionExpiresAt || undefined,
    u: capture.username || undefined,
    k: capture.upstreamType || undefined,
  }
  return base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)))
}

export function decodeTokenCapture(
  encoded: string
): UpstreamTokenCapture | null {
  try {
    const raw = new TextDecoder().decode(base64UrlDecode(encoded))
    const parsed = JSON.parse(raw) as Partial<EncodedCapture>
    if (parsed.v !== 1) return null
    const baseUrl = String(parsed.b || '')
      .trim()
      .replace(/\/+$/, '')
    const accessToken = String(parsed.t || '').trim()
    if (!/^https?:\/\//i.test(baseUrl) || !accessToken) return null
    const type = parsed.k
    const upstreamType =
      type === 'newapi' ||
      type === 'oneapi' ||
      type === 'sub2api' ||
      type === 'aggregator'
        ? type
        : undefined
    return {
      baseUrl,
      accessToken,
      refreshToken: String(parsed.r || '').trim(),
      sessionExpiresAt: Number.isFinite(Number(parsed.e))
        ? Math.max(0, Math.floor(Number(parsed.e)))
        : 0,
      username: String(parsed.u || '').trim(),
      upstreamType,
    }
  } catch {
    return null
  }
}

// Bookmarklet run on the upstream page: reads the Sub2API session from
// localStorage and navigates back to our accounts page with the capture in the
// URL fragment (never sent to the server or web logs).
export function buildUpstreamCaptureBookmarklet(panelOrigin: string): string {
  const origin = panelOrigin.replace(/\/+$/, '')
  const script = `(function(){try{var a=(localStorage.getItem('auth_token')||'').trim();if(!a){alert('未找到登录令牌 / No login token found. Sign in to the Sub2API site first.');return}var u='';try{var j=JSON.parse(localStorage.getItem('auth_user')||'{}');u=j.email||j.username||j.name||''}catch(e){}var d={v:1,b:location.origin,t:a,r:(localStorage.getItem('refresh_token')||'').trim(),e:Math.floor(Number(localStorage.getItem('token_expires_at')||0)/1000)||0,u:u,k:'sub2api'};var x=new TextEncoder().encode(JSON.stringify(d)),s='';for(var i=0;i<x.length;i++)s+=String.fromCharCode(x[i]);var q=btoa(s).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');location.href=${JSON.stringify(origin)}+'/upstream-accounts#uc='+q}catch(e){alert('抓取失败 / Capture failed: '+e.message)}})()`
  return `javascript:${script}`
}
