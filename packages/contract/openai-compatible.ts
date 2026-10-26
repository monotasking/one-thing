import { z } from 'zod'
import { defineContract } from './contract-define.js'

export const COMPATIBLE_THINKING_WIRES = ['none', 'reasoning_effort', 'enable_thinking', 'thinking_type', 'chat_template_kwargs'] as const

export const compatibleThinkingWireSchema = z.enum(COMPATIBLE_THINKING_WIRES).describe('这个端点怎么开思考:none 不发思考字段(端点的模型都当不会思考,除非设置里手写了档);reasoning_effort 是 OpenAI 的写法(关 none,低中高 low / medium / high;OpenAI、vLLM、豆包、DeepSeek、Grok 都认);enable_thinking 是千问(百炼)的写法(开 true、关 false);thinking_type 是 thinking { type: enabled | disabled }(智谱、Kimi、DeepSeek、豆包这一路);chat_template_kwargs 是自己用 vLLM / SGLang 部署 Qwen3 一类混合思考模型的写法(chat_template_kwargs.enable_thinking 开 true、关 false)。选了 none 以外的哪一种,这个端点现拉回来、设置里没写档的模型就都有档:reasoning_effort 是关 / 低 / 中 / 高四档(缺省中),另外三种是开 / 关两档(缺省开)')

export type CompatibleThinkingWire = z.infer<typeof compatibleThinkingWireSchema>

export const compatibleEndpointCardSchema = z.object({
  id: z.string(),
  name: z.string(),
  baseUrl: z.string(),
  thinkingWire: compatibleThinkingWireSchema,
  models: z.array(z.string()),
  problem: z.string().nullable(),
})

export type CompatibleEndpointCard = z.infer<typeof compatibleEndpointCardSchema>

const spaceIdInput = z.string().min(1).optional()

export const openaiCompatibleContract = defineContract('openaiCompatible', '用户自己配的 OpenAI Chat 兼容端点(扩展 openai-compatible 的):设置 openai-compatible.endpoints 按空间分,每个空间里每条端点登记成一家服务商,服务商 id = 端点 id;条目有问题的跳过、不挡别的。端点只要名字和地址:钥匙进凭证池(credentials add providerId=<端点 id>),模型列表有钥匙时从 GET <地址>/models 自动拉(看 models.list,换钥匙、换地址时重拉,modelList refresh 手动重拉;要装着 model-list 扩展),设置里手写的模型只当资料表用。add / update / remove 改的是 spaceId 那个空间(不给是 default)的这一节设置。', {
  commands: {
    add: {
      description: '加一条端点:名字(去掉首尾空白后不能是空的,NAME_EMPTY)与地址(http 或 https 网址,收尾的斜杠去掉,BASE_URL_INVALID),可选思考怎么开(thinkingWire,不给是 none);id 由后端生成(custom- 加 8 位十六进制)。答它的卡片;接着往凭证池里加这个 id 的钥匙,模型列表就自己拉回来',
      input: z.object({ name: z.string(), baseUrl: z.string(), thinkingWire: compatibleThinkingWireSchema.optional(), spaceId: spaceIdInput }),
      output: compatibleEndpointCardSchema,
    },
    update: {
      description: '改一条端点的名字、地址或思考怎么开(给哪格改哪格,规矩同 add);改了地址这一家用新地址重建、重拉模型列表,改了思考怎么开这一家重建、模型的档跟着换。答改完的卡片;这个空间里没有这一条答 ENDPOINT_NOT_FOUND',
      input: z.object({ id: z.string().min(1), name: z.string().optional(), baseUrl: z.string().optional(), thinkingWire: compatibleThinkingWireSchema.optional(), spaceId: spaceIdInput }),
      output: compatibleEndpointCardSchema,
    },
    remove: {
      description: '删一条端点(这一家随之注销);凭证池里这个 id 的钥匙不动,要删用 credentials remove。没有这一条答 ENDPOINT_NOT_FOUND',
      input: z.object({ id: z.string().min(1), spaceId: spaceIdInput }),
      output: z.object({ id: z.string() }),
    },
  },
  queries: {
    endpoints: {
      description: 'spaceId 那个空间(不给是 default)每条端点的卡片,按设置里的顺序:id、名字、baseUrl、思考怎么开、设置里手写的模型 id(多半是空的,真列表看 models.list)、问题(id 不合规矩、baseUrl 不是 http(s) 网址、id 与前面一条重复、模型 id 重复、缺省思考档位不在 levels 里、登记不上(多半是 id 已被别的服务商占了);几条问题用分号连成一句,没有问题为 null);有问题的端点没有登记',
      input: z.object({ spaceId: spaceIdInput }),
      output: z.object({ endpoints: z.array(compatibleEndpointCardSchema) }),
    },
  },
  signals: {},
  errors: {
    SPACE_NOT_FOUND: '空间清单里没有这个空间,或它正在删',
    ENDPOINT_NOT_FOUND: '这个空间里没有这一条端点',
    NAME_EMPTY: '端点的名字去掉首尾空白后是空的',
    BASE_URL_INVALID: '端点地址要是 http 或 https 网址',
  },
})

export type OpenaiCompatibleContract = typeof openaiCompatibleContract
