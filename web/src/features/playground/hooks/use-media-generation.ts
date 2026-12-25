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
import { useCallback } from 'react'

import { usePlaygroundStore } from '@/stores/playground-store'

import type { PlaygroundConfig } from '../types'

type UseMediaGenerationOptions = {
  config: PlaygroundConfig
}

/** 媒体直出生成（spec 208）：在 store 中运行，离开游乐场页面也不会中断。 */
export function useMediaGeneration({ config }: UseMediaGenerationOptions) {
  const isGenerating = usePlaygroundStore((state) => state.mediaBusy)
  const sendMedia = useCallback(
    async (prompt: string) => {
      usePlaygroundStore.getState().sendMedia(prompt, config)
    },
    [config]
  )
  const stopMedia = useCallback(() => {
    usePlaygroundStore.getState().stopMedia()
  }, [])
  return { sendMedia, stopMedia, isMediaGenerating: isGenerating }
}
