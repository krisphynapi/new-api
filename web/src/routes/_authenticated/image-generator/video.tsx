import { createFileRoute } from '@tanstack/react-router'

import { ImageGenerator } from '@/features/image-generator'

export const Route = createFileRoute('/_authenticated/image-generator/video')({
  component: () => <ImageGenerator initialTab='video' />,
})
