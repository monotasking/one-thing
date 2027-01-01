import { describe, expect, it } from 'vitest'
import { SEEN_KEEP_MS, SEEN_LIMIT_ENTRIES, SeenLog } from '../capability-seen.js'

describe('联网工具交回去的文字', () => {
  it('按会话记,别的会话读不到', () => {
    const log = new SeenLog(() => 0)
    log.note('a', 'https://a.example/')
    expect(log.textOf('a')).toContain('https://a.example/')
    expect(log.textOf('b')).toBe('')
  })

  it('只记最近几条,久了过期', () => {
    let now = 0
    const log = new SeenLog(() => now)
    for (let index = 0; index <= SEEN_LIMIT_ENTRIES; index += 1) log.note('a', `entry-${index}`)
    expect(log.textOf('a').split('\n')).not.toContain('entry-0')
    expect(log.textOf('a')).toContain(`entry-${SEEN_LIMIT_ENTRIES}`)
    now = SEEN_KEEP_MS + 1
    expect(log.textOf('a')).toBe('')
  })
})
