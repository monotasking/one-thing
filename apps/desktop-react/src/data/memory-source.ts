import { memoryRouter, type MemoryPressure, type MemoryReportResponse, type MemoryTrimReport } from '@shared/ipc/memory'
import { createMutation, createQuery } from './kernel'

export interface MemoryPort {
  report(): Promise<MemoryReportResponse>
  trim(pressure: MemoryPressure): Promise<MemoryTrimReport>
}

let override: MemoryPort | undefined
export function configureMemoryPort(port?: MemoryPort): void { override = port }

async function memoryPort(): Promise<MemoryPort> {
  if (override) return override
  const { onethingClient } = await import('../platform/connection')
  const api = (await onethingClient()).api(memoryRouter)
  return {
    report: () => api.report({}),
    trim: pressure => api.trim({ pressure }),
  }
}

export const memoryReportQuery = createQuery<MemoryReportResponse>(
  'memory.report',
  async () => (await memoryPort()).report(),
)

export const memoryTrimMutation = createMutation<MemoryPressure, MemoryTrimReport>('memory.trim', {
  run: async pressure => (await memoryPort()).trim(pressure),
  settle: () => { void memoryReportQuery.refetch() },
})
