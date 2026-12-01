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
import { GripVertical, Loader2, Plus, Trash2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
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
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { MOTION_TRANSITION } from '@/lib/motion'

import {
  getAdminSurvey,
  parseSurveyOptions,
  saveSurvey,
  type Survey,
  type SurveyQuestionType,
  type SurveyStatus,
} from '../api'

interface QuestionDraft {
  key: string
  id?: number
  title: string
  type: SurveyQuestionType
  optionsRaw: string
  required: boolean
}

interface SurveyEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  surveyId: number | null
  onSaved: () => void
}

const STATUS_LABEL_KEYS: Record<SurveyStatus, string> = {
  draft: 'Draft',
  active: 'Active',
  closed: 'Closed',
}

const QUESTION_TYPE_LABEL_KEYS: Record<SurveyQuestionType, string> = {
  single: 'Single choice',
  multi: 'Multiple choice',
  text: 'Text',
  rating: 'Rating (1-5)',
  nps: 'NPS (0-10)',
  date: 'Date',
  select: 'Dropdown',
  longtext: 'Long answer',
}

let questionKeySeed = 0

function newQuestion(): QuestionDraft {
  questionKeySeed += 1
  return {
    key: `draft-${questionKeySeed}`,
    title: '',
    type: 'single',
    optionsRaw: '',
    required: false,
  }
}

