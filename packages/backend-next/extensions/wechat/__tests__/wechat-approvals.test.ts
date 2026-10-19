import { describe, expect, it } from 'vitest'
import { ASK_HANDLED_REPLY, approvalVerdict, askPrompt, effectWords, parseApprovalReply, unknownNumberReply, whichPrompt, type WechatAsk } from '../wechat-approvals.js'

const ask = (n: number, patch: Partial<WechatAsk> = {}): WechatAsk => ({
  n, sessionId: `s${n}`, requestId: `r${n}`, source: `T${n}`, what: '写文件', title: `write a${n}.txt`, closed: false, acknowledged: false, ...patch,
})

describe('授权回复的写法 parseApprovalReply', () => {
  it('单个 1 / 2 是允许 / 拒绝;「n 1」「#n 2」带编号;全角数字与前后空白也认;别的都不是授权回复', () => {
    expect(parseApprovalReply('1')).toEqual({ n: null, decision: 'allow' })
    expect(parseApprovalReply(' 2 ')).toEqual({ n: null, decision: 'deny' })
    expect(parseApprovalReply('１')).toEqual({ n: null, decision: 'allow' })
    expect(parseApprovalReply('3 1')).toEqual({ n: 3, decision: 'allow' })
    expect(parseApprovalReply('#12 2')).toEqual({ n: 12, decision: 'deny' })
    for (const text of ['3', '12', '1 3', '好的', '1。', '11', '1 1 1', '']) expect(parseApprovalReply(text)).toBeNull()
  })
})

describe('这位联系人回的一句算不算授权 approvalVerdict', () => {
  it('只有一条在等:回 1 允许、回 2 拒绝它', () => {
    const asks = [ask(1, { closed: true, acknowledged: true }), ask(2)]
    expect(approvalVerdict(asks, '1')).toEqual({ kind: 'answer', ask: asks[1], decision: 'allow' })
    expect(approvalVerdict(asks, '2')).toEqual({ kind: 'answer', ask: asks[1], decision: 'deny' })
  })

  it('几条同时在等:只回一个数字不猜、问是哪一条;回「n 1」答那一条', () => {
    const asks = [ask(1), ask(2)]
    expect(approvalVerdict(asks, '1')).toEqual({ kind: 'which', waiting: asks })
    expect(approvalVerdict(asks, '2 2')).toEqual({ kind: 'answer', ask: asks[1], decision: 'deny' })
    expect(approvalVerdict(asks, '#1 1')).toEqual({ kind: 'answer', ask: asks[0], decision: 'allow' })
  })

  it('编号对上的那条已经答过(别处答了、超时、中止)= 已经处理过;编号对不上而有在等的 = 说清在等的是哪几条', () => {
    const asks = [ask(1, { closed: true }), ask(2)]
    expect(approvalVerdict(asks, '1 1')).toEqual({ kind: 'handled', ask: asks[0] })
    expect(approvalVerdict(asks, '9 1')).toEqual({ kind: 'unknown', n: 9, waiting: [asks[1]] })
  })

  it('没有在等的:最近一条是在别处收场、这位联系人还没回过它,回数字答已经处理过;回过了或从没问过,数字就是普通聊天', () => {
    expect(approvalVerdict([ask(1, { closed: true })], '1')).toEqual({ kind: 'handled', ask: ask(1, { closed: true }) })
    expect(approvalVerdict([ask(1, { closed: true, acknowledged: true })], '1')).toEqual({ kind: 'chat' })
    expect(approvalVerdict([], '1')).toEqual({ kind: 'chat' })
    expect(approvalVerdict([], '3 1')).toEqual({ kind: 'chat' })
    expect(approvalVerdict([ask(1)], '帮我看看')).toEqual({ kind: 'chat' })
  })
})

describe('授权提示的人话', () => {
  it('效果翻成人话(写文件、跑命令……),没有对照的原样写,去重;一个都没有写「做一件要授权的事」', () => {
    expect(effectWords(['fs_write'])).toBe('写文件')
    expect(effectWords(['shell_exec', 'fs_write', 'shell_exec'])).toBe('跑命令、写文件')
    expect(effectWords(['net_upload'])).toBe('net_upload')
    expect(effectWords([])).toBe('做一件要授权的事')
  })

  it('只有一条在等时不带编号,回 1 / 2;有别的在等时带 #n,回「n 1」/「n 2」;问是哪一条时一行一条;编号对不上时列出在等的', () => {
    expect(askPrompt(ask(1), false)).toBe('【T1】要写文件:write a1.txt。回 1 允许,回 2 拒绝')
    expect(askPrompt(ask(2), true)).toBe('#2 【T2】要写文件:write a2.txt。回「2 1」允许,回「2 2」拒绝')
    expect(whichPrompt([ask(1), ask(2)])).toBe('现在有 2 条授权在等,不知道你答的是哪一条;回「编号 1」允许、「编号 2」拒绝:\n#1 【T1】要写文件:write a1.txt\n#2 【T2】要写文件:write a2.txt')
    expect(unknownNumberReply(9, [ask(1), ask(2)])).toBe('没有编号 9 的授权;在等的是 #1、#2')
    expect(ASK_HANDLED_REPLY).toBe('这条授权已经处理过了')
  })
})
