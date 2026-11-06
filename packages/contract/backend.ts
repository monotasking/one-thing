import { z } from 'zod'
import { defineContract } from './contract-define.js'
import { extensionRowSchema } from './extensions.js'

export const BACKEND_PROTOCOL_VERSION = 1

export interface BackendDiscovery {
  readonly port: number
  readonly host: string
  readonly token: string
  readonly pid: number
  readonly startedAt: number
  readonly owner: 'backend-next'
  readonly protocolVersion: number
}

export const backendContract = defineContract('backend', `后端进程本身:状态、关机。谁服务一个 store,谁写发现文件 <store>/run/http.json(0600):port、host、token、pid、startedAt、owner('backend-next')与 protocolVersion —— 线上协议的版本号,一个整数,今天是 ${BACKEND_PROTOCOL_VERSION};线上有不兼容的改动时手动加一(删或改名一条路径、改了入参出参的形状或含义、删错误码、改了流的帧);只是多了路径、可选入参、出参字段、错误码不算。客户端借用已经在跑的后端前先比这一格:没有这一格的是加它之前的旧后端,和自己的不一样就不借,说清是哪一边旧`, {
  commands: {
    shutdown: {
      description: '让后端收尾退出(与 SIGTERM 同一条路)',
      input: z.object({}),
      output: z.object({ ok: z.literal(true) }),
    },
  },
  queries: {
    status: {
      description: '后端进程的状态与装了哪些扩展(每行同 extensions.list)',
      input: z.object({}),
      output: z.object({
        pid: z.number(),
        startedAt: z.number(),
        storeRoot: z.string(),
        sessionsRoot: z.string(),
        extensions: z.array(extensionRowSchema),
        contracts: z.array(z.string()),
      }),
    },
  },
  signals: {},
  errors: {},
})

export type BackendContract = typeof backendContract
