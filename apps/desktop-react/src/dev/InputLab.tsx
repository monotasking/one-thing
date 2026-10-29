import { useId, useState } from 'react'
import { MessageSquare, Plus, Search } from '../components/icons'
import { Button } from '../ui/Button'
import { Input } from '../ui/Input'
import { TextArea } from '../ui/TextArea'
import s from './InputLab.module.css'

/**
 * **Input 试验台**(dev 工具,不进产品外壳)。入口:`?input-lab`。
 *
 * 与 `?gallery` 的分工:规格页是「每件组件的每一档摊平了并排」,这台是
 * **一个组件的候选形在真实上下文里比**。所以这里摆的都是真组件、真 token、
 * 真焦点环 —— 能点、能打字、能 Tab,看到的和长在壳里的是同一份 CSS。
 *
 * 这一台同时是 `ui/Input` 那一格 `variant` 的裁决现场:
 *   field  表单里那一格(白底 + 1px 边 + r-2)—— 老的那一形,一个字没变;
 *   bare   行内:无底无边、r-1、内衬 8、图标 16,与它旁边的会话行同一套几何;
 * 两形共用同一份皮、同一套状态(`Input.module.css` 的 `.field` 与
 * `data-focus-ring="text"`),差的是五格局部变量。
 *
 * 样本文字与 Gallery 同一条豁免:它们是**内容样本**,不进口令表。
 */
type Variant = 'field' | 'bare'

const VARIANTS: Array<{ id: Variant; note: string }> = [
  { id: 'field', note: '表单里那一格:白底 + 1px 边 + 10px 圆角,内衬 12、图标 14。' },
  { id: 'bare', note: '行内那一形:无底无边,hover / 落焦上薄膜,6px 圆角、内衬 8、图标 16。' },
]

