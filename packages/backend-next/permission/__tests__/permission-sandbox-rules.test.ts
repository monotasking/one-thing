import { describe, expect, it } from 'vitest'
import { sandboxRules } from '../permission-sandbox-rules.js'
import { permissionTable } from '../permission-table.js'

describe('sandboxRules:把同一张表编成命令沙箱的规矩', () => {
  it('可写 = 表的可写;读写都禁 = 敏感区加 ~/.onething* 通配;写再禁 git 钩子与配置,读不禁它们', () => {
    const table = permissionTable({ home: '/h', platform: 'darwin', storePath: '/data/store', tmpdir: '/t', sessionId: 's1', workdir: '/w/proj', workdirHasGitDir: true, worktreeGitDirs: ['/repo/.git'] })
    const rules = sandboxRules(table)
    expect(rules.allowWrite).toEqual(table.writable)
    expect(rules.denyRead).toEqual([...table.sensitive, '/h/.onething*'])
    expect(rules.denyRead).toEqual(expect.arrayContaining(['/h/.ssh', '/data/store']))
    expect(rules.denyWrite).toEqual([...rules.denyRead, ...table.writeProtected])
    expect(rules.denyWrite).toEqual(expect.arrayContaining(['/w/proj/.git/hooks', '/w/proj/.git/config', '/repo/.git/hooks', '/repo/.git/config']))
    expect(rules.denyRead).not.toContain('/w/proj/.git/hooks')
  })
})
