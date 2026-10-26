import type { SealedSessionRecord } from '@onething/contract/session-records'
import type { NextStreamFeed } from '../environment-next'
import type { NextReadyListener, NextRecordListener, NextSignalListener } from '../next-stream'

/** 一条假的全局流:记录、信号、`ready` 由测试推(后台命令、工具目录、会话明细三只的单测共用)。 */
export function fakeStreamFeed() {
  const records = new Set<NextRecordListener>()
  const signals = new Map<string, Set<NextSignalListener>>()
  const readies = new Set<NextReadyListener>()
  const feed: NextStreamFeed = {
    onRecord: (listener) => {
      records.add(listener)
      return () => void records.delete(listener)
    },
    onSignal: (name, listener) => {
      const set = signals.get(name) ?? new Set<NextSignalListener>()
      set.add(listener)
      signals.set(name, set)
      return () => void set.delete(listener)
    },
    onReady: (listener) => {
      readies.add(listener)
      return () => void readies.delete(listener)
    },
  }
  return {
    feed,
    record: (sessionId: string, type: string, data: unknown = {}) => {
      for (const listener of records) listener(sessionId, { seq: 1, time: 1, type, data } as SealedSessionRecord)
    },
    signal: (name: string, payload: unknown) => {
      for (const listener of signals.get(name) ?? []) listener(payload)
    },
    ready: (first: boolean) => {
      for (const listener of readies) listener({ first })
    },
    listeners: () => records.size + readies.size + [...signals.values()].reduce((sum, set) => sum + set.size, 0),
  }
}
