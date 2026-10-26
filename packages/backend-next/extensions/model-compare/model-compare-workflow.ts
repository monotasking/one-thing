import type { Workflow } from '@onething/contract/job-records'

export const MODEL_COMPARE_WORKFLOW_ID = 'model-compare'

export interface ModelRef {
  readonly providerId: string
  readonly modelId: string
}

export interface ModelCompareInput extends Record<string, unknown> {
  readonly prompt: string
}

const JUDGE_SYSTEM = 'You compare answers that different models gave to the same message. Write a short comparison: where they agree, where they differ, and which one is more accurate or more useful and why. Refer to each answer by its provider/model.'

export function modelCompareWorkflow(sessionId: string, models: readonly ModelRef[], fromMessageId?: string | null): Workflow {
  return {
    id: MODEL_COMPARE_WORKFLOW_ID,
    title: '分叉对比模型',
    start: 'compare',
    nodes: {
      compare: {
        kind: 'fanout',
        session: { id: sessionId },
        from: fromMessageId === undefined ? 'latest' : { messageId: fromMessageId },
        runs: models.map((model) => ({ message: '{{input.prompt}}', override: { providerId: model.providerId, modelId: model.modelId }, title: `${model.providerId}/${model.modelId}` })),
        next: 'judge',
      },
      judge: {
        kind: 'call',
        system: JUDGE_SYSTEM,
        prompt: 'Message:\n{{input.prompt}}\n\nAnswers (a JSON array in the order the models were asked; each item has providerId, modelId and text):\n{{nodes.compare.output}}',
        next: null,
      },
    },
  }
}
