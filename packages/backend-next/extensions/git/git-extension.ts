import { ownWorkdir } from '@onething/contract/session-fold'
import { gitContract } from '@onething/contract/git'
import { defineExtension, type ExtensionApi, type ExtensionDefinition } from '@onething/backend-next/extension'
import { locateGit, systemGitIO, type GitLocation } from './git-locate.js'
import type { SensitiveCheck } from './git-lines.js'
import { gitRoutes } from './git-routes.js'
import { GitTool } from './git-run.js'
import { GitStatuses } from './git-status.js'

export interface GitExtensionOptions {
  readonly locate?: (api: ExtensionApi) => Promise<GitLocation>
}

export function createGitExtension(options: GitExtensionOptions = {}): ExtensionDefinition {
  return defineExtension({
    manifest: {
      id: 'git',
      name: 'git',
      version: '0.0.0',
      description: 'git(说明在 git.md):契约 git 的 status / diff / original / originalBytes,提交历史 log / authors / commit / changes / patch,分支与标签 refs,两件写操作 switchBranch / createBranch(和终端里的 git switch 一样,会跑仓库的钩子)。会话工作目录所在仓库的 status(和 git status --porcelain=v2 -uall 一条对一条)、一个文件的 diff(结构化 hunk,没跟踪的当整个新加)、某一版的全文或原样字节(HEAD、暂存区或某个提交那一版)。调系统装的 git:按 PATH 找(macOS 另找 /opt/homebrew/bin、/usr/local/bin),碰到 /usr/bin/git 这个占位程序就先问 xcode-select -p,有开发者工具就直接用里面那个 git,没有就答 GIT_UNAVAILABLE,绝不弹安装框。查询跑 git 一律 GIT_OPTIONAL_LOCKS=0 与 diff.autoRefreshIndex=false(不写索引)、字面路径、core.fsmonitor 关、diff 不走外部 diff 与 textconv,经核心的 api.process.run 收齐字节。status 每一轮结束(这个会话的工作目录)在后台刷一次,连同分支标签和上一次不一样就发 git.changed;refresh 手动刷;不监听文件。status 每条带两侧的增删行数(git diff --cached --numstat 与 git diff --numstat,二进制标 binary),没跟踪的文件按 git 对新文件的习惯在 JS 里数(整个文件算新加、前 8000 字节有 0 字节算二进制、符号链接 1 行;一次最多读 32MB,敏感区里的不打开),外加两侧各自的合计 lineTotals;git diff 不认 GIT_OPTIONAL_LOCKS,所以另带 diff.autoRefreshIndex=false,工作区那一侧的 diff 与 numstat 也不写回索引。',
    },
    activate(api) {
      const locate = options.locate ?? ((current: ExtensionApi) => locateGit(systemGitIO(current)))
      const tool = new GitTool(api, (command, args, runOptions) => api.process.run(command, args, runOptions), () => locate(api))
      const sensitive = async (): Promise<SensitiveCheck> => { const areas = await api.permissions.sensitiveAreas(); return (realPath) => areas.covers(realPath) }
      const statuses = new GitStatuses(tool, () => api.clock.now(), sensitive, (sessionId, status) => api.signals.emit('git.changed', { sessionId, root: status.root }))
      api.stages.observe('settle', async (_settle, ctx) => {
        const workdir = ownWorkdir((await api.sessions.get(ctx.sessionId)).meta)
        if (workdir === null) return
        statuses.refresh(ctx.sessionId, workdir).catch((err: unknown) => { api.log.debug('git status refresh skipped', { sessionId: ctx.sessionId, err }) })
      })
      api.http.mount(gitRoutes(api, tool, statuses, sensitive), [gitContract])
    },
  })
}

export const gitExtension = createGitExtension()
