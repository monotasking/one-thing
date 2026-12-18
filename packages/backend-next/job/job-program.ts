import type { JobState } from '@onething/contract/job-fold'
import type { JobWaitCondition } from '@onething/contract/job-records'
import type { TaskEnd, TaskRow, TaskWaitingOn } from '@onething/contract/task'
import type { TaskProgram } from '@onething/backend-next/task'
import type { JobRunner } from './job-runner.js'

export function workflowProgram(jobs: JobRunner): TaskProgram {
  return {
    id: 'workflow',
    rows: async () => Promise.all(jobs.unfinished().map(async (jobId) => rowOf((await jobs.get(jobId)).job))),
    describe: async (taskId) => (jobs.exists(taskId) ? { row: rowOf((await jobs.get(taskId)).job), settings: null, settingRows: null, open: null, memory: null } : null),
  }
}

function rowOf(job: JobState): TaskRow {
  const end = endOf(job)
  const waitingOn = end === null ? waitingOnOf(job) : null
  return {
    id: job.id, parentId: null, sessionId: null, branchId: null, spaceId: job.spaceId, program: 'workflow', label: job.title ?? job.workflowId ?? job.id,
    state: end !== null ? 'ended' : waitingOn !== null ? 'waiting' : 'running', waitingOn, doing: end === null && waitingOn === null && job.currentNodeId !== null ? `节点 ${job.currentNodeId}` : null,
    end, startedAt: job.createdAt ?? 0, endedAt: job.endedAt, output: null,
  }
}

function waitingOnOf(job: JobState): TaskWaitingOn | null {
  const since = job.updatedAt ?? 0
  if (job.status === 'paused') return { kind: 'paused', label: '暂停了,等你恢复', since }
  if (job.status === 'interrupted') return { kind: 'interrupted', label: '后端重启时中断了,等你恢复', since }
  return job.status === 'waiting' && job.waiting !== null ? { kind: job.waiting.on.kind, label: conditionText(job.waiting.on), since } : null
}

function conditionText(on: JobWaitCondition): string {
  if (on.kind === 'confirm') return '等你确认'
  if (on.kind === 'ledger') return `等会话 ${on.sessionId} 记下 ${on.recordType}`
  return on.source === undefined ? '等一条收件' : `等 ${on.source} 的收件`
}

function endOf(job: JobState): TaskEnd | null {
  if (job.status === 'completed') return { outcome: 'completed', code: null, summary: job.endedReason }
  if (job.status === 'failed') return { outcome: 'failed', code: null, summary: job.endedReason }
  if (job.status === 'cancelled') return { outcome: 'stopped', code: null, summary: job.endedReason }
  return null
}
