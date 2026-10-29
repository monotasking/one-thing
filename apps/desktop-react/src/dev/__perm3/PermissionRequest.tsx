import { useMemo, useState } from 'react'
import { ChevronDown } from '../../components/icons'
import { Button } from '../../ui/Button'
import { ButtonBase } from '../../ui/ButtonBase'
import { Tooltip } from '../../ui/Tooltip'
import { Diff } from '../../content/blocks/kinds/diff/Diff'
import { parseUnifiedDiff, type ParsedDiff } from '../../content/blocks/kinds/diff/parse'
import type { Ask } from './fixtures'
import s from './permission-request.module.css'

/**
 * **新后端的审批卡** —— 按 `effects` 分型的一张卡。
 *
 * ── 新后端今天发什么 ──────────────────────────────────────────────────
 * `PermissionRequest{ sessionId, runId, requestId, toolCallId, title, effects, alwaysLabel }`。
 * 就这么七格。**没有 path、没有 diff、没有 metadata** —— 所以
 *
 *   · `write` 的标题是 `write {"path":…,"content":…}`,JSON 截断在 80 字;
 *   · `bash` 的标题是命令原文(`askTitle` 覆写过),够用;
 *   · 远端工具调用是 `mcp__github__create_issue {…}`,同样是 JSON。
 *
 * 这一版按**今天真实的数据**画:有 diff 就画 diff(那是补字段之后的样子),没有就
 * 只画那句标题 —— 卡不假装自己知道更多。
 *
 * ── 三颗钮,不是五颗 ──────────────────────────────────────────────────
 * 新后端没有「本会话 / 本工作目录」那两档记忆:记住什么由**工具**说,它把一句
 * `alwaysLabel` 交上来(「以后不问:允许 rm 命令」「这台以后自动」)。没有就是没有,
 * 于是页脚只有:拒绝 / 允许一次 /(工具的「以后不问」)。
 *
 * ── 它仍然是卡里的一段 ────────────────────────────────────────────────
 * 没有自己的面:顶上一条发丝线,左内衬对齐到行里文字的左缘。判词在
 * `permission-request.module.css`。
 */
export function PermissionRequest({ ask }: { ask: Ask }) {
  const [open, setOpen] = useState(true)
  const hasDiff = ask.effect === 'fs_write' && Boolean(ask.diff)

  return (
    <div className={s.region}>
      {hasDiff ? (
        <>
          <ButtonBase
            className={s.head}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <Tooltip content={ask.path}>
              <span className={s.path}>{ask.path}</span>
            </Tooltip>
            <span className={s.stat}>
              <span className={s.statAdd}>+{ask.add}</span>
              <span className={s.statDel}>−{ask.del}</span>
            </span>
            <ChevronDown className={s.caret} data-open={open || undefined} aria-hidden="true" />
          </ButtonBase>
          {open && <DiffBlock diff={ask.diff!} file={ask.path ?? ''} />}
        </>
      ) : (
        <Body ask={ask} />
      )}

      <div className={s.foot}>
        {/*
          * 次序:**拒绝在最左,允许一次在最右**,「以后不问」夹在中间。
          * 这样两颗"错不起"的键(授予 vs 拒绝)被中间那颗隔开:
          * 想拒绝却点到「以后不问」,代价是下次再问一遍;想「以后不问」却点成
          * 允许一次,代价只是这一次。反过来排,误点就是多发一次永久许可。
          */}
        <div className={s.answers}>
          <Button size="md">拒绝</Button>
          {ask.alwaysLabel ? <Button size="md">{ask.alwaysLabel}</Button> : null}
          <Button size="md" variant="primary">
            允许一次
          </Button>
        </div>
      </div>
    </div>
  )
}

/**
 * 没有 diff 的那几种,各按自己**是什么**画:
 *   · `shell_exec` —— 命令。等宽、折行(命令是一个整体,后半截藏起来等于没说);
 *   · `fs_read` / `mcp_call` —— 标题就是那条 JSON,等宽实说,两行封顶;
 *   · `mcp_consent` —— 服务器的一句人话,按正文排。
 */
function Body({ ask }: { ask: Ask }) {
  if (ask.effect === 'shell_exec') {
    return <div className={s.command}>{ask.title}</div>
  }
  if (ask.effect === 'mcp_consent') {
    return <p className={s.sentence}>{ask.title}</p>
  }
  return <div className={s.raw}>{ask.title}</div>
}

/** 12 行封顶,多的自己横滚;判词在 `DiffBlock` 下面的注释里。 */
const VISIBLE_ROWS = 12

function DiffBlock({ diff, file }: { diff: string; file: string }) {
  const parsed = useMemo(() => parseUnifiedDiff(diff), [diff])
  const total = useMemo(
    () => parsed?.hunks.reduce((n, h) => n + h.lines.length + (h.header ? 1 : 0), 0) ?? 0,
    [parsed],
  )
  const model = useMemo(
    () => (parsed ? { kind: 'diff' as const, ...peek(parsed, VISIBLE_ROWS), file } : null),
    [parsed, file],
  )
  if (!model) return null
  const hidden = total - VISIBLE_ROWS

  return (
    <div className={s.preview}>
      <div className={s.rows}>
        <Diff model={model} />
      </div>
      {hidden > 0 && <div className={s.rest}>还有 {hidden} 行</div>}
    </div>
  )
}

/**
 * 取前 n 条**渲染行**(hunk 头也算一行 —— 它占一条行高),头跟着它管的行走。
 *
 * 12 行是"一眼读完一次改动"的量级;再长只报数,不加解释 —— 全宽的那份在抽屉里,
 * 这件事不需要写在卡上。
 */
function peek(parsed: ParsedDiff, n: number): ParsedDiff {
  let left = n
  const hunks = []
  for (const hunk of parsed.hunks) {
    if (left <= 0) break
    if (hunk.header) left -= 1
    const lines = left > 0 ? hunk.lines.slice(0, left) : []
    left -= lines.length
    hunks.push({ ...hunk, lines })
  }
  return { ...parsed, hunks }
}
