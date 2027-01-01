/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

For commercial licensing, please contact support@quantumnous.com
*/
import type { SubscriptionPlan } from '@/features/subscriptions/types'

export interface ConcurrencyPassUsageModel {
  model_name: string
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  requests: number
}

export interface ConcurrencyPassUsage {
  since: number
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  requests: number
  models: ConcurrencyPassUsageModel[]
}

export interface ConcurrencyPassRecord {
  id: number
  plan_id: number
  plan_title: string
  plan_subtitle: string
  group: string
  slots: number
  start_time: number
  end_time: number
  status: string
  source: string
  active: boolean
}

export interface ConcurrencyPassPool {
  group: string
  configured: boolean
  pool_size: number
  active_slots: number
  pending_slots: number
  committed_slots: number
  remaining_slots: number
  in_use_slots: number
  idle_active_slots: number
}

export interface ConcurrencyPassGroup {
  group: string
  desc: string
  slots: number
  in_use: number
  available: number
  pool_size: number
  pool_remaining: number
  active_since: number
  expires_at: number
  usage: ConcurrencyPassUsage
}

export interface ConcurrencyPassOverview {
  enabled: boolean
  plans: SubscriptionPlan[]
  active_slots: number
  in_use_slots: number
  available_slots: number
  active_passes: ConcurrencyPassRecord[]
  passes: ConcurrencyPassRecord[]
  groups: ConcurrencyPassGroup[]
  pools: ConcurrencyPassPool[]
  usage: ConcurrencyPassUsage
}

export interface AdminConcurrencyPassPool extends ConcurrencyPassPool {
  desc: string
}
