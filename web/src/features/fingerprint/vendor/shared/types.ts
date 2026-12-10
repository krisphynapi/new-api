/**
 * 检测相关的公共类型。
 * 摘自 Dubias（https://github.com/Ikaleio/dubias，MIT License）的 shared/types.ts，
 * 去掉 CLI 采样参数与协议配置相关类型，只保留评分与结果展示需要的部分。
 */

export interface Challenge {
  id: string
  expected_count: number
  prompt: string
}

export interface BankModel {
  id: string
  display_name: string
  family: string
  family_name: string
  response_count: number
  valid_number_count?: number
  counts?: number[]
  frequency_references?: number[][]
  sources?: Record<string, number>
  conditions?: Record<string, number>
  nearest_models?: { model: string; distance: number }[]
  added_at?: string
  updated_at?: string
  palette?: string[]
}

export interface Bank {
  schema: string
  built_at: string
  models: BankModel[]
  sources?: Record<string, number>
  reference_sha256?: string
  robust?: unknown
  calibration?: Record<string, unknown>
  [key: string]: unknown
}

export interface AnalysisEvidence {
  insufficient: boolean
  label: string
  reason: string
  threshold: number | null
  method: string
}

export interface AnalysisResult {
  model: string
  display_name: string
  family: string
  family_name: string
  probability: number | null
  score: number
}

export interface AnalysisDiagnostic {
  index: number
  parsed_numbers: number
  minimum_numbers: number
  accepted: boolean
  raw_out_of_range_count?: number
}

export interface Analysis {
  prediction: string
  prediction_name: string
  probability: number | null
  probability_status?: string
  probability_scope?: string | null
  evidence: AnalysisEvidence
  used_outputs: number
  results: AnalysisResult[]
  diagnostics: AnalysisDiagnostic[]
  family_prediction?: string
  family_prediction_name: string
  ranking_score?: number
  decision?: string
  calibration?: { method: string; run: string; tau: number; sha256: string | null } | null
  sequence?: { autocorrelation: number; small_step_share: number; model_like: boolean } | null
  method?: string
  model_version?: { base_sha256: string }
  [key: string]: unknown
}

export interface Output {
  text: string
  expected_count: number
}
