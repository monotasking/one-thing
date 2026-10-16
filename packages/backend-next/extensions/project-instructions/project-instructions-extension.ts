import { defineExtension } from '@onething/backend-next/extension'

export const PROJECT_INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'] as const
export const PROJECT_INSTRUCTIONS_LIMIT_BYTES = 16 * 1024

export const projectInstructionsExtension = defineExtension({
  manifest: {
    id: 'project-instructions',
    name: '项目说明',
    version: '0.0.0',
    description: '环境块 project:工作目录根下 AGENTS.md(没有就 CLAUDE.md)的全文,封顶 16KB;文件改了块就变,换目录就换;子目录的说明文件不读。',
  },
  activate(api) {
    const blocks = new Map<string, string | null>()
    const watching = new Map<string, () => void>()
    const load = async (workdir: string): Promise<void> => {
      let text: string | null = null
      for (const name of PROJECT_INSTRUCTION_FILES) {
        text = await api.files.readText(`${workdir}/${name}`, { limitBytes: PROJECT_INSTRUCTIONS_LIMIT_BYTES })
        if (text !== null) break
      }
      blocks.set(workdir, text)
      api.environment.invalidate()
    }
    const track = (workdir: string): void => {
      if (watching.has(workdir)) return
      const stops = PROJECT_INSTRUCTION_FILES.map((name) => api.files.watch(`${workdir}/${name}`, () => { void load(workdir) }))
      watching.set(workdir, () => { for (const stop of stops) stop() })
      void load(workdir)
    }
    api.stages.transform('environment', (env) => {
      if (env.workdir === null) return {}
      track(env.workdir)
      const text = blocks.get(env.workdir)
      return text === undefined || text === null ? {} : { promptTurn: [{ key: 'project', text }] }
    })
    api.onDispose(() => { for (const stop of watching.values()) stop() })
  },
})
