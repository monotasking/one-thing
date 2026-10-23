import { describe, expect, it } from 'vitest'
import { locateGit, type GitLocateIO } from '../git-locate.js'

function io(platform: NodeJS.Platform, pathEnv: string, files: Readonly<Record<string, string>>, developer: string | null): GitLocateIO & { readonly asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    platform,
    pathEnv,
    realpath: async (file) => files[file] ?? null,
    developerDir: async () => { asked.push('xcode-select -p'); return developer },
  }
}

describe('找能用的 git', () => {
  it('按 PATH 的顺序找,解开链接答真路径', async () => {
    const found = await locateGit(io('linux', '/a:/b', { '/b/git': '/opt/git/bin/git' }, null))
    expect(found).toEqual({ found: true, git: '/opt/git/bin/git' })
  })

  it('macOS 上碰到 /usr/bin/git 占位程序:问 xcode-select -p,有开发者工具就直接用里面的 git(不经占位程序)', async () => {
    const probe = io('darwin', '/usr/bin', { '/usr/bin/git': '/usr/bin/git', '/Library/Developer/CommandLineTools/usr/bin/git': '/Library/Developer/CommandLineTools/usr/bin/git' }, '/Library/Developer/CommandLineTools')
    expect(await locateGit(probe)).toEqual({ found: true, git: '/Library/Developer/CommandLineTools/usr/bin/git' })
    expect(probe.asked).toEqual(['xcode-select -p'])
  })

  it('macOS 上只有占位程序、没装开发者工具:答没有能用的 git、说清为什么,绝不答 /usr/bin/git', async () => {
    const probe = io('darwin', '/usr/bin:/bin', { '/usr/bin/git': '/usr/bin/git' }, null)
    const found = await locateGit(probe)
    expect(found.found).toBe(false)
    expect(found.found ? '' : found.reason).toMatch(/占位程序/)
    const brokenDeveloperDir = io('darwin', '/usr/bin', { '/usr/bin/git': '/usr/bin/git' }, '/Applications/Xcode.app/Contents/Developer')
    expect((await locateGit(brokenDeveloperDir)).found).toBe(false)
    const rootDeveloperDir = io('darwin', '/usr/bin', { '/usr/bin/git': '/usr/bin/git' }, '/')
    expect((await locateGit(rootDeveloperDir)).found).toBe(false)
  })

  it('macOS 上 PATH 里只有占位程序时,还会去 /opt/homebrew/bin 与 /usr/local/bin 找;PATH 里排在前面的真 git 不问 xcode-select', async () => {
    const brew = io('darwin', '/usr/bin', { '/usr/bin/git': '/usr/bin/git', '/opt/homebrew/bin/git': '/opt/homebrew/Cellar/git/2.52.0/bin/git' }, null)
    expect(await locateGit(brew)).toEqual({ found: true, git: '/opt/homebrew/Cellar/git/2.52.0/bin/git' })
    const first = io('darwin', '/usr/local/bin:/usr/bin', { '/usr/local/bin/git': '/usr/local/Cellar/git/bin/git', '/usr/bin/git': '/usr/bin/git' }, null)
    expect(await locateGit(first)).toEqual({ found: true, git: '/usr/local/Cellar/git/bin/git' })
    expect(first.asked).toEqual([])
  })

  it('PATH 里没有 git:答没有', async () => {
    expect(await locateGit(io('linux', '/a:/b', {}, null))).toEqual({ found: false, reason: 'PATH 里找不到 git' })
  })
})
