import { describe, expect, it } from 'vitest'
import { canRead, canWrite, permissionTable, sessionTempDir, type PermissionTableInput } from '../permission-table.js'

const input = (patch: Partial<PermissionTableInput> = {}): PermissionTableInput => ({
  home: '/h', platform: 'darwin', storePath: '/data/store', tmpdir: '/t', sessionId: 's1', workdir: '/w/proj', workdirHasGitDir: true, worktreeGitDirs: [], ...patch,
})

describe('permissionTable:零 IO 的那一半', () => {
  it('能读 = 敏感区以外的全部:家目录里的钥匙、云凭证、本后端的 store 与任何 ~/.onething* 不能读;~/.npmrc 能读;名字只是前缀相同的兄弟不算敏感', () => {
    const table = permissionTable(input())
    for (const file of ['/h/notes.txt', '/h/.npmrc', '/h/.sshx/a', '/w/proj/a.ts', '/etc/hosts', '/h/.config/other/x']) expect(canRead(table, file), file).toBe(true)
    for (const file of [
      '/h/.ssh', '/h/.ssh/id_rsa', '/h/.gnupg/pubring.kbx', '/h/.aws/credentials', '/h/.azure/x', '/h/.config/gcloud/creds.json', '/h/.kube/config',
      '/h/.docker/config.json', '/h/.netrc', '/h/.git-credentials', '/data/store/settings.json', '/h/.onething/x', '/h/.onething-next/sessions/a', '/h/.onethingfoo',
    ]) expect(canRead(table, file), file).toBe(false)
    expect(canRead(table, '/h/.docker/other.json')).toBe(true)
  })

  it('按平台各一份:macOS 的钥匙串、浏览器资料、Cookies、信息与邮件不能读;Linux 换成 ~/.config/google-chrome、~/.mozilla 这类', () => {
    const darwin = permissionTable(input({ platform: 'darwin' }))
    const linux = permissionTable(input({ platform: 'linux' }))
    const macFiles = ['/h/Library/Keychains/login.keychain-db', '/h/Library/Application Support/Google/Chrome/Default/Cookies', '/h/Library/Application Support/Firefox/Profiles/x', '/h/Library/Cookies/Cookies.binarycookies', '/h/Library/Messages/chat.db', '/h/Library/Mail/V10/x']
    const linuxFiles = ['/h/.config/google-chrome/Default/Cookies', '/h/.mozilla/firefox/x/cookies.sqlite']
    for (const file of macFiles) expect([canRead(darwin, file), canRead(linux, file)], file).toEqual([false, true])
    for (const file of linuxFiles) expect([canRead(darwin, file), canRead(linux, file)], file).toEqual([true, false])
    expect(canRead(permissionTable(input({ platform: 'win32' })), '/h/.ssh/id_rsa')).toBe(false)
  })

  it('能写 = 工作目录、本会话临时目录、工具缓存、worktree 的 git 目录;别的会话的临时目录、整个临时目录、兄弟目录都不行', () => {
    const table = permissionTable(input({ worktreeGitDirs: ['/repo/.git/worktrees/proj', '/repo/.git'] }))
    for (const file of [
      '/w/proj', '/w/proj/src/a.ts', '/t/onething-sandbox/s1/x', '/h/.npm/_cacache/x', '/h/.bun/install/cache/x', '/h/.cache/pip/x', '/h/Library/Caches/x',
      '/h/.cargo/registry/x', '/h/go/pkg/mod/x', '/repo/.git/objects/ab/cd', '/repo/.git/worktrees/proj/HEAD',
    ]) expect(canWrite(table, file), file).toBe(true)
    for (const file of ['/w/proj-b/a', '/w/other', '/t/onething-sandbox/s2/x', '/t/x', '/h/notes.txt', '/h/.bun/bin/x', '/repo/src/a.ts', '/data/store/x']) expect(canWrite(table, file), file).toBe(false)
    expect(sessionTempDir('/t', 's1')).toBe('/t/onething-sandbox/s1')
  })

  it('可写区域里的 git 钩子与配置仍不能写:工作目录的 .git/hooks、.git/config、.git/config.worktree,worktree 的 git 目录与共同 git 目录下的同名项;.git 里别的东西照写,config.lock 这类兄弟不算;能读不受影响;工作目录的 .git 不是目录(不是仓库,或 worktree 里那个指路文件)时不列它,免得 Linux 的沙箱为不存在的路径留占位', () => {
    const table = permissionTable(input({ worktreeGitDirs: ['/repo/.git/worktrees/proj', '/repo/.git'] }))
    for (const file of [
      '/w/proj/.git/hooks', '/w/proj/.git/hooks/pre-commit', '/w/proj/.git/config', '/w/proj/.git/config.worktree',
      '/repo/.git/hooks/post-checkout', '/repo/.git/config', '/repo/.git/worktrees/proj/config.worktree', '/repo/.git/worktrees/proj/hooks/x',
    ]) expect([canWrite(table, file), canRead(table, file)], file).toEqual([false, true])
    for (const file of ['/w/proj/.git/objects/ab/cd', '/w/proj/.git/config.lock', '/w/proj/.git/HEAD', '/w/proj/hooks/x', '/repo/.git/objects/ab/cd']) expect(canWrite(table, file), file).toBe(true)
    expect(permissionTable(input({ workdir: null })).writeProtected).toEqual([])
    expect(permissionTable(input({ workdirHasGitDir: false })).writeProtected).toEqual([])
  })

  it('敏感区压过可写:工作目录就是家目录时,~/.ssh 仍不能写、也不能读;没有工作目录的会话只有临时目录与缓存可写', () => {
    const atHome = permissionTable(input({ workdir: '/h' }))
    expect([canWrite(atHome, '/h/a.txt'), canWrite(atHome, '/h/.ssh/authorized_keys'), canRead(atHome, '/h/.ssh/authorized_keys')]).toEqual([true, false, false])
    const chat = permissionTable(input({ workdir: null }))
    expect([canWrite(chat, '/w/proj/a'), canWrite(chat, '/t/onething-sandbox/s1/a'), canWrite(chat, '/h/.cache/a')]).toEqual([false, true, true])
  })
})
