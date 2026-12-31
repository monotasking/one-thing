import { z } from 'zod'
import { defineContract } from './contract-define.js'
import { ANSWER_STAGES } from './stages.js'

export const externalStateSchema = z.enum(['not-enabled', 'running', 'resting', 'kept-old', 'stopped'])

export const externalSecretSchema = z.object({ name: z.string(), title: z.string().nullable(), description: z.string().nullable(), filled: z.boolean() })

export const externalCardSchema = z.object({
  id: z.string(),
  name: z.string().nullable(),
  description: z.string().nullable(),
  state: externalStateSchema,
  version: z.string().nullable(),
  problem: z.string().nullable(),
  folder: z.string(),
  wantsToTakeOver: z.array(z.enum(ANSWER_STAGES)),
  wantsToReplace: z.array(z.object({ id: z.string(), name: z.string() })),
  files: z.array(z.string()),
  fileCount: z.number().int(),
  secrets: z.array(externalSecretSchema),
})

export type ExternalCard = z.infer<typeof externalCardSchema>

export const externalListingSchema = z.object({ dir: z.string(), switchedOff: z.boolean(), extensions: z.array(externalCardSchema) })

export type ExternalListing = z.infer<typeof externalListingSchema>

const extensionInput = { id: z.string().min(1) }

export const externalContract = defineContract('external', '用户放在 <store>/extensions 里的扩展(扩展 external 的):有哪几只、在不在跑、没跑的原因、开关、重新加载、密钥。', {
  commands: {
    setEnabled: {
      description: '启用或停掉一只。启用后它在后台自动运行,能读用户的文件和密钥、能改发给模型的内容,所以这个接口只给界面用:界面先让用户点头,点了才发;AI 要启用走 bash 里的 extension enable,那里会弹卡。没加载起来也答成功,原因在答的清单里。停掉不删文件、设置和密钥。答的同 list',
      input: z.object({ ...extensionInput, enabled: z.boolean() }),
      output: externalListingSchema,
    },
    reload: {
      description: '停掉一只已经启用的,照文件夹里现在的内容重新起。没启用的答 EXTERNAL_NOT_ENABLED。答的同 list',
      input: z.object(extensionInput),
      output: externalListingSchema,
    },
    allowTakeover: {
      description: '准许一只启用着的扩展两件事。stages:接管所有对话的某一步(list 里那张卡的 wantsToTakeOver;现在只有 compact,压缩历史),没准许时它别的部分照跑,这一步仍归原来的。replaces:换掉哪几只自带扩展(wantsToReplace 的 id),没准许时这一版文件不跑,准许了当场起。只给界面用:先让用户点头。停用就忘掉。没启用的答 EXTERNAL_NOT_ENABLED。答的同 list',
      input: z.object({ ...extensionInput, stages: z.array(z.enum(ANSWER_STAGES)).default([]), replaces: z.array(z.string()).default([]) }),
      output: externalListingSchema,
    },
    setSecret: {
      description: '给一只扩展填一把密钥(name 要在它清单的 secrets 里),已经有的换掉。存进加密的凭证池,哪个接口都不交出原文,只有这只扩展自己读得到。启用着的填完就重新加载。答的同 list',
      input: z.object({ ...extensionInput, name: z.string().min(1), value: z.string().trim().min(1) }),
      output: externalListingSchema,
    },
    clearSecret: {
      description: '清掉一只扩展的一把密钥;本来就没填也算成功。启用着的清完就重新加载。答的同 list',
      input: z.object({ ...extensionInput, name: z.string().min(1) }),
      output: externalListingSchema,
    },
  },
  queries: {
    list: {
      description: '文件夹里的每一只,按 id 排。state:not-enabled 没启用、running 跑着现在的文件、kept-old 新的没加载起来所以旧的还在跑、stopped 启用了但没在跑;后两种的 problem 是原因。name、description、secrets 来自它上次加载时交的清单,从没加载过的 name 是 null、secrets 是空的。wantsToTakeOver 是它想接管所有对话、用户还没准许的那几步,没有就是空的。wantsToReplace 是它的清单要换掉、用户还没准许的自带扩展。files 是文件夹里的前 12 个文件,fileCount 是总数。switchedOff 是环境变量 ONETHING_NEXT_NO_EXTERNAL_EXTENSIONS 把它们整个关掉了。设置不在这里,在 settings 里 id 相同的那一节,跑着的才有',
      input: z.object({}),
      output: externalListingSchema,
    },
    output: {
      description: '一只扩展这次运行打印过的东西和报错,最多最后 32KB;没在跑、没打印过的是空的',
      input: z.object(extensionInput),
      output: z.object({ text: z.string() }),
    },
  },
  signals: {
    'external.changed': {
      description: '清单变了(多了少了一只、开了关了、换了新的、停掉了、密钥填了清了),重新拉 list',
      payload: z.object({}),
      recover: 'list',
    },
  },
  errors: {
    EXTERNAL_NOT_FOUND: '文件夹里没有这只扩展',
    EXTERNAL_NAME_TAKEN: '和自带的扩展重名',
    EXTERNAL_NOT_ENABLED: '这只扩展没有启用',
    EXTERNAL_SECRET_UNKNOWN: '清单没有声明这把密钥,或者它从没加载过',
    EXTERNAL_SWITCHED_OFF: '环境变量把外部扩展整个关掉了',
  },
})

export type ExternalContract = typeof externalContract
