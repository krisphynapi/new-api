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
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BarChart3,
  ClipboardList,
  FileCheck2,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { SectionPageLayout } from '@/components/layout'
import { Button } from '@/components/ui/button'
import { IconBadge } from '@/components/ui/icon-badge'
import { Skeleton } from '@/components/ui/skeleton'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { hasPermission } from '@/lib/admin-permissions'
import {
  CARD_ITEM_VARIANTS,
  CARD_STAGGER_VARIANTS,
  MOTION_TRANSITION,
} from '@/lib/motion'
import { ROLE } from '@/lib/roles'
import { useAuthStore } from '@/stores/auth-store'

import {
  deleteSurvey,
  getActiveSurveys,
  getAdminSurveys,
  type Survey,
  type SurveyStatus,
} from './api'
import { SurveyEditorDialog } from './components/survey-editor-dialog'
import { SurveyFillDialog } from './components/survey-fill-dialog'
import { SurveyResponsesDialog } from './components/survey-responses-dialog'

const STATUS_LABEL_KEYS: Record<SurveyStatus, string> = {
  draft: 'Draft',
  active: 'Active',
  closed: 'Closed',
}

const STATUS_BADGE_CLASS: Record<SurveyStatus, string> = {
  draft: 'bg-muted text-muted-foreground',
  active: 'bg-emerald-500/10 text-emerald-600',
  closed: 'bg-amber-500/10 text-amber-600',
}

