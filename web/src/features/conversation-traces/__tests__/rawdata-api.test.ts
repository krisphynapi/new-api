import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { api } from '@/lib/api'
import * as authSession from '@/lib/auth-session'

import {
  getRawArchiveBrowser,
  getRawS3Browser,
  getRawStorageStatus,
  reconcileRawS3,
  rawArchiveBrowseQueryKey,
  rawS3BrowseQueryKey,
  rawStorageQueryKey,
  type RawArchiveBrowse,
  type RawS3Browse,
  type RawStorageStatus,
} from '../api'

const storageStatus: RawStorageStatus = {
  path: '/data/new-api-data/raw',
  disk_total_bytes: 1_000_000,
  disk_used_bytes: 400_000,
  disk_free_bytes: 600_000,
  trajectory_total_bytes: 1234,
  raw_records_bytes: 1000,
  jsonl_files_bytes: 200,
  archive_staging_bytes: 34,
  raw_record_count: 10,
  jsonl_file_count: 2,
  updated_at: '2026-12-30T00:00:00Z',
}

const s3Browse: RawS3Browse = {
  configured: true,
  reachable: true,
  bucket: 'bucket',
  root_prefix: 'raw/',
  prefix: 'raw/2026-12-30/',
  folders: [
    {
      prefix: 'raw/2026-12-30/gpt/',
      name: 'gpt',
      objects: 1,
      bytes: 2048,
    },
  ],
  files: [{ key: 'raw/2026-12-30/gpt/a.jsonl', name: 'a.jsonl', size: 2048 }],
  total_objects: 2,
  total_bytes: 4096,
  history_objects: 2,
  history_bytes: 4096,
  latest_modified: '2026-12-30T01:00:00Z',
  scanned_at: '2026-12-30T01:00:01Z',
}

const archiveBrowse: RawArchiveBrowse = {
  configured: true,
  reachable: true,
  remote_path: '/data/archive/raw',
  files: [{ name: 'a.jsonl', path: '/data/archive/raw/a.jsonl', size: 2048 }],
  total_files: 1,
  total_bytes: 2048,
  disk_total_bytes: 1_000_000,
  disk_used_bytes: 300_000,
  disk_free_bytes: 700_000,
  transferred_files: 1,
  transferred_bytes: 2048,
  latest_modified: '2026-12-30T01:00:00Z',
  scanned_at: '2026-12-30T01:00:01Z',
}

beforeEach(() => {
  vi.spyOn(authSession, 'getFreshAuthHeaders').mockResolvedValue({})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('rawdata pipeline query keys', () => {
  it('exposes stable query keys', () => {
    expect(rawStorageQueryKey).toEqual(['raw-storage-status'])
    expect(rawS3BrowseQueryKey).toEqual(['raw-s3-browse'])
    expect(rawArchiveBrowseQueryKey).toEqual(['raw-archive-browse'])
  })
})

describe('rawdata pipeline API client', () => {
  it('fetches local storage status', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: storageStatus },
    })

    const result = await getRawStorageStatus()

    expect(get).toHaveBeenCalledWith('/api/conversation-traces/raw/storage', {
      skipAuthRefresh: true,
    })
    expect(result).toEqual(storageStatus)
  })

  it('fetches S3 browser with prefix and refresh params', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: s3Browse },
    })

    const result = await getRawS3Browser('raw/2026-12-30/', true)

    expect(get).toHaveBeenCalledWith('/api/conversation-traces/raw/s3/browse', {
      skipAuthRefresh: true,
      params: { prefix: 'raw/2026-12-30/', refresh: true },
    })
    expect(result).toEqual(s3Browse)
  })

  it('omits S3 prefix and refresh params when absent', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: s3Browse },
    })

    await getRawS3Browser()

    expect(get).toHaveBeenCalledWith('/api/conversation-traces/raw/s3/browse', {
      skipAuthRefresh: true,
      params: { prefix: undefined, refresh: undefined },
    })
  })

  it('reconciles historical S3 objects into the local index', async () => {
    const post = vi.spyOn(api, 'post').mockResolvedValue({
      data: {
        success: true,
        data: { scanned: 5, imported: 2, updated: 1, skipped: 1, failed: 1 },
      },
    })

    const result = await reconcileRawS3()

    expect(post).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/s3/reconcile',
      {},
      { skipAuthRefresh: true }
    )
    expect(result).toEqual({
      scanned: 5,
      imported: 2,
      updated: 1,
      skipped: 1,
      failed: 1,
    })
  })

  it('fetches archive browser with refresh param', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: archiveBrowse },
    })

    const result = await getRawArchiveBrowser(true)

    expect(get).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/archive/browse',
      {
        skipAuthRefresh: true,
        params: { refresh: true },
      }
    )
    expect(result).toEqual(archiveBrowse)
  })

  it('omits archive refresh param when absent', async () => {
    const get = vi.spyOn(api, 'get').mockResolvedValue({
      data: { success: true, data: archiveBrowse },
    })

    await getRawArchiveBrowser()

    expect(get).toHaveBeenCalledWith(
      '/api/conversation-traces/raw/archive/browse',
      {
        skipAuthRefresh: true,
        params: { refresh: undefined },
      }
    )
  })
})
