import { z } from 'zod'
import { COMPUTER_DRIVER_AUTO } from './computer-drivers.js'

export const COMPUTER_SETTINGS_VERSION = 1

export const computerSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  driver: z.string().min(1).default(COMPUTER_DRIVER_AUTO),
  allowSystemSettings: z.boolean().default(false),
  /** 有会话在操控时自动弹出桌面的操控小窗口(第三期);关掉之后点标题栏的「正在操控」再展开。 */
  miniWindow: z.boolean().default(true),
  /** 「以后不再问」的 app(查看 / 操作各一张表);只能在桌面上授予。 */
  alwaysView: z.array(z.string().min(1)).default([]),
  alwaysAct: z.array(z.string().min(1)).default([]),
})

export type ComputerSettings = z.infer<typeof computerSettingsSchema> & Record<string, unknown>

export function appKeyOf(app: string): string {
  return app.trim().toLowerCase()
}
