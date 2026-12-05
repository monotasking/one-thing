# 流式正文:节奏缓冲 + 分词淡入(2026-11-28)

正本。上游逆向记录:ChatGPT 桌面端前端的静态拆解(`chatgpt-ui-teardown.html` §2.1,
「缓冲 → 分词 → 淡入」那条链)。本文只记**本仓怎么落**,以及三件上游没说、但这里的
结构迫使我们回答的事。

## 1. 问题

流式回复在网络上不是匀速的:一次 coalescer 批里常常整段几十上百字一起到,下一段又
空半秒。屏幕于是「一顿一顿」地长 —— 一次跳一大块、然后停住。ChatGPT 桌面端的做法
是两层:

1. **节奏缓冲**:把「已到达的全文」当目标、「已显示的字数」当游标,每 50ms 结算
   一次,按估算速率往外放字;速率随积压量自我调节,屏幕最多落后到达文字一秒左右。
2. **分词淡入**:放出来的字按**词**包成 span,新挂载的那一格用 CSS 淡入 0.7s。
   已经显示过的词不重播。

本仓照这条链落,但落点必须服从壳自己的结构纪律(装配是纯函数、流式不重挂、动效
token 唯一产地)。

## 2. 结构:三层各住哪

| 层 | 文件 | 回答什么 |
| --- | --- | --- |
| 缓冲 | `src/content/text/pace-buffer.ts` | 此刻该显示全文的哪个前缀(`PaceBuffer` + `subscribe/getSnapshot`) |
| 接线 | `src/content/text/use-paced-text.ts` | 缓冲器 → React(`useSyncExternalStore`),开 / 关与生命周期 |
| 分词与淡入 | `src/content/text/word-tokens.ts` + `src/content/blocks/inline/StreamingReveal.tsx` | 一段文字切成词、每词一个稳定 key、`--kf-word-in` 播一次 |

解析没有搬家:`src/content/segments/kinds/rich-text.ts` 的 `RichTextView` 拿缓冲器
发布的前缀喂给既有的 `markdownToFrame` —— 稳定前缀、块流、16ms 节拍、未闭合结构补全
一个字都没改。

## 3. 为什么缓冲在渲染层,不在 `produce`

装配管线(`assemble/index.ts`)是**纯函数**:一条消息对象 → 一串段。它拿不到「此刻
是第几毫秒」,而前缀是一条随时间变的读数。所以流式期的正文段只装原文:

```ts
{ kind: 'rich-text', blocks: [], offsets: [], live: true, text }
```

块由 `RichTextView` 订阅缓冲器现解析。落定那一刻装配重跑,`live` 变假、`blocks`
回来 —— 两条路给出的块身份号逐字相同(`0:paragraph` 这种产地派生),所以 `<p>`
还是同一个 DOM 节点,收尾不重挂(测试
`src/content/segments/__tests__/rich-text-pacing.test.tsx` 钉着)。

非流式消息(历史、查看器、工具产出)走同一只 View 的另一支,行为与从前逐字相同;
`usePacedText` 在 `enabled=false` 时连缓冲器对象都不建。

## 4. 算法(与逆向记录逐字同源)

每 50ms 一次(`PACE_TICK_MS`,机制常量不是设计 token):

```
arrived = source.length - lastTarget
rate = lastArrival == null ? arrived
     : max(1, 0.1 * arrived / max(now - lastArrival, floor) + 0.9 * rate)
dt = now - lastDrain
backlog = source.length - shown
每一个 (dt + carry) / 0.05:
  积压快见底(backlog < rate * 1.5):rate = (backlog + rate * 1.5) / 2   // 减速
  积压多(backlog > rate / 1.2):     rate = (backlog + rate / 1.2) / 2   // 加速
step = dt * rate + carry
shown = min(shown + floor(step), source.length)
carry = step - floor(step)
```

`floor` 默认 10 秒(上游实验开关命中时是 0.01);本仓不做那个实验分支。

三处本仓自己的补充:

- **第一个前缀不重放**:组件挂载时已有的文本当作已显示完(切进一条正在流的消息
  不该把屏幕上的字倒回去)。
- **换了一份文本**(不以旧文本开头 = 重试换了内容)整份立即显示,不排队。
- **前缀不切代理对**:UTF-16 下标切在 emoji 中间会闪一帧「�」,`safeSlice` 往回
  让一格。

发布走 `requestAnimationFrame`,且只在快照真的变了时通知订阅者。

## 5. 分词与稳定 key

`word-tokens.ts`:

- 纯 ASCII:连续的字母数字是一格,标点 / 空格并到前一格;开头的标点自成第一格。
- 含非 ASCII:`Intl.Segmenter(undefined, { granularity: 'word' })`,非词片段同样
  并到前一格 —— 中文因此按词淡入,不按字。
- 每一格带 `start`(源文本里的 UTF-16 起点)。它是 React 的 key:流式文本只会在
  末尾增长,起点一旦定下不再变,已显示的 span 不会重播。
- 按文本 LRU 500 份(重渲染缓存)。

淡入开关住在 `StreamingReveal` 的 context 里,由 `RichTextView` 在流式期打开:

- 块与 `InlineRun` 不认识「流式」,零 prop 变化;
- 非流式 / 历史消息一个字都不多包;
- `animationend` 之后 `StreamingReveal` 直接从 DOM 上摘 class,不写 React 状态
  (每个词一次 setState 会把一条消息变成几十次额外渲染)。

## 6. 动效 token 与动效档

| token | 标准 | calm | none |
| --- | --- | --- | --- |
| `--dur-streaming-text` | 700ms | 350ms | 0ms |
| `--ease-streaming-text` | `cubic-bezier(0.37, 0.55, 0.86, 0.88)` | 同 | 同 |

关键帧唯一产地 `styles/motion.css` 的 `--kf-word-in`。`currentMotionTier() === 'none'`
时缓冲器不起(`usePacedText` 的 `enabled=false`),词也不包 span;系统
`prefers-reduced-motion` 在用户没显式选过档位时已经把 tier 算成 `none`
(`reading/types.ts` 的 `motionTier`)。

错开延迟是 0:节奏已经由缓冲器控制,再加 per-word delay 会让屏幕比到达慢两拍。

## 7. 验收

- `content/text/__tests__/pace-buffer.test.ts`:手动时钟下的速率 / 排空 / 换文本 /
  代理对 / 订阅与拆卸。
- `content/text/__tests__/word-tokens.test.ts`:两路切分、起点相接、LRU。
- `content/blocks/inline/__tests__/streaming-reveal.test.tsx`:开关、逐词拼回原文、
  `animationend` 摘 class 且不写回。
- `content/segments/__tests__/rich-text-pacing.test.tsx`:到齐的文字先上前缀、
  排空等于全文、落定同一个 `<p>`、词 span 全撤。
- `content/assemble/__tests__/assemble.test.ts`:流式段只带原文、落定换块。

## 8. 留账

- 每帧对整段文字重新分词(与上游同形)。一段几万字的正文在 50ms 节拍上会重复付
  `Intl.Segmenter` 的钱;真机读数若顶到长帧,再做「前缀分词 + 只切新增后缀」,
  本次不做。
- 非流式路径的淡入时长(上游的非流式 0.15s)没有实现:落定后整段文字早已在屏上,
  本仓没有「落定时重播一遍」的语义。
