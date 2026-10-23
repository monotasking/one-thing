import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const compatibleEndpointCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  baseUrl: z.string(),
  models: z.array(z.string()),
  problem: z.string().nullable(),
})

export type CompatibleEndpointCard = z.infer<typeof compatibleEndpointCardSchema>

export const openaiCompatibleContract = defineContract('openaiCompatible', '用户自己配的 OpenAI Chat 兼容端点(扩展 openai-compatible 的):设置 openai-compatible.endpoints 按空间分,每个空间里每条端点登记成一家服务商,服务商 id = 端点 id;条目有问题的跳过、不挡别的。', {
  commands: {},
  queries: {
    endpoints: {
      description: 'spaceId 那个空间(不给是 default)每条端点的卡片,按设置里的顺序:id、名字、baseUrl、模型 id 表、问题(id 不合规矩、baseUrl 不是 http(s) 网址、没有模型、id 与前面一条重复、模型 id 重复、缺省思考档位不在 levels 里、登记不上(多半是 id 已被别的服务商占了);几条问题用分号连成一句,没有问题为 null);有问题的端点没有登记',
      input: z.object({ spaceId: z.string().min(1).optional() }),
      output: z.object({ endpoints: z.array(compatibleEndpointCardSchema) }),
    },
  },
  signals: {},
  errors: {
    SPACE_NOT_FOUND: '空间清单里没有这个空间,或它正在删',
  },
})

export type OpenaiCompatibleContract = typeof openaiCompatibleContract
