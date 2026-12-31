import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const EXTENSION_TIERS = ['builtin', 'user', 'dev'] as const

const tierSchema = z.enum(EXTENSION_TIERS)

export const extensionRowSchema = z.object({
  id: z.string(),
  name: z.string(),
  provider: z.boolean(),
  tier: tierSchema,
  status: z.enum(['loaded', 'active', 'inactive', 'unmet']),
  reason: z.string().nullable(),
  health: z.object({
    state: z.enum(['ok', 'degraded', 'disabled']),
    surfaces: z.array(z.object({ surface: z.string(), failures: z.number(), openUntil: z.number().nullable() })),
    reason: z.string().nullable(),
  }),
  replacedBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  memory: z.object({ system: z.record(z.string(), z.string()).optional(), turn: z.record(z.string(), z.string()).optional() }).optional(),
})

export const extensionTimingRowSchema = z.object({
  id: z.string(),
  surface: z.string(),
  budgetMs: z.number().nullable(),
  calls: z.number(),
  totalMs: z.number(),
  maxMs: z.number(),
  lastMs: z.number(),
  overBudget: z.number(),
  waitTotalMs: z.number().nullable(),
  waitMaxMs: z.number().nullable(),
})

export const extensionsContract = defineContract('extensions', '装着的扩展:档位(由装载来源定:内置名册 builtin、npm 账本 user、file: 软链 dev,清单不能自报)、状态与熔断账。面 surface 是 transform:<阶段> / observe:<阶段> / http(这只扩展挂的契约路由);同一面连续 3 次失败(抛错、超预算、路由答 5xx)记一振。builtin 只把那一面短路 60 秒,到点半开(下一次照常跑,成了清账,又败再短路),永不停用;user / dev 在每轮都跑的面(environment、turnSetup、request.*、part.*、settle)三振整只停用,在用户主动触发的面(http、toolCall.*)三振只短路那一面;user 的停用落盘 <store>/extension-health.json,下次启动照旧停用,dev 不落盘。一次成功清零那一面。', {
  commands: {
    enable: {
      description: '清掉一只被熔断停用的扩展的熔断账并重新激活(user 档同时从 extension-health.json 删掉);只对被停用的有效,内置扩展从不被停用',
      input: z.object({ id: z.string().min(1) }),
      output: extensionRowSchema,
    },
  },
  queries: {
    list: {
      description: '每只扩展一行:id、清单里的名字 name、是不是服务商 provider(清单自述 provider: true 的扩展:它的用处是登记模型服务商,一家或用户自己配的一类;没写是 false)、档位、状态(inactive 带原因)、熔断账(state ok / degraded / disabled;每个记过失败的面:连败次数、短路到哪一刻 openUntil,过了这一刻就是半开;最近一次短路或停用的原因);replacedBy 是把它换下的那只外部扩展(清单写了 replaces、用户准许过),那只停了它就自己回来,没被换下是 null;清单声明了往会话的内存里放哪几段 system(段 id)与每轮块(key)的,memory 是它们的名字',
      input: z.object({}),
      output: z.array(extensionRowSchema),
    },
    timings: {
      description: '这台后端启动以来每只扩展在每个面(transform:<阶段> / observe:<阶段>)上的执行耗时,按总耗时从大到小:调用次数 calls、总耗时 totalMs、最长一次 maxMs、最近一次 lastMs(毫秒,两位小数)、超预算次数 overBudget(超了就不再等,所以那几次记的是预算本身)、这一面的预算 budgetMs(view 不限时是 null)。transform 阻塞这一轮,耗时直接加在用户等待上;observe 不阻塞,但同一只扩展的 observe 排一条队,waitTotalMs / waitMaxMs 是在队里等了多久(transform 没有队,是 null)。只算真跑了的调用,熔断中被跳过的不算;只在内存里,重启清零。单次耗时达到预算一半(不限时的面是 1 秒)且没超预算的,另记一条 info 日志 extension slow',
      input: z.object({}),
      output: z.array(extensionTimingRowSchema),
    },
  },
  signals: {
    'extension.health': {
      description: '一只扩展的熔断账变了:shorted(某一面进短路,带 until 与原因)、recovered(半开后成功,出短路)、disabled(整只停用,带原因)、enabled(enable 清账重新激活)',
      payload: z.object({
        id: z.string(),
        tier: tierSchema,
        change: z.enum(['shorted', 'recovered', 'disabled', 'enabled']),
        surface: z.string().nullable(),
        until: z.number().nullable(),
        reason: z.string().nullable(),
      }),
      recover: 'list',
    },
  },
  errors: {
    EXTENSION_NOT_FOUND: '没有这只扩展',
    EXTENSION_NOT_DISABLED: '这只扩展没有被熔断停用(内置扩展从不被停用),enable 无事可做',
    EXTENSION_UNAVAILABLE: '扩展的路由暂时答不了:那一面在熔断中(到 openUntil 半开)或整只已被停用(enable 恢复);任何扩展挂的路由都可能答它',
  },
})

export type ExtensionsContract = typeof extensionsContract
