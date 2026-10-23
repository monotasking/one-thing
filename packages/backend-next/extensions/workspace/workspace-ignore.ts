import path from 'node:path'
import ignore, { type Ignore } from 'ignore'
import type { FileAccess } from '@onething/backend-next/extension'
import type { GitRepo } from './workspace-git.js'

interface IgnoreLayer {
  readonly base: string
  readonly rules: Ignore
}

const IGNORE_CASE = process.platform === 'darwin' || process.platform === 'win32'

const toPosix = (file: string): string => file.split(path.sep).join('/')

export class IgnoreRules {
  private constructor(private readonly layers: readonly IgnoreLayer[]) {}

  static readonly none = new IgnoreRules([])

  static async above(files: FileAccess, root: string, repo: GitRepo | null): Promise<IgnoreRules> {
    if (repo === null) return IgnoreRules.none
    let rules = IgnoreRules.none.with(repo.root, await files.readText(path.join(repo.commonDir, 'info', 'exclude')))
    const between = path.relative(repo.root, root).split(path.sep).filter((part) => part !== '')
    for (let depth = 0; depth < between.length; depth++) {
      const dir = path.join(repo.root, ...between.slice(0, depth))
      rules = rules.with(dir, await files.readText(path.join(dir, '.gitignore')))
    }
    return rules
  }

  with(base: string, text: string | null): IgnoreRules {
    if (text === null || text.trim() === '') return this
    return new IgnoreRules([...this.layers, { base, rules: ignore({ ignorecase: IGNORE_CASE }).add(text) }])
  }

  ignores(file: string, isDirectory: boolean): boolean {
    for (let index = this.layers.length - 1; index >= 0; index--) {
      const { base, rules } = this.layers[index]
      const relative = toPosix(path.relative(base, file))
      if (relative === '' || relative.startsWith('../')) continue
      const verdict = rules.test(isDirectory ? `${relative}/` : relative)
      if (verdict.ignored) return true
      if (verdict.unignored) return false
    }
    return false
  }
}
