// ----------------------------------------------------------------------------
// 图像生成（离线任务）类型
// ----------------------------------------------------------------------------

export type ImageTaskStatus = 'queued' | 'running' | 'success' | 'failed'

export type ImageTask = {
  id: number
  user_id: number
  token_id: number
  group: string
  media_type?: 'image' | 'audio' | 'video'
  task_type: string
  model: string
  prompt: string
  size: string
  quality: string
  n: number
  text?: string
  voice?: string
  format?: string
  audio_url?: string
  status: ImageTaskStatus
  progress: string
  image_url: string
  image_sizes?: number[] // 每张自托管图片的本地文件大小（字节），success 任务才有
  audio_size?: number // 自托管音频文件大小（字节），success 音频任务才有
  video_url?: string // 自托管视频地址，视频任务才有
  video_size?: number // 自托管视频文件大小（字节）
  seconds?: number // 视频时长（秒）
  resolution?: string // 视频分辨率
  fail_reason: string
  channel_id: number
  submit_time: number
  start_time: number
  finish_time: number
}

export type ImageTaskListResponse = {
  success: boolean
  total: number
  data: ImageTask[]
  // 云空间实时占用（与 /api/image-tasks/quota 同口径），供前端对账
  used_bytes?: number
  quota_bytes?: number
}

export type CreateImageTaskResponse = {
  success: boolean
  id: number
  status: string
}
