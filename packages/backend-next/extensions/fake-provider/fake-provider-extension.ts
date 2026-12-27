import { defineExtension } from '@onething/backend-next/extension'
import { FakeProvider } from './fake-provider-provider.js'

export interface FakeProviderExports extends Record<string, unknown> {
  readonly provider: FakeProvider
}

export const fakeProviderExtension = defineExtension({
  manifest: {
    id: 'fake-provider',
    name: '假服务商',
    provider: true,
    version: '0.0.0',
    description: '测试与门用的服务商:按脚本吐块与工具调用,没脚本时回显最后一句;能挂起等中止、能按指令抛错。没脚本时也认两条指令(进程外的冒烟脚本靠它):用户说「!hang」就吐两个字后挂起等中止,说「!system」就把这次请求的 system 原样答出来,说「!fail <原话>」就照原话抛错,说「!stream <字数> <毫秒>」就吐一段那么多字的数字串(0123456789 循环),一次一个字、每个字之间隔那么多毫秒(按后端的时钟,中止当场停),说「!cutoff <字数>」就吐那么多字的数字串后以输出达到上限收场(finish length),说「!cutoff thinking」就只吐一段思考、一个字正文都没有就以输出达到上限收场(用量里推理 token 等于输出 token),说「!tool <工具名> <JSON 参数>」就先调一次那个工具、下一次再回显;一条消息里每行都是这样一条指令时,按行的顺序依次调这次请求工具面上有的那几只(一次请求调一只;一只都不在就调第一行的),都调完了把最后一只的结果原样答出来;同一句话转到别的会话里就能驱动那边调另几只工具。',
  },
  activate(api) {
    const provider = new FakeProvider(api.clock)
    api.providers.register(provider)
    const exports: FakeProviderExports = { provider }
    return exports
  },
})
