import { defineExtension } from '@onething/backend-next/extension'
import { chatGPTHostId } from './chatgpt-host-id.js'
import { CHATGPT_PROVIDER_ID, ChatGPTPlanProvider } from './chatgpt-provider.js'
import { ChatGPTSignIn } from './chatgpt-sign-in.js'

export const chatgptExtension = defineExtension({
  manifest: {
    id: 'chatgpt',
    name: 'ChatGPT 订阅',
    provider: true,
    family: 'openai',
    version: '0.0.0',
    description: '用 ChatGPT Plus / Pro 等订阅的额度聊天,走 OpenAI 2026-09-29 推出的官方第三方登录 Sign in with ChatGPT(开源与本机应用那一路)。登录:onething-next login chatgpt,系统浏览器打开 auth.openai.com,第一次登录时给 onething 登记一个应用(名字缺省 onething,可以改)并勾选「允许使用 ChatGPT 订阅额度」,没勾上的登录不算数;回调落在 http://127.0.0.1:1455/auth/callback(1455 被占就换一个端口)。登录得到的令牌进凭证池(一条 oauth 凭证,记账号邮箱与 ChatGPT 签发的 client id),访问令牌一小时到期,快到期时自动刷新,刷新令牌每次轮换;以后重新登录(--account <凭证 id>)沿用同一个 client id。这台机器的主机标识(urn:uuid,第一次激活时生成)存在扩展自己的存储里,不进凭证池、不进凭证导出包。聊天走公开的 Responses API(POST https://api.openai.com/v1/responses,地址钉死,令牌只发给 OpenAI),store 恒为 false、stream 恒为 true,不重试(429 就是额度用完了);文档列为不支持的请求字段(temperature、max_output_tokens、metadata、previous_response_id 等十六项)一律不发,工具全部放进名为 onething 的 namespace。用量:Plus 的 5 小时额度与所有用 ChatGPT 登录的应用共用,Pro 没有 5 小时上限;用了多少、给每个应用设上限都在 https://chatgpt.com/settings/usage 看与改;额度用完会答一句并指去那里,不会悄悄换成按量付费。与按 API 钥匙计费的 openai 是两家服务商(界面上归 openai 那一家,清单的 family 这么声明):这里单价都记 0(订阅不按 token 计费)。模型四只(gpt-6.1-sol、gpt-6-astra、gpt-6-sol、gpt-6-luna),依据 2026-10-19 的 learn.chatgpt.com/docs/models(用 ChatGPT 登录可选的型号;Free 与 Go 只有 gpt-6-luna,能用哪只以账号为准)与 developers.openai.com/api/docs/models 各型号页(上下文 105 万、输出上限 12.8 万、读图片与 PDF);思考走 reasoning.effort:gpt-6.1-sol 与 gpt-6-astra 关不掉(选关按 low 发),gpt-6-sol 与 gpt-6-luna 关发 effort none;没选档位时只发 reasoning { summary: auto } 把想的内容要回来、不定 effort;现拉回来、资料表里没有的型号按 CHATGPT_THINKING_RULES 认档(codex、gpt-5 一代、gpt-6 起关不掉,gpt-5.1 到 5.4 能关缺省不想,5.5 起能关缺省中档,-chat / -instant 不思考);档名原样发,gpt-6 起与 5.6 起到 max。模型列表(10-25 起):上面那张表是资料表;按账号拉回来的型号单价一律记 0(订阅额度内,models.dev 里 openai 那一份的按量单价不盖过来,档位、上下文照样从 models.dev 补);登录着时核心用登录令牌按账号 GET https://api.openai.com/v1/models 现拉,与资料表合并,按 CHATGPT_NOT_FOR_CHAT 滤掉非对话模型;接口不收订阅令牌时退回资料表。订阅登录走官方地址,服务地址不能换。',
    storage: { kinds: ['truth'] },
  },
  async activate(api) {
    const hostId = await chatGPTHostId(api.storage)
    api.providers.registerWithOAuth({ providerId: CHATGPT_PROVIDER_ID, flow: new ChatGPTSignIn(hostId, api.clock), create: (access) => new ChatGPTPlanProvider(access) })
  },
})
