import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const MODEL_LIST_PROBLEMS = ['no-credentials', 'rejected', 'unreachable', 'failed', 'empty', 'unsupported'] as const

export const modelListRowSchema = z.object({
  providerId: z.string(),
  source: z.enum(['vendor', 'catalog']),
  fetchedAt: z.number().nullable(),
  refreshing: z.boolean(),
  problem: z.enum(MODEL_LIST_PROBLEMS).nullable(),
  httpStatus: z.number().nullable(),
})

export type ModelListRow = z.infer<typeof modelListRowSchema>
export type ModelListProblem = (typeof MODEL_LIST_PROBLEMS)[number]

const spaceIdInput = z.string().min(1).optional()

export const modelListContract = defineContract('modelList', '每家服务商的模型列表从厂商那边现拉(扩展 model-list 的):一个空间里一家服务商有钥匙(或登录着)、启用着时,用那个空间的钥匙去这一家的模型列表接口拉(各家怎么拉由服务商实例自己说:OpenAI 兼容的 GET <服务地址>/models、Anthropic 的 GET /v1/models、Gemini 的 GET /v1beta/models、ChatGPT 订阅按账号 GET https://api.openai.com/v1/models),按那家声明的 id 规则滤掉嵌入、语音、生图这类不是对话的,再与那家扩展写死的资料表合并:资料表里有的用表里的思考档与收不收图,上下文、输出上限、单价厂商给了就用它给的;表里没有的照样列出、能用,厂商也没给的那几格用稳妥的缺省值(上下文 128000、输出 8192、单价 0、不发思考参数、只收文字),models.list 的模型卡 estimated 列出是哪几格。拉回来的按空间缓存在这只扩展的派生存储里,下次起来同一把钥匙、同一个地址直接用;换了钥匙或地址就重拉,refresh 手动重拉;拉不到(没钥匙、连不上、厂商答错、滤完一个不剩、这家没有列表接口)就退回资料表(换钥匙之前拉到过的照旧用上次那份),不报错,status 说是哪一种。', {
  commands: {
    refresh: {
      description: '重拉 spaceId 那个空间(不给是 default)的模型列表:给 providerId 只拉那一家,不给拉这个空间里全部启用着的;等拉完(每家最多 20 秒)再答,答这个空间每一家的状态(同 status)。拉不到不报错,看那一行的 problem;这个空间里没登记这一家答 PROVIDER_NOT_FOUND',
      input: z.object({ providerId: z.string().min(1).optional(), spaceId: spaceIdInput }),
      output: z.object({ providers: z.array(modelListRowSchema) }),
    },
    recheck: {
      description: '界面打开模型选择器或一家的设置页时调:只重读那些模型由用户自己装、自己删的服务商(本机的 Ollama、LM Studio),别家不动、不出网;给 providerId 只看那一家,不给看这个空间里全部启用着的;读的时候不标 refreshing,读完才换成新的一份,读不到留着上一份、原因看那一行的 problem;答这个空间每一家的状态(同 status)。ONETHING_NEXT_MODEL_LISTS=off 时什么都不读',
      input: z.object({ providerId: z.string().min(1).optional(), spaceId: spaceIdInput }),
      output: z.object({ providers: z.array(modelListRowSchema) }),
    },
  },
  queries: {
    status: {
      description: 'spaceId 那个空间(不给是 default)里每一家服务商(含停用了的)的模型列表从哪来:source 是 vendor(从厂商接口拉的)或 catalog(资料表);fetchedAt 上一次拉到的时刻;refreshing 正在拉;problem 拉不到的原因 —— no-credentials 没钥匙或没登录、rejected 厂商拒了这把钥匙(401 / 403)、unreachable 连不上或超时、failed 厂商答了错(httpStatus 是状态码)、empty 拉回来滤完没有对话模型、unsupported 这一家没有列表接口;拉成了是 null',
      input: z.object({ spaceId: spaceIdInput }),
      output: z.object({ providers: z.array(modelListRowSchema) }),
    },
  },
  signals: {
    'model-list.changed': { description: '一个空间里一家服务商的模型列表或拉取状态变了(开始拉、拉完、拉不到);重读 models.list 与 status', payload: z.object({ spaceId: z.string(), providerId: z.string() }), recover: 'status' },
  },
  errors: {
    PROVIDER_NOT_FOUND: '这个空间里没有登记这家服务商',
    SPACE_NOT_FOUND: '空间清单里没有这个空间,或它正在删',
  },
})

export type ModelListContract = typeof modelListContract
