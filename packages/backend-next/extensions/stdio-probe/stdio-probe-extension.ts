import { defineExtension, type ChildHandle } from '@onething/backend-next/extension'

export interface StdioProbeExports extends Record<string, unknown> {
  readonly pid: number | null
  ask(text: string): Promise<string>
}

const ECHO_SCRIPT = 'process.stdin.on("data", (d) => process.stdout.write("echo:" + d))'

export const stdioProbeExtension = defineExtension({
  manifest: {
    id: 'stdio-probe',
    name: '演练:stdio 子进程',
    version: '0.0.0',
    description: '试车题 T13:扩展拥有一个假的 stdio 子进程(node 回显),激活时经 api.process.spawn 起、停用时宿主收;exports.ask 写一行等回显。不进内置名册,只给测试与成绩表用。',
  },
  activate(api) {
    const child: ChildHandle = api.process.spawn(process.execPath, ['-e', ECHO_SCRIPT])
    const exports: StdioProbeExports = {
      pid: child.pid,
      ask: (text) => new Promise<string>((resolve) => {
        const off = child.onLine((line) => { off(); resolve(line) })
        child.write(`${text}\n`)
      }),
    }
    return exports
  },
})
