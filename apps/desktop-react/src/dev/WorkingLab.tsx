import { useEffect, useState } from 'react'
import { presentToolCard } from '../content/assemble/present'
import type { ProjectedToolCall, SegmentModel } from '../content/model/segments'
import { TurnReply } from '../content/message/TurnReply'
import { useT } from '../i18n'
import { Button } from '../ui/Button'
import s from './WorkingLab.module.css'

/**
 * working group 全流程实验台。
 *
 * `?working-lab` 打开,不接后端、不碰 store:一条脚本按时间把调用喂给**真的**
 * `ToolCard`,所以这里看到的就是产品那张卡 —— 思考 → 读文件 → 运行命令 → 改文件 →
 * 发消息 → 收场。专门用来看实时计数、步骤轨、文字换词时卡高有没有跳。
 */

const T0 = 1_700_000_000_000

const NOTE: SegmentModel = {
  kind: 'rich-text',
  blocks: [{ kind: 'paragraph', inline: [{ type: 'text', text: '我先检查登录页的鉴权分支，再跑一遍相关测试。' }] }],
  offsets: [0],
}
const ANSWER: SegmentModel = {
  kind: 'rich-text',
  blocks: [{ kind: 'paragraph', inline: [{ type: 'text', text: '已修复：登录接口返回 401 时，表单会提示「账号或密码错误」，不再白屏。' }] }],
  offsets: [0],
}
const START = Date.now()

type LabCall = ProjectedToolCall

function call(
  id: string,
  toolName: string,
  patch: Partial<LabCall> = {},
): LabCall {
  return {
    id,
    toolId: toolName,
    toolName,
    arguments: {},
    status: 'completed',
    timestamp: T0,
    ...patch,
  } as LabCall
}

const READ = call('read-1', 'read', {
  arguments: { path: 'src/pages/Login.tsx' },
  result: { details: { lineCount: 120 } },
  status: 'executing',
  startTime: START,
})

const BASH = call('bash-1', 'bash', {
  arguments: { command: 'npm test -- Login' },
  status: 'executing',
  startTime: START + 2_400,
})

const EDIT = call('edit-1', 'edit', {
  arguments: { path: 'src/pages/Login.tsx' },
  changes: { additions: 12, deletions: 3 },
  status: 'executing',
  startTime: START + 4_000,
})

const SLACK = call('slack-1', 'slack_send', {
  arguments: { channel: '#eng', text: 'Login fix is ready' },
  status: 'executing',
  startTime: START + 5_800,
})

const finish = (one: LabCall, durationMs: number): LabCall => ({
  ...one,
  status: 'completed',
  durationMs,
  endTime: (one.startTime ?? T0) + durationMs,
})

export function WorkingLab() {
  const t = useT()
  const [calls, setCalls] = useState<LabCall[]>([])
  const [running, setRunning] = useState(true)
  const [thinking, setThinking] = useState(false)
  const [answered, setAnswered] = useState(false)
  const [play, setPlay] = useState(0)

  useEffect(() => {
    const timers: ReturnType<typeof setTimeout>[] = []
    const at = (ms: number, fn: () => void) => {
      timers.push(setTimeout(fn, ms))
    }

    // 0ms:消息刚发出去,working group 就在(还没有工具)。
    at(0, () => setCalls([]))
    at(600, () => setThinking(true))
    at(1_800, () => {
      setThinking(false)
      setCalls([READ])
    })
    at(3_000, () => {
      setCalls([finish(READ, 1_200)])
      setThinking(true)
    })
    // 工具跑完、模型还在想 —— 组头应当说「思考中…」,不是 Worked for。
    at(3_600, () => {
      setThinking(false)
      setCalls((prev) => [...prev, BASH])
    })
    at(4_800, () => setCalls((prev) => prev.map((one) => (one.id === BASH.id ? finish(BASH, 1_200) : one))))
    at(5_200, () => setCalls((prev) => [...prev, EDIT]))
    at(6_500, () => setCalls((prev) => prev.map((one) => (one.id === EDIT.id ? finish(EDIT, 1_300) : one))))
    at(7_000, () => setCalls((prev) => [...prev, SLACK]))
    at(8_200, () => setCalls((prev) => prev.map((one) => (one.id === SLACK.id ? finish(SLACK, 1_200) : one))))
    at(8_600, () => setAnswered(true))
    at(9_800, () => setRunning(false))

    return () => {
      for (const timer of timers) clearTimeout(timer)
    }
  }, [play])

  const card = calls.length > 0
    ? { ...presentToolCard(calls), running, thinking }
    : undefined
  const segments: SegmentModel[] = [
    NOTE,
    ...(card ? [{ kind: 'tool-group' as const, card }] : []),
    ...(answered ? [ANSWER] : []),
  ]

  return (
    <main className={s.page}>
      <header className={s.top}>
        <div>
          <div className={s.eyebrow}>dev lab</div>
          <h1 className={s.title}>Working group · 全流程</h1>
          <p className={s.lede}>
            思考 → 读文件 → 运行命令 → 改文件 → 发消息 → 收场。走真的 ToolCard,
            数字、步骤轨与卡高都是产品那一份。
          </p>
        </div>
        <Button
          size="sm"
          onClick={() => {
            setCalls([])
            setRunning(true)
            setThinking(false)
            setAnswered(false)
            setPlay((n) => n + 1)
          }}
        >
          {t('chat.retry')}
        </Button>
      </header>

      <div className={s.chat}>
        <div className={s.user}>登录页偶尔白屏，帮我修一下</div>
        <TurnReply
          messageId="working-lab"
          segments={segments}
          streaming={running}
          startedAt={START}
          ctx={{ messageId: 'working-lab', streaming: running }}
        />
      </div>
    </main>
  )
}
