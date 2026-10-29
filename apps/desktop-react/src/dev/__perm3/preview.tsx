import { createRoot } from 'react-dom/client'
import type { ComponentType } from 'react'
import '../../assets/fonts/fonts.css'
import '../../styles/global.css'
import { CodeXml, Paperclip, Pencil, ShieldCheck, Terminal, Wrench, type LucideIcon } from '../../components/icons'
import { PermissionRequest } from './PermissionRequest'
import { BASH, MCP_CALL, MCP_CONSENT, READ, SEND_FILE, WRITE_RICH, WRITE_TODAY, type Ask } from './fixtures'
import p from './preview.module.css'

/**
 * **新后端:每个工具的审批卡**。
 *
 * 一张卡 = 一次调用。数据全按 `packages/backend-next` 今天真发的东西造
 * (`PermissionRequest{ title, effects, alwaysLabel }`),补字段的那两张单独标了。
 */

interface Case {
  /** 工具行:图标 + 名字 + 摘要。 */
  icon: LucideIcon
  tool: string
  summary: string
  ask: Ask
  /** 这一张的数据从哪来 / 缺什么。 */
  note: string
}

const CASES: Case[] = [
  {
    icon: Pencil,
    tool: '写文件',
    summary: 'permission-policy.ts',
    ask: WRITE_TODAY,
    note: '后端今天只送来一句话:“write {"path":…,"content":…}”,而且被截到八十字。所以卡上就只有这一行 —— 看不出要改哪个文件,更看不出改了什么。',
  },
  {
    icon: Pencil,
    tool: '写文件',
    summary: 'permission-policy.ts',
    ask: WRITE_RICH,
    note: '同一张卡。如果后端顺便告诉壳“改的是哪个文件、动了哪几行”,就能画成这样:上面一行是地址和增删数,下面十二行是改动本身,点那行可以收起来。',
  },
  {
    icon: Terminal,
    tool: '执行命令',
    summary: '',
    ask: BASH,
    note: '要跑的命令就写在卡上。命令太长会折行,不会让它跑到屏幕外面去。第三颗“以后不问”是命令自己算出来的(这类命令以后都别再问我),不是我们另加的选项。',
  },
  {
    icon: CodeXml,
    tool: '读文件',
    summary: 'CLAUDE.md',
    ask: READ,
    note: '读文件默认是不问的,直接读;只有你在设置里要求“每次读都问我”时才会看到这一张。真弹出来的时候,后端给的那句话也还是一串 JSON。',
  },
  {
    icon: Paperclip,
    tool: '发文件',
    summary: '2026-10-permission-audit.pdf',
    ask: SEND_FILE,
    note: '把一个文件发给别人。它和“读文件”算同一类风险,所以两张卡长得一模一样 —— 这是对的,不该为了好认硬造区别。',
  },
  {
    icon: Wrench,
    tool: '调用工具',
    summary: 'github · create_issue',
    ask: MCP_CALL,
    note: '调用你在设置里接上的某台服务器上的一个工具。第三颗“这台以后自动”就是那台服务器的开关:点了以后,这台服务器上的工具都不再问你。',
  },
  {
    icon: ShieldCheck,
    tool: '服务器反过来问你',
    summary: 'github',
    ask: MCP_CONSENT,
    note: '这一张不是你要用的工具,是你接上的那台服务器 —— 它干到一半,反过来问你一句话。所以标题就是它自己的原话,也只有这一次,没有“以后都别问”。',
  },
]

function Card({ item }: { item: Case }) {
  const Icon = item.icon as ComponentType<{ className?: string }>
  return (
    <div className={p.case}>
      <div className={p.caseHead}>
        <span className={p.caseTitle}>{item.tool}</span>
        <span className={p.caseNote}>{item.note}</span>
      </div>
      <div className={p.toolCard}>
        <div className={p.toolRow}>
          <Icon className={p.toolIcon} />
          <span className={p.toolName}>{item.tool}</span>
          {item.summary && <span className={p.toolSummary}>{item.summary}</span>}
          <span className={p.toolRight}>1.2s</span>
        </div>
        <PermissionRequest ask={item.ask} />
      </div>
    </div>
  )
}

function App() {
  const narrow = new URLSearchParams(location.search).get('w') === 'narrow'
  return (
    <div className={p.page} data-narrow={narrow || undefined}>
      <header className={p.head}>
        <h1 className={p.title}>新后端 · 各工具的审批卡</h1>
        <p className={p.note}>
          七张卡,一张对一次调用。除了第二张,其余都按新后端**今天真的送来的东西**画:它只送三样
          —— 一句话(标题)、一个类别、和一句“以后不问”的说法。没有“改哪个文件”“改了哪几行”这类细节,
          所以写文件、读文件、调远端工具那几张,今天只能显示那串被截断的原话。
        </p>
      </header>
      <div className={p.chat}>
        {CASES.map((item, i) => (
          <Card key={i} item={item} />
        ))}
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<App />)
