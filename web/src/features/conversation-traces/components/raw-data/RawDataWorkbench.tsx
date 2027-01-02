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
import { useState } from 'react'

import { RawTraceList } from '../RawTraceList'
import { RawArchiveStep } from './RawArchiveStep'
import { RawCaptureStep } from './RawCaptureStep'
import { RawDataOverview } from './RawDataOverview'
import { RawExportStep } from './RawExportStep'
import { RawModelAnalytics } from './RawModelAnalytics'
import { RawPipelineStepper, type RawStepId } from './RawPipelineStepper'
import { RawS3Step } from './RawS3Step'

export function RawDataWorkbench() {
  const [step, setStep] = useState<RawStepId>('capture')

  const renderStep = () => {
    switch (step) {
      case 'capture':
        return <RawCaptureStep />
      case 'records':
        return <RawTraceList />
      case 'jsonl':
        return <RawExportStep onGoToS3={() => setStep('s3')} />
      case 's3':
        return <RawS3Step onGoToJsonl={() => setStep('jsonl')} />
      case 'archive':
        return <RawArchiveStep />
    }
  }

  return (
    <div className='flex flex-col gap-6'>
      <RawDataOverview />
      <RawModelAnalytics />
      <RawPipelineStepper activeStep={step} onStepChange={setStep} />
      <section key={step}>{renderStep()}</section>
    </div>
  )
}
