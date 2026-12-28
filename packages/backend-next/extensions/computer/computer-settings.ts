import { z } from 'zod'
import { COMPUTER_DRIVER_AUTO } from './computer-drivers.js'

export const COMPUTER_SETTINGS_VERSION = 1

export const computerSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  driver: z.string().min(1).default(COMPUTER_DRIVER_AUTO),
  allowSystemSettings: z.boolean().default(false),
  /** 有会话在操控时,桌面在那个会话里自动打开操控画面(第三期;12-27 起是嵌在会话里的浮动小窗,不再是独立的置顶窗口);关掉之后点标题栏「正在操控」旁的按钮再打开。 */
  miniWindow: z.boolean().default(true),
  /** 操控画面开着时每秒约 5 帧地刷新被操控的窗口(第四期);关掉就退回每一步一帧,省电。 */
  liveView: z.boolean().default(true),
  /** 把 onething 自己的鼠标也画到真屏幕上被操控那扇窗口的位置(第四期,缺省关:只画在操控画面里)。只是画,真鼠标照旧不动。 */
  screenCursor: z.boolean().default(false),
  /** 「以后不再问」的 app(查看 / 操作各一张表);只能在桌面上授予。 */
  alwaysView: z.array(z.string().min(1)).default([]),
  alwaysAct: z.array(z.string().min(1)).default([]),
  /** 用户自己的「不许操控」名单(第四期,设置页能加能删):显示名或 bundle id;名单里的 app 看也不许、动也不许,不出卡,YOLO 也绕不过。 */
  neverApps: z.array(z.string().min(1)).default([]),
})

export type ComputerSettings = z.infer<typeof computerSettingsSchema> & Record<string, unknown>

export function appKeyOf(app: string): string {
  return app.trim().toLowerCase()
}
