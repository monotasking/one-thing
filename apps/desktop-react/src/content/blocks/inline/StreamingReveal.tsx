import { memo, createContext, useContext, type AnimationEvent, type ReactNode } from 'react'
import { tokenizeWords } from '../../text/word-tokens'
import s from './InlineRun.module.css'

/**
 * **流式正文的逐词淡入**(正本 `docs/streaming-text-2026-11.md` §2;逆向记录在
 * `chatgpt-ui-teardown.html` §2.1 的第三、四步)。
 *
 * ── 为什么是一层 context,不是给每个块加一格 prop ───────────────────────
 * 行内树是全仓一份(`InlineRun`),而「这一句话还在流吗」是**段**的事实。把 prop
 * 一路塞进 Paragraph / Heading / List / Quote / Table 的每个行内槽,等于让每一种块
 * 都多一格自己用不到的字段。上界只在这里:`RichTextView` 在流式期把树包进
 * provider,落定后 provider 还在但 `active=false`。于是:
 *   · 块不认识它(零 prop 变化);
 *   · 非流式消息走 `false` 那一支,一个字都不多包(与今天逐字相同);
 *   · 落定那一刻树不换形 —— provider 还是一层 context,块还是那些块。
 *
 * ── 为什么只包「新挂上的词」 ───────────────────────────────────────────
 * 动画由 CSS 在**元素挂载**时播一次,而 React 只挂载新的那一格(词 key = 起点,
 * 见 `word-tokens.ts`)。已经显示过的词是同一个 DOM 节点,不会重播。`animationend`
 * 之后把 class 摘掉,再渲染时连「已经播过一遍」这件事都不必记 —— 节点没有 animation
 * 就不会再播,而摘掉 class 让样式表彻底不管它。
 *
 * 淡入的时长 / 曲线住在 `styles/tokens.css`(`--dur-streaming-text` /
 * `--ease-streaming-text`),动效档「无」下时长归 0;关键帧唯一产地是
 * `styles/motion.css`(`--kf-word-in`)。这里一个字面值都不写。
 */
const RevealContext = createContext(false)

export function StreamingReveal({ active, children }: { active: boolean; children: ReactNode }) {
  return <RevealContext.Provider value={active}>{children}</RevealContext.Provider>
}

/** 这一棵行内树此刻要不要按词淡入。上下文缺席 = 不淡入(历史消息的常态)。 */
export function useStreamingReveal(): boolean {
  return useContext(RevealContext)
}

/**
 * 一段文字节点 → 一串词 span。**调用方必须先确认 reveal 开着** —— 这一件不做
 * 判断,否则「不淡入」那一支也会多一层 Fragment。
 */
export const StreamingWords = memo(function StreamingWords({ text }: { text: string }) {
  const tokens = tokenizeWords(text)
  return (
    <>
      {tokens.map((token) => (
        <span key={token.start} className={s.word} onAnimationEnd={dropAnimation}>
          {token.text}
        </span>
      ))}
    </>
  )
})

/**
 * 播完就摘 class。**只摘 class,不写状态** —— 每个词一次 setState 会把一条正在流的
 * 消息变成几十次额外渲染,而样式表里这个 class 只有 `animation` 一条声明,摘掉它
 * 就等于「这个节点不再动」。React 的 className prop 没变,后续重渲染也不会把它写回来。
 */
function dropAnimation(event: AnimationEvent<HTMLSpanElement>) {
  event.currentTarget.classList.remove(s.word)
}
