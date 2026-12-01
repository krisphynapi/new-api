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

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { STAGGER_ITEM_VARIANTS, STAGGER_VARIANTS } from '@/lib/motion'
import { cn } from '@/lib/utils'

import {
  getSurveyDetail,
  parseSurveyOptions,
  submitSurvey,
  type Survey,
  type SurveyQuestion,
} from '../api'
import { findMissingRequiredAnswers, parseSurveyAnswers } from '../lib/answers'

type AnswerMap = Record<string, string | string[]>

/** 渲染一道题的输入控件，避免在 JSX 里写嵌套三元。 */
function renderQuestionInput(
  question: SurveyQuestion,
  answers: AnswerMap,
  setAnswer: (questionId: number, value: string | string[]) => void,
  t: (key: string) => string
) {
  const answerKey = String(question.id)
  if (question.type === 'text') {
    const value = answers[answerKey]
    return (
      <Textarea
        value={typeof value === 'string' ? value : ''}
        onChange={(event) => setAnswer(question.id, event.target.value)}
        className='min-h-20 text-xs'
        placeholder={t('Your answer')}
      />
    )
  }
  const options = parseSurveyOptions(question)

  if (question.type === 'rating') {
    const value = typeof answers[answerKey] === 'string' ? answers[answerKey] as string : ''
    return (
      <div className='flex flex-wrap gap-1.5'>
        {[1, 2, 3, 4, 5].map((score) => (
          <button
            key={score}
            type='button'
            onClick={() => setAnswer(question.id, String(score))}
            className={cn(
              'border-input hover:border-primary size-8 rounded-md border text-sm transition-colors',
              value === String(score)
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-background'
            )}
            aria-label={`${score} ${t('stars')}`}
          >
            {score}
          </button>
        ))}
      </div>
    )
  }

  if (question.type === 'nps') {
    const value = typeof answers[answerKey] === 'string' ? answers[answerKey] as string : ''
    return (
      <div className='grid grid-cols-6 gap-1.5 sm:grid-cols-11'>
        {Array.from({ length: 11 }, (_, i) => i).map((score) => (
          <button
            key={score}
            type='button'
            onClick={() => setAnswer(question.id, String(score))}
            className={cn(
              'border-input hover:border-primary h-8 rounded-md border text-xs transition-colors',
              value === String(score)
                ? 'bg-primary text-primary-foreground border-primary'
                : 'bg-background'
            )}
          >
            {score}
          </button>
        ))}
      </div>
    )
  }

  if (question.type === 'date') {
    const value = typeof answers[answerKey] === 'string' ? answers[answerKey] as string : ''
    return (
      <input
        type='date'
        value={value}
        onChange={(event) => setAnswer(question.id, event.target.value)}
        className='border-input bg-background h-9 w-full max-w-xs rounded-md border px-2.5 text-xs'
      />
    )
  }

  if (question.type === 'select') {
    const value = typeof answers[answerKey] === 'string' ? answers[answerKey] as string : ''
    return (
      <select
        value={value}
        onChange={(event) => setAnswer(question.id, event.target.value)}
        className='border-input bg-background h-9 w-full max-w-sm rounded-md border px-2.5 text-xs'
      >
        <option value=''>{t('Select an option')}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    )
  }

  if (question.type === 'longtext') {
    const value = typeof answers[answerKey] === 'string' ? answers[answerKey] as string : ''
    return (
      <Textarea
        value={value}
        onChange={(event) => setAnswer(question.id, event.target.value)}
        className='min-h-32 text-xs'
        placeholder={t('Your answer')}
      />
    )
  }

  if (question.type === 'multi') {
    const current = Array.isArray(answers[answerKey])
      ? (answers[answerKey] as string[])
      : []
    return (
      <div className='space-y-1.5'>
        {options.map((option) => (
          <label key={option} className='flex items-center gap-2 text-xs'>
            <input
              type='checkbox'
              className='accent-primary size-3.5'
              checked={current.includes(option)}
              onChange={(event) => {
                const next = event.target.checked
                  ? [...current, option]
                  : current.filter((item) => item !== option)
                setAnswer(question.id, next)
              }}
            />
            <span>{option}</span>
          </label>
        ))}
      </div>
    )
  }
  return (
    <div className='space-y-1.5'>
      {options.map((option) => (
        <label key={option} className='flex items-center gap-2 text-xs'>
          <input
            type='radio'
            name={`survey-q-${question.id}`}
            className='accent-primary size-3.5'
            checked={answers[answerKey] === option}
            onChange={() => setAnswer(question.id, option)}
          />
          <span>{option}</span>
        </label>
      ))}
    </div>
  )
}