export function InputLab() {
  const [variant, setVariant] = useState<Variant>('bare')
  const [query, setQuery] = useState('')
  const [navQuery, setNavQuery] = useState('')
  const [name, setName] = useState('项目里那条会话的名字')
  const [dir, setDir] = useState('/Users/yitiansong/data/code/start-electron')
  const [drawerQuery, setDrawerQuery] = useState('')
  const [draft, setDraft] = useState('')
  const dirId = useId()
  const apiId = useId()

  const current = VARIANTS.find((v) => v.id === variant)

  return (
    <div className={s.page}>
      <header className={s.bar}>
        <div className={s.barHead}>
          <h1 className={s.title}>Input 试验台</h1>
          <span className={s.tag}>?input-lab</span>
        </div>
        <p className={s.lede}>
          真组件、真 token、真焦点环。点一下、打几个字、Tab 进来，看到的与长在壳里的是同一份 CSS。
        </p>
        <div className={s.switch} role="group" aria-label="输入框的形">
          {VARIANTS.map((v) => (
            <Button
              key={v.id}
              size="sm"
              variant={variant === v.id ? 'primary' : 'outline'}
              onClick={() => setVariant(v.id)}
            >
              {v.id}
            </Button>
          ))}
        </div>
        <p className={s.note}>{current?.note}</p>
      </header>

      <section className={s.section}>
        <h2 className={s.h2}>1 · 三档尺寸</h2>
        <p className={s.sub}>sm 28 / md 32 / lg 38。只有高在变,圆角、内衬、图标由形决定。</p>
        <div className={s.stack}>
          <Input
            variant={variant}
            size="sm"
            value={query}
            onValueChange={setQuery}
            prefix={<Search />}
            placeholder="sm · 搜索会话"
            aria-label="sm 搜索"
          />
          <Input
            variant={variant}
            size="md"
            value={query}
            onValueChange={setQuery}
            prefix={<Search />}
            placeholder="md · 搜索会话"
            aria-label="md 搜索"
          />
          <Input
            variant={variant}
            size="lg"
            value={query}
            onValueChange={setQuery}
            prefix={<Search />}
            placeholder="lg · 搜索会话"
            aria-label="lg 搜索"
          />
        </div>
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>2 · 状态</h2>
        <p className={s.sub}>焦点那一格点进去或 Tab 进去看吧 —— 环只给键盘（鼠标点进来是插入符）。</p>
        <div className={s.stack}>
          <Input variant={variant} value="" onValueChange={() => {}} placeholder="点我 / Tab 到我" aria-label="空" />
          <Input variant={variant} value="填错了的值" onValueChange={() => {}} invalid aria-label="填错了" />
          <Input variant={variant} value="不可改的值" onValueChange={() => {}} disabled aria-label="不可改" />
        </div>
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>3 · 会话侧栏（行内搜索）</h2>
        <p className={s.sub}>
          这是这几轮报障的现场:静息是一行(r-1、内衬 8、图标 16),点开之后还该是那一行。
        </p>
        <div className={s.rail}>
          <div className={s.row}>
            <Plus className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
            <span className={s.rowLabel}>新会话</span>
          </div>
          <Input
            variant={variant}
            size="sm"
            value={navQuery}
            onValueChange={setNavQuery}
            prefix={<Search strokeWidth={1.75} />}
            placeholder="筛选会话、节、消息"
            aria-label="筛选会话"
          />
          <div className={s.row}>
            <MessageSquare className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
            <span className={s.rowLabel}>项目里那条会话</span>
          </div>
          <div className={s.row}>
            <MessageSquare className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
            <span className={s.rowLabel}>昨天那条会话</span>
          </div>
        </div>
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>4 · 就地改名（圆角跟宿主）</h2>
        <p className={s.sub}>
          宿主给一格 <code>--input-radius</code>，改名框就跟那一格走 —— 不用从外面覆盖
          <code>border-radius</code>。
        </p>
        <div className={s.sessRow}>
          <MessageSquare className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
          <span className={s.sessRowLabel}>同一行的静息态（对照）</span>
        </div>
        <div className={s.sessRow} style={{ marginTop: 4 }}>
          <MessageSquare className={s.glyph} strokeWidth={1.75} aria-hidden="true" />
          <Input
            variant={variant}
            size="sm"
            value={name}
            onValueChange={setName}
            aria-label="会话名"
            className={s.rename}
          />
        </div>
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>5 · 表单行（field 的正当用途）</h2>
        <p className={s.sub}>标签在上、说明在下、错误只换边色 —— 这一形不该跟着「行内」一起变。</p>
        <div className={s.formRow}>
          <label htmlFor={dirId} className={s.formLabel}>
            工作目录
          </label>
          <Input id={dirId} variant={variant} value={dir} onValueChange={setDir} />
          <span className={s.formHint}>留空则用当前项目</span>
        </div>
        <div className={s.formRow}>
          <label htmlFor={apiId} className={s.formLabel}>
            API 地址
          </label>
          <Input id={apiId} variant={variant} value="https://" onValueChange={() => {}} invalid />
          <span className={s.formError}>这个地址不完整</span>
        </div>
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>6 · 抽屉搜索（深一档的底）</h2>
        <p className={s.sub}>抽屉的底是 surface-0，行内那一形正好读得清。</p>
        <div className={s.drawer}>
          <Input
            variant={variant}
            size="sm"
            value={drawerQuery}
            onValueChange={setDrawerQuery}
            prefix={<Search strokeWidth={1.75} />}
            placeholder="搜索模型"
            aria-label="搜索模型"
          />
          <div className={s.rail} style={{ padding: 'var(--sp-2) 0 0' }}>
            <div className={s.row}>
              <span className={s.rowLabel}>claude-fable-5</span>
            </div>
            <div className={s.row}>
              <span className={s.rowLabel}>deepseek-chat</span>
            </div>
          </div>
        </div>
      </section>

      <section className={s.section}>
        <h2 className={s.h2}>7 · 多行（TextArea，仍是 field 的皮）</h2>
        <TextArea value={draft} onValueChange={setDraft} rows={3} aria-label="备注" placeholder="写点什么…" />
      </section>
    </div>
  )
}
