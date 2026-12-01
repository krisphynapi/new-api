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
import { Loader2 } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { CARD_ITEM_VARIANTS, CARD_STAGGER_VARIANTS } from '@/lib/motion'

import {
  getAdminSurvey,
  getSurveyResponses,
  type Survey,
  type SurveyResponseRecord,
} from '../api'
import { formatSurveyAnswers, parseSurveyAnswers } from '../lib/answers'

interface SurveyResponsesDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  surveyId: number | null
}

/** 管理员查看问卷回答（spec 251）。 */
export function SurveyResponsesDialog(props: SurveyResponsesDialogProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const [survey, setSurvey] = useState<Survey | null>(null)
  const [responses, setResponses] = useState<SurveyResponseRecord[]>([])

  useEffect(() => {
    if (!props.open || !props.surveyId) return
    let cancelled = false
    setLoading(true)
    void (async () => {
      try {
        const [detail, list] = await Promise.all([
          getAdminSurvey(props.surveyId as number),
          getSurveyResponses(props.surveyId as number),
        ])
        if (cancelled) return
        setSurvey(detail)
        setResponses(list)
      } catch {
        if (!cancelled) toast.error(t('Failed to load survey'))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [props.open, props.surveyId, t])

  const rows = useMemo(
    () =>
      responses.map((response) => ({
        response,
        answers: formatSurveyAnswers(
          survey?.questions ?? [],
          parseSurveyAnswers(response.answers)
        ),
      })),
    [responses, survey]
  )

  const renderResponses = () => {
    if (loading) {
      return (
        <div className='flex items-center justify-center py-8'>
          <Loader2 className='size-5 animate-spin' />
        </div>
      )
    }
    if (rows.length === 0) {
      return (
        <p className='text-muted-foreground py-6 text-center text-sm'>
          {t('No responses yet')}
        </p>
      )
    }
    return (
      <motion.div
        className='max-h-[60vh] space-y-3 overflow-y-auto pr-1'
        variants={CARD_STAGGER_VARIANTS}
        initial='initial'
        animate='animate'
      >
        {rows.map((row) => (
          <motion.div
            key={row.response.id}
            variants={CARD_ITEM_VARIANTS}
            className='border-border/60 bg-muted/20 space-y-2 rounded-lg border p-3'
          >
            <div className='flex items-center gap-2'>
              <span className='text-sm font-medium'>
                {row.response.display_name ||
                  row.response.username ||
                  `#${row.response.user_id}`}
              </span>
              {row.response.username &&
              row.response.display_name &&
              row.response.display_name !== row.response.username ? (
                <span className='text-muted-foreground text-xs'>
                  @{row.response.username}
                </span>
              ) : null}
            </div>
            <div className='space-y-1'>
              {row.answers.map((answer) => (
                <div key={answer.title} className='space-y-0.5 text-xs'>
                  <div className='text-muted-foreground text-[11px] font-medium'>
                    {answer.title}
                  </div>
                  <div className='break-words whitespace-pre-wrap'>{answer.value}</div>
                </div>
              ))}
            </div>
          </motion.div>
        ))}
      </motion.div>
    )
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle>{survey?.title || t('Responses')}</DialogTitle>
          <DialogDescription>
            {t('Total responses')}: {responses.length}
          </DialogDescription>
        </DialogHeader>

        {renderResponses()}
      </DialogContent>
    </Dialog>
  )
}
