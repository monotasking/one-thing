import { z } from 'zod'

export const API_SPY_SETTINGS_VERSION = 1

/** 缺省端口。挑一个不撞旧后端 8787 与常见服务的高位号。 */
export const API_SPY_DEFAULT_PORT = 8791

export const API_SPY_PORT_MAX = 65_535

export const apiSpySettingsSchema = z.object({
  enabled: z.boolean().default(false).describe('开着:在下面那个端口上假装 OpenAI / Anthropic 的接口,并把收到的请求记下来;关着:端口不监听。'),
  port: z.number().int().min(0).max(API_SPY_PORT_MAX).default(API_SPY_DEFAULT_PORT).describe(`监听端口(只绑 127.0.0.1)。${API_SPY_DEFAULT_PORT} 是缺省;0 = 每次启动让系统挑一个空闲端口(那时地址只能在「状态」里看到)。`),
  maxCaptures: z.number().int().min(1).max(200).default(30).describe('内存里最多留多少条请求;满了挤掉最旧的。一条可能不小(系统提示词 + 工具 schema),别开太大。'),
})

export interface ApiSpySettings extends Record<string, unknown> {
  readonly enabled: boolean
  readonly port: number
  readonly maxCaptures: number
}
