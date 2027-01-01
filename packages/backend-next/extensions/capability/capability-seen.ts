/**
 * 联网工具交给模型的文字,按会话记一小段 —— 给别的工具判「这个网址在对话里出现过没有」用。
 *
 * 真会话里这件事读账本就够(工具结果都在那里);一次性 run(深搜)没有账本可读,所以 web_search / web_fetch
 * 把交回去的结果在这里另记一份,agent 浏览器在一次性 run 里照它判来源规则。只在内存里,后端重启就忘;
 * 记得有限:每个会话最近几条、总字数有上限,久了自己过期。
 */

export const SEEN_KEEP_MS = 30 * 60 * 1000
export const SEEN_LIMIT_ENTRIES = 40
export const SEEN_LIMIT_CHARS = 400_000
export const SEEN_LIMIT_SESSIONS = 50

interface SeenEntry {
  readonly text: string
  readonly at: number
}

export class SeenLog {
  private readonly bySession = new Map<string, SeenEntry[]>()

  constructor(private readonly now: () => number) {}

  note(sessionId: string, text: string): void {
    if (text === '') return
    const at = this.now()
    const kept = (this.bySession.get(sessionId) ?? []).filter((entry) => at - entry.at < SEEN_KEEP_MS)
    kept.push({ text: text.slice(0, SEEN_LIMIT_CHARS), at })
    let chars = kept.reduce((sum, entry) => sum + entry.text.length, 0)
    while (kept.length > SEEN_LIMIT_ENTRIES || chars > SEEN_LIMIT_CHARS) chars -= kept.shift()?.text.length ?? 0
    this.bySession.delete(sessionId)
    this.bySession.set(sessionId, kept)
    for (const [oldest] of this.bySession) {
      if (this.bySession.size <= SEEN_LIMIT_SESSIONS) break
      this.bySession.delete(oldest)
    }
  }

  textOf(sessionId: string): string {
    const at = this.now()
    return (this.bySession.get(sessionId) ?? []).filter((entry) => at - entry.at < SEEN_KEEP_MS).map((entry) => entry.text).join('\n')
  }
}
