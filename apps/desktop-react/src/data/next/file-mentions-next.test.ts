import { afterEach, describe, expect, it } from 'vitest'
import { settleBackendKind } from '../../platform/backend-kind'
import { mentionsWaitForComposition, useFileMentionsSource } from '../file-mentions-source'
import { NextFileMentionsBackend, mentionOf } from './file-mentions-next'

/**
 * 新后端的 `@` 文件候选(S4-b 笔 9):问 `workspace.files`,候选的路径拼成绝对路径、标签是相对路径、命中区间原样挂上、
 * 后端挑好排好(`ranked`);聊天会话没有工作目录、工作目录在敏感区里各说一句。
 */

function backendAnswering(answer: () => unknown) {
  const asked: unknown[] = []
  const backend = new NextFileMentionsBackend({
    workspace: async () =>
      ({
        queries: {
          files: async (input: unknown) => {
            asked.push(input)
            return answer()
          },
        },
      }) as never,
  })
  return { backend, asked }
}

const listing = (items: unknown[], sensitiveWorkdir = false) => ({ items, files: items.length, truncated: false, sensitiveWorkdir, scannedAt: 1 })

describe('file-mentions-next', () => {
  it('问 workspace.files(这条会话、这个词、上限);候选是绝对路径 + 相对路径的标签 + 命中区间,后端挑好排好', async () => {
    const h = backendAnswering(() =>
      listing([
        { path: 'docs/文件管理.md', match: { tier: 'initial', ranges: [{ start: 5, end: 7 }] } },
        { path: 'src/wj.ts' },
      ]),
    )
    const answer = await h.backend.search('wjgl', '/w/repo', 's1')
    expect(h.asked).toEqual([{ sessionId: 's1', query: 'wjgl', limit: 50 }])
    expect(answer).toEqual({
      kind: 'hits',
      ranked: true,
      mentions: [
        { path: '/w/repo/docs/文件管理.md', label: 'docs/文件管理.md', type: 'file', ranges: [{ start: 5, end: 7 }] },
        { path: '/w/repo/src/wj.ts', label: 'src/wj.ts', type: 'file' },
      ],
    })
    expect(mentionOf({ path: 'a.ts' }, '/w/repo/').path).toBe('/w/repo/a.ts')
  })

  it('空词不带 query(后端按路径字典序给前一批)', async () => {
    const h = backendAnswering(() => listing([]))
    await h.backend.search('', '/w', 's1')
    expect(h.asked).toEqual([{ sessionId: 's1', limit: 50 }])
  })

  it('聊天会话(后端答 NO_WORKDIR)与没有会话:说「这条会话没有工作目录」;工作目录在敏感区里:说为什么是空的', async () => {
    const chat = backendAnswering(() => {
      throw { code: 'NO_WORKDIR', message: 'chat 会话没有工作目录' }
    })
    expect(await chat.backend.search('a', null, 's1')).toEqual({ kind: 'note', note: 'composer.fileNoWorkdir' })
    expect(await chat.backend.search('a', null, '')).toEqual({ kind: 'note', note: 'composer.fileNoWorkdir' })
    const sensitive = backendAnswering(() => listing([], true))
    expect(await sensitive.backend.search('id', '/Users/me/.ssh', 's1')).toEqual({ kind: 'note', note: 'composer.fileSensitiveWorkdir' })
  })

  it('别的错照抛(数据源落进 error、旧候选留着)', async () => {
    const h = backendAnswering(() => {
      throw { code: 'WORKDIR_NOT_FOUND', message: '会话记着的工作目录不在了' }
    })
    await expect(h.backend.search('a', '/w', 's1')).rejects.toMatchObject({ code: 'WORKDIR_NOT_FOUND' })
  })
})

describe('file-mentions-source 经新后端那一套', () => {
  afterEach(() => {
    settleBackendKind('legacy')
    useFileMentionsSource.getState().reset()
  })

  it('组字期间先不报 token 由这一侧自述:新后端为真,旧后端为假(那一侧与从前逐字相同)', () => {
    expect(mentionsWaitForComposition()).toBe(false)
    settleBackendKind('next')
    expect(mentionsWaitForComposition()).toBe(true)
  })

  it('答「没有工作目录」时候选是空的、note 是那一句、状态 ready', async () => {
    settleBackendKind('next')
    // 没有会话:不发请求就答那一句(新后端那一套的第一道闸)。
    await useFileMentionsSource.getState().search('a', null, '')
    expect(useFileMentionsSource.getState()).toMatchObject({ status: 'ready', mentions: [], note: 'composer.fileNoWorkdir', ranked: true })
  })
})