/** 管理员创建 / 编辑问卷（spec 251）。 */
export function SurveyEditorDialog(props: SurveyEditorDialogProps) {
  const { t } = useTranslation()
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [status, setStatus] = useState<SurveyStatus>('draft')
  const [allowMultiple, setAllowMultiple] = useState('false')
  const [questions, setQuestions] = useState<QuestionDraft[]>([newQuestion()])

  useEffect(() => {
    if (!props.open) return
    if (props.surveyId) {
      let cancelled = false
      setLoading(true)
      void (async () => {
        try {
          const survey: Survey | null = await getAdminSurvey(
            props.surveyId as number
          )
          if (cancelled || !survey) return
          setTitle(survey.title)
          setDescription(survey.description)
          setStatus(survey.status)
          setAllowMultiple(String(survey.allow_multiple))
          const drafts: QuestionDraft[] = (survey.questions ?? []).map(
            (question) => ({
              key: `saved-${question.id}`,
              id: question.id,
              title: question.title,
              type: question.type,
              optionsRaw: parseSurveyOptions(question).join('\n'),
              required: question.required,
            })
          )
          setQuestions(drafts.length > 0 ? drafts : [newQuestion()])
        } catch {
          if (!cancelled) toast.error(t('Failed to load survey'))
        } finally {
          if (!cancelled) setLoading(false)
        }
        return () => {
          cancelled = true
        }
      })()
      return
    }
    // 新建：重置表单
    setTitle('')
    setDescription('')
    setStatus('draft')
    setAllowMultiple('false')
    setQuestions([newQuestion()])
  }, [props.open, props.surveyId, t])

  const updateQuestion = (index: number, patch: Partial<QuestionDraft>) => {
    setQuestions((prev) =>
      prev.map((question, itemIndex) =>
        itemIndex === index ? { ...question, ...patch } : question
      )
    )
  }

  const handleSave = async () => {
    if (!title.trim()) {
      toast.error(t('Title is required'))
      return
    }
    const payloadQuestions = questions
      .map((question) => ({
        id: question.id,
        title: question.title.trim(),
        type: question.type,
        required: question.required,
        options: question.optionsRaw
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean),
      }))
      .filter((question) => question.title.length > 0)
    if (payloadQuestions.length === 0) {
      toast.error(t('At least one question is required'))
      return
    }
    const choiceTypes: SurveyQuestionType[] = ['single', 'multi', 'select']
    const invalid = payloadQuestions.find(
      (question) =>
        choiceTypes.includes(question.type) && question.options.length < 2
    )
    if (invalid) {
      toast.error(t('Choice questions need at least two options'))
      return
    }
    setSaving(true)
    try {
      const res = await saveSurvey({
        id: props.surveyId ?? undefined,
        title: title.trim(),
        description: description.trim(),
        status,
        allow_multiple: allowMultiple === 'true',
        questions: payloadQuestions.map((question) => ({
          id: question.id,
          title: question.title,
          type: question.type,
          options: question.options,
          required: question.required,
        })),
      })
      if (res?.success) {
        toast.success(t('Saved'))
        props.onSaved()
        props.onOpenChange(false)
      } else {
        toast.error(res?.message || t('Operation failed'))
      }
    } catch {
      toast.error(t('Operation failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className='sm:max-w-xl'>
        <DialogHeader>
          <DialogTitle>
            {props.surveyId ? t('Edit survey') : t('New survey')}
          </DialogTitle>
          <DialogDescription>
            {t('Users can submit once; you can allow re-submission.')}
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className='flex items-center justify-center py-8'>
            <Loader2 className='size-5 animate-spin' />
          </div>
        ) : (
          <div className='max-h-[65vh] space-y-3 overflow-y-auto pr-1'>
            <div className='space-y-1.5'>
              <label className='text-xs font-medium'>{t('Title')}</label>
              <Input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                className='h-8 text-xs'
                aria-label={t('Title')}
              />
            </div>

            <div className='space-y-1.5'>
              <label className='text-xs font-medium'>{t('Description')}</label>
              <Input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className='h-8 text-xs'
                aria-label={t('Description')}
              />
            </div>

            <div className='grid grid-cols-2 gap-2'>
              <div className='space-y-1.5'>
                <label className='text-xs font-medium'>{t('Status')}</label>
                <Select
                  value={status}
                  onValueChange={(value) =>
                    value !== null && setStatus(value as SurveyStatus)
                  }
                >
                  <SelectTrigger className='h-8 text-xs'>
                    <SelectValue>{t(STATUS_LABEL_KEYS[status])}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='draft'>{t('Draft')}</SelectItem>
                    <SelectItem value='active'>{t('Active')}</SelectItem>
                    <SelectItem value='closed'>{t('Closed')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className='space-y-1.5'>
                <label className='text-xs font-medium'>
                  {t('Allow re-submit')}
                </label>
                <Select
                  value={allowMultiple}
                  onValueChange={(value) =>
                    value !== null && setAllowMultiple(value)
                  }
                >
                  <SelectTrigger className='h-8 text-xs'>
                    <SelectValue>
                      {allowMultiple === 'true' ? t('Yes') : t('No')}
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value='true'>{t('Yes')}</SelectItem>
                    <SelectItem value='false'>{t('No')}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className='space-y-2'>
              <div className='flex items-center justify-between'>
                <span className='text-xs font-medium'>{t('Questions')}</span>
                <Button
                  type='button'
                  size='sm'
                  variant='outline'
                  className='h-7 text-xs'
                  onClick={() =>
                    setQuestions((prev) => [...prev, newQuestion()])
                  }
                >
                  <Plus className='mr-1 size-3.5' />
                  {t('Add question')}
                </Button>
              </div>

              <AnimatePresence initial={false}>
                {questions.map((question, index) => (
                  <motion.div
                    key={question.key}
                    layout
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: 'auto', opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={MOTION_TRANSITION.fast}
                    className='overflow-hidden'
                  >
                    <div className='border-border/60 bg-muted/20 mb-2 space-y-2 rounded-lg border p-2.5'>
                      <div className='flex items-center gap-1.5'>
                        <GripVertical className='text-muted-foreground size-3.5 shrink-0' />
                        <span className='text-muted-foreground text-[10px]'>
                          #{index + 1}
                        </span>
                        <div className='ml-auto flex items-center gap-1.5'>
                          <Select
                            value={question.type}
                            onValueChange={(value) =>
                              value !== null &&
                              updateQuestion(index, {
                                type: value as SurveyQuestionType,
                              })
                            }
                          >
                            <SelectTrigger className='h-7 w-24 text-[10px]'>
                              <SelectValue>
                                {t(QUESTION_TYPE_LABEL_KEYS[question.type])}
                              </SelectValue>
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value='single'>
                                {t('Single choice')}
                              </SelectItem>
                              <SelectItem value='multi'>
                                {t('Multiple choice')}
                              </SelectItem>
                              <SelectItem value='text'>{t('Text')}</SelectItem>
                              <SelectItem value='rating'>
                                {t('Rating (1-5)')}
                              </SelectItem>
                              <SelectItem value='nps'>{t('NPS (0-10)')}</SelectItem>
                              <SelectItem value='date'>{t('Date')}</SelectItem>
                              <SelectItem value='select'>
                                {t('Dropdown')}
                              </SelectItem>
                              <SelectItem value='longtext'>
                                {t('Long answer')}
                              </SelectItem>
                            </SelectContent>
                          </Select>
                          <Button
                            type='button'
                            size='icon-sm'
                            variant='ghost'
                            aria-label={t('Delete')}
                            onClick={() =>
                              setQuestions((prev) =>
                                prev.length === 1
                                  ? prev
                                  : prev.filter(
                                      (_, itemIndex) => itemIndex !== index
                                    )
                              )
                            }
                          >
                            <Trash2 className='size-3.5' />
                          </Button>
                        </div>
                      </div>

                      <Input
                        value={question.title}
                        onChange={(event) =>
                          updateQuestion(index, { title: event.target.value })
                        }
                        placeholder={t('Question title')}
                        className='h-8 text-xs'
                        aria-label={t('Question title')}
                      />

                      <AnimatePresence initial={false} mode='wait'>
                        {(['text', 'longtext', 'rating', 'nps', 'date'] as SurveyQuestionType[]).includes(
                          question.type
                        ) ? (
                          <motion.p
                            key='text-hint'
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={MOTION_TRANSITION.fast}
                            className='text-muted-foreground overflow-hidden text-[11px]'
                          >
                            {question.type === 'rating'
                              ? t('Respondents pick a score from 1 to 5.')
                              : question.type === 'nps'
                              ? t('Respondents pick a score from 0 to 10.')
                              : question.type === 'date'
                              ? t('Respondents pick a date.')
                              : question.type === 'longtext'
                              ? t('Respondents type a long free-form answer.')
                              : t('Respondents type a free-form answer.')}
                          </motion.p>
                        ) : (
                          <motion.div
                            key='options'
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: 'auto', opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={MOTION_TRANSITION.fast}
                            className='overflow-hidden'
                          >
                            <textarea
                              value={question.optionsRaw}
                              onChange={(event) =>
                                updateQuestion(index, {
                                  optionsRaw: event.target.value,
                                })
                              }
                              placeholder={t('One option per line')}
                              className='border-input bg-background min-h-16 w-full rounded-md border p-2 text-xs'
                              aria-label={t('One option per line')}
                            />
                          </motion.div>
                        )}
                      </AnimatePresence>

                      <label className='flex items-center gap-1.5 text-[11px]'>
                        <input
                          type='checkbox'
                          className='accent-primary size-3.5'
                          checked={question.required}
                          onChange={(event) =>
                            updateQuestion(index, {
                              required: event.target.checked,
                            })
                          }
                        />
                        {t('Required')}
                      </label>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button
            type='button'
            variant='outline'
            onClick={() => props.onOpenChange(false)}
          >
            {t('Cancel')}
          </Button>
          <Button
            type='button'
            onClick={() => void handleSave()}
            disabled={saving}
          >
            {saving ? <Loader2 className='mr-1 size-3.5 animate-spin' /> : null}
            {t('Save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