interface SurveyFillDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  surveyId: number | null
  onSubmitted: () => void
}

/** 用户填写问卷的弹窗（spec 251）。 */
export function SurveyFillDialog(props: SurveyFillDialogProps) {
  const { t } = useTranslation()
  const [survey, setSurvey] = useState<Survey | null>(null)
  const [loading, setLoading] = useState(false)
  const [answers, setAnswers] = useState<Record<string, string | string[]>>({})
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!props.open || !props.surveyId) return
    let cancelled = false
    setLoading(true)
    void (async () => {
      try {
        const detail = await getSurveyDetail(props.surveyId as number)
        if (cancelled) return
        setSurvey(detail.survey)
        setAnswers(parseSurveyAnswers(detail.myAnswers))
      } catch {
        if (!cancelled) {
          toast.error(t('Failed to load survey'))
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [props.open, props.surveyId, t])

  const questions = useMemo(() => survey?.questions ?? [], [survey?.questions])

  const isClosed = survey?.status === 'closed'
  const canSubmit = !isClosed

  const setAnswer = (questionId: number, value: string | string[]) => {
    setAnswers((prev) => {
      const next = { ...prev, [String(questionId)]: value }
      return next
    })
  }

  const handleSubmit = async () => {
    if (!props.surveyId) return
    if (survey?.status !== 'active') return
    const missing = findMissingRequiredAnswers(questions, answers)
    if (missing.length > 0) {
      toast.error(t('Please answer all required questions'))
      return
    }
    setSubmitting(true)
    try {
      const res = await submitSurvey(props.surveyId, answers)
      if (res?.success) {
        toast.success(t('Survey submitted'))
        props.onSubmitted()
        props.onOpenChange(false)
      } else {
        toast.error(res?.message || t('Operation failed'))
      }
    } catch (error: unknown) {
      const message =
        (error as { message?: string })?.message || t('Operation failed')
      toast.error(message)
    } finally {
      setSubmitting(false)
    }
  }

  const renderSurveyBody = () => {
    if (loading) {
      return (
        <div className='flex items-center justify-center py-8'>
          <Loader2 className='size-5 animate-spin' />
        </div>
      )
    }
    if (questions.length === 0) {
      return (
        <p className='text-muted-foreground py-6 text-center text-sm'>
          {t('No questions')}
        </p>
      )
    }
    return (
      <motion.div
        className='max-h-[60vh] space-y-4 overflow-y-auto pr-1'
        variants={STAGGER_VARIANTS}
        initial='initial'
        animate='animate'
      >
        {questions.map((question: SurveyQuestion, index: number) => (
          <motion.div
            key={question.id}
            variants={STAGGER_ITEM_VARIANTS}
            className='space-y-2'
          >
            <p className='text-sm font-medium'>
              {index + 1}. {question.title}
              {question.required ? (
                <span className='text-destructive ml-1'>*</span>
              ) : null}
            </p>

            {renderQuestionInput(question, answers, setAnswer, t)}
          </motion.div>
        ))}
      </motion.div>
    )
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='sm:max-w-lg'>
        <DialogHeader>
          <DialogTitle>{survey?.title || t('Survey')}</DialogTitle>
          {survey?.description ? (
            <DialogDescription>{survey.description}</DialogDescription>
          ) : null}
        </DialogHeader>

        {renderSurveyBody()}

        <DialogFooter>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Close')}
          </Button>
          {canSubmit ? (
            <Button
              type='button'
              onClick={() => void handleSubmit()}
              disabled={submitting}
            >
              {submitting ? (
                <Loader2 className='mr-1 size-3.5 animate-spin' />
              ) : null}
              {t('Submit')}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
