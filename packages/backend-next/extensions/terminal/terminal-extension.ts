import { defineExtension } from '@onething/backend-next/extension'
import { terminalContract } from '@onething/contract/terminal'
import { TerminalRegistry } from './terminal-registry.js'
import { terminalRoutes } from './terminal-routes.js'

export const terminalExtension = defineExtension({
  manifest: {
    id: 'terminal',
    name: '终端',
    version: '0.0.0',
    description: '用户自己用的终端(U47 A-4,说明在 terminal.md):契约 terminal 的 open / write / resize / close / list / replay。open 在给的绝对路径(缺省家目录)里经 api.process.pty 起用户的登录 shell($SHELL -l,没设时 macOS /bin/zsh、别处 /bin/bash;环境 = 后端进程的环境去掉拉起后端时加的 ELECTRON_RUN_AS_NODE 与 ONETHING_NEXT_*,TERM=xterm-256color、COLORTERM=truecolor,不带 bash 工具的 PAGER / GIT_PAGER),缺省 80 × 24;原始输出经核心的 SignalBatch 约 16ms 一批发 terminal.output { terminalId, seq, text },同一批记进这个终端的回放环(最近约 1M 个 UTF-16 字符,整批丢最旧的、最新一批总留着),replay 按 afterSeq 补齐,丢过的答 dropped { fromSeq, toSeq };开、退出、关掉各发 terminal.opened / exited / closed,退出前先把攒着的输出发完。不出权限卡、不按空间分、不跟会话走;close 或后端退出才结束(SIGHUP 给 shell 的进程组 → 宽限 → 整组 SIGKILL,核心 Processes 做,进程组记进进程组表、后端崩了下次启动收掉),界面断开不结束;流控不做。',
  },
  activate(api) {
    const terminals = new TerminalRegistry(api)
    api.http.mount(terminalRoutes(terminals), [terminalContract])
    api.onDispose(() => terminals.closeAll())
  },
})
