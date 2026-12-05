import type { Workflow } from '@onething/contract/job-records'

export const MODEL_COMPARE_WORKFLOW_ID = 'model-compare'

export interface ModelRef {
  readonly providerId: string
  readonly modelId: string
}

export interface ModelCompareInput extends Record<string, unknown> {
  readonly prompt: string
}

export const MODEL_COMPARE_JUDGE_TEXT = 'model-compare-judge.md'

export function modelCompareWorkflow(judgeSystem: string, sessionId: string, models: readonly ModelRef[], fromMessageId?: string | null): Workflow {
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
        system: judgeSystem,
        prompt: 'Message:\n{{input.prompt}}\n\nAnswers (a JSON array in the order the models were asked; each item has providerId, modelId and text):\n{{nodes.compare.output}}',
        next: null,
      },
    },
  }
}