/** 问卷调查（spec 251）：用户填写 + 管理员管理。 */
export function Surveys() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const currentUser = useAuthStore((state) => state.auth.user)
  const isAdmin = (currentUser?.role ?? ROLE.GUEST) >= ROLE.ADMIN
  const canReadManagement = hasPermission(currentUser, 'survey', 'read')
  const canWriteManagement = hasPermission(currentUser, 'survey', 'write')
  const canManageSurveys = canReadManagement || canWriteManagement

  const [tab, setTab] = useState<'fill' | 'manage'>(
    canReadManagement ? 'manage' : 'fill'
  )
  const [fillSurveyId, setFillSurveyId] = useState<number | null>(null)
  const [editorOpen, setEditorOpen] = useState(false)
  const [editingId, setEditingId] = useState<number | null>(null)
  const [responsesSurveyId, setResponsesSurveyId] = useState<number | null>(
    null
  )
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [deleting, setDeleting] = useState(false)

  const activeQuery = useQuery({
    queryKey: ['surveys', 'active'],
    queryFn: getActiveSurveys,
    // 管理员同样需要「填写」Tab，两个列表都要取
    staleTime: 30_000,
  })

  const adminQuery = useQuery({
    queryKey: ['surveys', 'admin'],
    queryFn: getAdminSurveys,
    enabled: isAdmin && canReadManagement,
    staleTime: 30_000,
  })

  const activeSurveys = activeQuery.data ?? []
  const adminSurveys = adminQuery.data ?? []

  const handleDelete = async () => {
    if (!deletingId) return
    setDeleting(true)
    try {
      const res = await deleteSurvey(deletingId)
      if (res?.success) {
        toast.success(t('Deleted'))
        queryClient.invalidateQueries({ queryKey: ['surveys'] })
      } else {
        toast.error(res?.message || t('Operation failed'))
      }
    } catch {
      toast.error(t('Operation failed'))
    } finally {
      setDeleting(false)
      setDeletingId(null)
    }
  }

  const userList = (
    <motion.div
      className='space-y-3'
      variants={CARD_STAGGER_VARIANTS}
      initial='initial'
      animate='animate'
    >
      {activeQuery.isLoading ? <Skeleton className='h-32 w-full' /> : null}
      {!activeQuery.isLoading && activeSurveys.length === 0 ? (
        <EmptyState
          icon={FileCheck2}
          title={t('Nothing to fill in right now')}
          description={t(
            'Published questionnaires will appear here. Your answers help us improve the site.'
          )}
        />
      ) : null}
      {activeSurveys.map((survey) => (
        <motion.div key={survey.id} variants={CARD_ITEM_VARIANTS}>
          <SurveyCard
            survey={survey}
            submitted={survey.submitted}
            onFill={() => setFillSurveyId(survey.id)}
          />
        </motion.div>
      ))}
    </motion.div>
  )

  const adminList = (
    <motion.div
      className='space-y-3'
      variants={CARD_STAGGER_VARIANTS}
      initial='initial'
      animate='animate'
    >
      {adminQuery.isLoading ? <Skeleton className='h-32 w-full' /> : null}
      {!adminQuery.isLoading && adminSurveys.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title={t('No questionnaires yet')}
          description={t(
            'Create a questionnaire, add questions, publish it, then review the responses here.'
          )}
        />
      ) : null}
      {adminSurveys.map((survey) => (
        <motion.div key={survey.id} variants={CARD_ITEM_VARIANTS}>
          <SurveyCard
            survey={survey}
            responseCount={survey.response_count ?? 0}
            onEdit={
              canWriteManagement
                ? () => {
                    setEditingId(survey.id)
                    setEditorOpen(true)
                  }
                : undefined
            }
            onResponses={
              canReadManagement
                ? () => setResponsesSurveyId(survey.id)
                : undefined
            }
            onDelete={
              canWriteManagement ? () => setDeletingId(survey.id) : undefined
            }
          />
        </motion.div>
      ))}
    </motion.div>
  )

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          {canManageSurveys
            ? t('Questionnaire management')
            : t('Questionnaires')}
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>
          {isAdmin && canWriteManagement ? (
            <Button
              size='sm'
              onClick={() => {
                setEditingId(null)
                setEditorOpen(true)
              }}
            >
              <Plus className='mr-1 size-3.5' />
              {t('New survey')}
            </Button>
          ) : null}
          <IconBadge className='size-9'>
            <ClipboardList className='size-4' />
          </IconBadge>
        </SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          {canManageSurveys ? (
            <Tabs
              value={tab}
              onValueChange={(value) => setTab(value as 'fill' | 'manage')}
            >
              <motion.div
                variants={CARD_STAGGER_VARIANTS}
                initial='initial'
                animate='animate'
                className='grid grid-cols-3 gap-2'
              >
                <SurveyStat
                  label={t('Total questionnaires')}
                  value={adminSurveys.length}
                />
                <SurveyStat
                  label={t('Currently collecting')}
                  value={
                    adminSurveys.filter((item) => item.status === 'active')
                      .length
                  }
                />
                <SurveyStat
                  label={t('Total responses')}
                  value={adminSurveys.reduce(
                    (sum, item) => sum + (item.response_count ?? 0),
                    0
                  )}
                />
              </motion.div>
              <TabsList>
                <TabsTrigger value='fill'>{t('My questionnaires')}</TabsTrigger>
                {canReadManagement ? (
                  <TabsTrigger value='manage'>
                    {t('Questionnaire management')}
                  </TabsTrigger>
                ) : null}
              </TabsList>
              <TabsContent value='fill' className='mt-4'>
                <AnimatePresence mode='wait' initial={false}>
                  <motion.div
                    key='fill'
                    initial={{ opacity: 0, y: 4 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={MOTION_TRANSITION.fast}
                  >
                    {userList}
                  </motion.div>
                </AnimatePresence>
              </TabsContent>
              {canReadManagement ? (
                <TabsContent value='manage' className='mt-4'>
                  <AnimatePresence mode='wait' initial={false}>
                    <motion.div
                      key='manage'
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={MOTION_TRANSITION.fast}
                    >
                      {adminList}
                    </motion.div>
                  </AnimatePresence>
                </TabsContent>
              ) : null}
            </Tabs>
          ) : (
            userList
          )}
        </SectionPageLayout.Content>
      </SectionPageLayout>

      <SurveyFillDialog
        open={fillSurveyId !== null}
        onOpenChange={(open) => {
          if (!open) setFillSurveyId(null)
        }}
        surveyId={fillSurveyId}
        onSubmitted={() =>
          queryClient.invalidateQueries({ queryKey: ['surveys'] })
        }
      />

      <SurveyEditorDialog
        open={editorOpen && isAdmin && canWriteManagement}
        onOpenChange={setEditorOpen}
        surveyId={editingId}
        onSaved={() => queryClient.invalidateQueries({ queryKey: ['surveys'] })}
      />

      <SurveyResponsesDialog
        open={responsesSurveyId !== null && isAdmin && canReadManagement}
        onOpenChange={(open) => {
          if (!open) setResponsesSurveyId(null)
        }}
        surveyId={responsesSurveyId}
      />

      <ConfirmDialog
        open={deletingId !== null && isAdmin && canWriteManagement}
        onOpenChange={(open) => {
          if (!open) setDeletingId(null)
        }}
        title={t('Delete survey')}
        desc={t(
          'Deleting "{{title}}" permanently removes it together with {{count}} response(s). This cannot be undone.',
          {
            title:
              adminSurveys.find((item) => item.id === deletingId)?.title ?? '',
            count:
              adminSurveys.find((item) => item.id === deletingId)
                ?.response_count ?? 0,
          }
        )}
        destructive
        confirmText={t('Delete')}
        cancelBtnText={t('Cancel')}
        isLoading={deleting}
        handleConfirm={() => void handleDelete()}
      />
    </>
  )
}

