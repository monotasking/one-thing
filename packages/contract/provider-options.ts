import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const providerOptionRowSchema = z.object({
  providerId: z.string(),
  enabled: z.boolean(),
  listed: z.boolean().nullable(),
  baseUrl: z.object({ value: z.string().nullable(), fallback: z.string() }).nullable(),
  configured: z.boolean(),
  ready: z.boolean(),
  models: z.array(z.string()),
  defaultModel: z.string().nullable(),
})

export type ProviderOptionRow = z.infer<typeof providerOptionRowSchema>

const spaceIdInput = z.string().min(1).optional()

export const providerOptionsContract = defineContract('providerOptions', '每个空间里每家服务商的选项(扩展 provider-options 的,记在设置 provider-options 一节,按空间分,每个空间一份,只记用户动过的那几家):启用 / 停用(没拨过时:配好了的是开,没配的与不用钥匙的是关)、服务地址(中转站)、在选择器里露面的模型与这一家的默认模型。露面的模型只管界面的模型选择器列什么,不拦请求:没勾的模型照旧在 models.list 里、照旧能用。停用了的那一家在这个空间的 models.list 缺省不列、用它的请求一律拒(轮收场成 failed,错误名 ProviderDisabledError,一句人话说是哪一家停用了、怎么办)、不再去拉它的模型列表,别的空间不受影响。服务地址只给用 API 钥匙接的内置服务商:留空用官方地址;填了这一家就用新地址重建、重拉模型列表;订阅登录的走官方地址,自配端点的地址是它自己那一节设置里的(openaiCompatible.update)。命令与查询的 spaceId 不给是 default。', {
  commands: {
    setEnabled: {
      description: '在这个空间里启用或停用一家服务商:停用记 enabled false;启用时配好了的删掉那一格,没配的与不用钥匙的记 true;拨过就算添加过(listed 记 true,停用一家已移除的不算);改了发 settings.changed(id provider-options,带 spaceId)。答改完的那一行;这个空间里没登记这一家答 PROVIDER_NOT_FOUND',
      input: z.object({ providerId: z.string().min(1), enabled: z.boolean(), spaceId: spaceIdInput }),
      output: providerOptionRowSchema,
    },
    setListed: {
      description: '在这个空间里把一家服务商留在设置左栏的列表里,或从列表里移除。true 只记添加过,开关不动;false 记移除、同时停用,钥匙、登录、服务地址与勾过的模型都留着,再 setEnabled true 就原样回来。改了发 settings.changed。答改完的那一行;这个空间里没登记这一家答 PROVIDER_NOT_FOUND',
      input: z.object({ providerId: z.string().min(1), listed: z.boolean(), spaceId: spaceIdInput }),
      output: providerOptionRowSchema,
    },
    setBaseUrl: {
      description: '在这个空间里给一家服务商换服务地址:http 或 https 网址,收尾的斜杠去掉(不是网址答 BASE_URL_INVALID);null 或空串删掉那一格、回到官方地址(那一行的 baseUrl.fallback)。只有 baseUrl 不为 null 的那几家能换,别的答 BASE_URL_FIXED;这个空间里没登记这一家答 PROVIDER_NOT_FOUND。改了发 settings.changed,这一家用新地址重建、重拉模型列表。答改完的那一行',
      input: z.object({ providerId: z.string().min(1), baseUrl: z.string().nullable(), spaceId: spaceIdInput }),
      output: providerOptionRowSchema,
    },
    setModelShown: {
      description: '在这个空间里勾上或去掉这一家的一个模型(勾上的才在模型选择器里露面)。去掉的正好是默认模型时,默认换成剩下的里面排最前的;最后一个不能去掉(LAST_MODEL,整家不用就 setEnabled false)。目录里没有这个模型答 MODEL_NOT_FOUND。改了发 settings.changed。答改完的那一行',
      input: z.object({ providerId: z.string().min(1), modelId: z.string().min(1), shown: z.boolean(), spaceId: spaceIdInput }),
      output: providerOptionRowSchema,
    },
    setDefaultModel: {
      description: '在这个空间里定这一家的默认模型,没勾的顺带勾上。目录里没有这个模型答 MODEL_NOT_FOUND。改了发 settings.changed。答改完的那一行',
      input: z.object({ providerId: z.string().min(1), modelId: z.string().min(1), spaceId: spaceIdInput }),
      output: providerOptionRowSchema,
    },
  },
  queries: {
    list: {
      description: '这个空间里每一家登记着的服务商(含停用了的)的选项:enabled;listed 是用户添加过(true)、移除了(false)、还没动过(null,界面看它开没开、有没有钥匙来定列不列);baseUrl 能换服务地址的那几家是 { value: 设置里填的地址,没填是 null; fallback: 官方地址 },不能换的是 null;configured 是配过:有没停用的钥匙(凭证池或环境变量)、登录着、自配端点,或不用钥匙而用户打开了的(凭证锁着、读不出来时当配过);ready 是启用着、不缺钥匙、也有模型;models 是勾上的模型(用户没动过时:这一家不超过 20 个模型就全勾,更多就只勾资料表里的那几个),defaultModel 是默认模型(没定过就是勾上的里面排最前的,一个模型都没有是 null)',
      input: z.object({ spaceId: spaceIdInput }),
      output: z.object({ providers: z.array(providerOptionRowSchema) }),
    },
  },
  signals: {},
  errors: {
    PROVIDER_NOT_FOUND: '这个空间里没有登记这家服务商',
    BASE_URL_INVALID: '服务地址要是 http 或 https 网址',
    BASE_URL_FIXED: '这一家的服务地址不能在这里换:订阅登录的走官方地址,自配端点改 openaiCompatible.update',
    MODEL_NOT_FOUND: '这一家的模型目录里没有这个模型',
    LAST_MODEL: '至少要留一个模型',
    SPACE_NOT_FOUND: '空间清单里没有这个空间,或它正在删',
  },
})

export type ProviderOptionsContract = typeof providerOptionsContract
