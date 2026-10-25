import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const providerOptionRowSchema = z.object({
  providerId: z.string(),
  enabled: z.boolean(),
  baseUrl: z.object({ value: z.string().nullable(), fallback: z.string() }).nullable(),
})

export type ProviderOptionRow = z.infer<typeof providerOptionRowSchema>

const spaceIdInput = z.string().min(1).optional()

export const providerOptionsContract = defineContract('providerOptions', '每个空间里每家服务商的两个选项(扩展 provider-options 的,记在设置 provider-options 一节,按空间分,每个空间一份,只记用户动过的那几家):启用 / 停用,与服务地址(中转站)。停用了的那一家在这个空间的 models.list 缺省不列、用它的请求一律拒(轮收场成 failed,错误名 ProviderDisabledError,一句人话说是哪一家停用了、怎么办)、不再去拉它的模型列表,别的空间不受影响。服务地址只给用 API 钥匙接的内置服务商:留空用官方地址;填了这一家就用新地址重建、重拉模型列表;订阅登录的走官方地址,自配端点的地址是它自己那一节设置里的(openaiCompatible.update)。命令与查询的 spaceId 不给是 default。', {
  commands: {
    setEnabled: {
      description: '在这个空间里启用或停用一家服务商:停用记 enabled false,启用就删掉那一格;改了发 settings.changed(id provider-options,带 spaceId)。答改完的那一行;这个空间里没登记这一家答 PROVIDER_NOT_FOUND',
      input: z.object({ providerId: z.string().min(1), enabled: z.boolean(), spaceId: spaceIdInput }),
      output: providerOptionRowSchema,
    },
    setBaseUrl: {
      description: '在这个空间里给一家服务商换服务地址:http 或 https 网址,收尾的斜杠去掉(不是网址答 BASE_URL_INVALID);null 或空串删掉那一格、回到官方地址(那一行的 baseUrl.fallback)。只有 baseUrl 不为 null 的那几家能换,别的答 BASE_URL_FIXED;这个空间里没登记这一家答 PROVIDER_NOT_FOUND。改了发 settings.changed,这一家用新地址重建、重拉模型列表。答改完的那一行',
      input: z.object({ providerId: z.string().min(1), baseUrl: z.string().nullable(), spaceId: spaceIdInput }),
      output: providerOptionRowSchema,
    },
  },
  queries: {
    list: {
      description: '这个空间里每一家登记着的服务商(含停用了的)的两个选项:enabled;baseUrl 能换服务地址的那几家是 { value: 设置里填的地址,没填是 null; fallback: 官方地址 },不能换的是 null',
      input: z.object({ spaceId: spaceIdInput }),
      output: z.object({ providers: z.array(providerOptionRowSchema) }),
    },
  },
  signals: {},
  errors: {
    PROVIDER_NOT_FOUND: '这个空间里没有登记这家服务商',
    BASE_URL_INVALID: '服务地址要是 http 或 https 网址',
    BASE_URL_FIXED: '这一家的服务地址不能在这里换:订阅登录的走官方地址,自配端点改 openaiCompatible.update',
    SPACE_NOT_FOUND: '空间清单里没有这个空间,或它正在删',
  },
})

export type ProviderOptionsContract = typeof providerOptionsContract