/** 管理员统计概览卡片。 */
function SurveyStat(props: { label: string; value: number }) {
  return (
    <motion.div
      variants={CARD_ITEM_VARIANTS}
      className='border-border/60 bg-muted/20 flex items-center gap-2 rounded-lg border px-3 py-2'
    >
      <BarChart3 className='text-muted-foreground size-4 shrink-0' />
      <div className='min-w-0'>
        <div className='text-lg leading-tight font-semibold tabular-nums'>
          {props.value}
        </div>
        <div className='text-muted-foreground truncate text-[11px]'>
          {props.label}
        </div>
      </div>
    </motion.div>
  )
}

interface SurveyCardProps {
  survey: Survey
  submitted?: boolean
  responseCount?: number
  onFill?: () => void
  onEdit?: () => void
  onResponses?: () => void
  onDelete?: () => void
}

/** 问卷卡片（用户视角 / 管理员视角共用）。 */
function SurveyCard(props: SurveyCardProps) {
  const { t } = useTranslation()
  const statusClass =
    STATUS_BADGE_CLASS[props.survey.status] ?? STATUS_BADGE_CLASS.draft

  let fillLabel = t('Fill in')
  if (props.survey.status === 'closed') {
    fillLabel = t('View')
  } else if (props.submitted) {
    fillLabel = t('Edit response')
  }

  return (
    <div className='border-border/60 space-y-2 rounded-lg border p-3'>
      <div className='flex items-start justify-between gap-2'>
        <div className='min-w-0'>
          <div className='truncate text-sm font-semibold'>
            {props.survey.title}
          </div>
          {props.survey.description ? (
            <p className='text-muted-foreground mt-0.5 text-xs'>
              {props.survey.description}
            </p>
          ) : null}
        </div>
        <span
          className={`shrink-0 rounded-md px-1.5 py-0.5 text-[11px] font-medium ${statusClass}`}
        >
          {t(STATUS_LABEL_KEYS[props.survey.status] ?? 'Draft')}
        </span>
      </div>

      <div className='flex flex-wrap items-center gap-2'>
        {props.responseCount !== undefined ? (
          <span className='text-muted-foreground text-xs'>
            {t('Total responses')}: {props.responseCount}
          </span>
        ) : null}
        {props.submitted ? (
          <span className='text-xs font-medium text-emerald-600'>
            {t('Submitted')}
          </span>
        ) : null}

        <div className='ml-auto flex items-center gap-1.5'>
          {props.onResponses ? (
            <Button size='sm' variant='outline' onClick={props.onResponses}>
              {t('Responses')}
            </Button>
          ) : null}
          {props.onEdit ? (
            <Button
              size='icon-sm'
              variant='ghost'
              aria-label={t('Edit survey')}
              onClick={props.onEdit}
            >
              <Pencil className='size-3.5' />
            </Button>
          ) : null}
          {props.onDelete ? (
            <Button
              size='icon-sm'
              variant='ghost'
              aria-label={t('Delete survey')}
              onClick={props.onDelete}
            >
              <Trash2 className='size-3.5' />
            </Button>
          ) : null}
          {props.onFill ? (
            <Button size='sm' onClick={props.onFill}>
              {fillLabel}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
