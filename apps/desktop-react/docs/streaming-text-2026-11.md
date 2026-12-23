# 流式正文:节奏缓冲 + 分词淡入(2026-11-28;12-14 重写出字算法,加等待小人)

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

12-14 起算法不再照抄上游(见 §4):上游那一版只管住了中段,开头第一批整段蹦出来、消息写完时
积压一次倒完。两层的分工没变。

本仓照这条链落,但落点必须服从壳自己的结构纪律(装配是纯函数、流式不重挂、动效
token 唯一产地)。

## 2. 结构:三层各住哪

| 层 | 文件 | 回答什么 |
| --- | --- | --- |
| 缓冲 | `src/content/text/pace-buffer.ts` | 此刻该显示全文的哪个前缀(`PaceBuffer` + `subscribe/getSnapshot`) |
| 接线 | `src/content/text/use-paced-text.ts` | 缓冲器 → React(`useSyncExternalStore`),开 / 关与生命周期 |
| 半个标记 | `src/content/text/open-marker.ts` | 末尾半个 Markdown 记号先扣住;强调与行内代码露到一半时临时补上收尾 |
| 先后 | `src/content/text/reveal-progress.ts` | 一条回复一份:前一段没放完,后一段(工具卡、下一段正文)不出现 |
| 等待小人 | `src/ui/Buddy.tsx` + `src/ui/buddy-pose.ts` | 等待时左右看、眨眼;工具运行时低头干活 |
| 分词与淡入 | `src/content/text/word-tokens.ts` + `src/content/blocks/inline/StreamingReveal.tsx` | 一段文字切成词、每词一个稳定 key、`--kf-word-in` 播一次 |

解析没有搬家:`src/content/segments/kinds/rich-text.ts` 的 `RichTextView` 拿缓冲器
发布的前缀喂给既有的 `markdownToFrame`。增量解析只改了一格:末尾变了而稳定切点之前没变时,
仍只重解析切点之后那一截(临时收尾会让末尾不再是纯追加)。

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

## 4. 算法(12-14 重写)

每 32ms 一次(`PACE_TICK_MS`,机制常量不是设计 token):

```
积压 = 已到达 - 已放出
还在写:目标速率 = max(24 字/秒, 积压 / 落后时间);速率 += (目标 - 速率) * min(1, dt * 4 / 落后时间)
写完了:速率 = max(当前速率, 积压 / 0.26 秒),一直放到完
放出位置 += 速率 * dt,再退到最近的词尾
```

- **落后时间跟着模型的节拍**(12-15):1.5 × 平均到达间隔,夹在 0.08–0.4 秒;第一次间隔出来之前用 0.4,
  超过 1 秒的停顿不算进平均。
- **按词露出**:只停在词尾;超过 24 个字符的长串(网址)可以从中间露。最后一个词可能还没写完,
  等 150ms 没有新字、或这一段写完了才露。
- **开头也匀速**:当着人的面开始的回答从零放。挂载时已经在屏上的文本当作放完了(切进一条正在流的
  会话不该把字倒回去);从「Waiting」那一行交接过来的消息由 `TurnReply` 的 `arriving` 说明是例外。
- **写完不倒出**:`live` 变假之后缓冲器继续放,放完再等一个淡入时长才换成静态形。
- **半个标记**:行首的列表号、井号、反引号与末尾的 `**` 先扣住;`**请求` 这种露到一半的临时补成
  `**请求**`,一出现就是粗体。围栏代码里不补。写完那一刻照原文给。
- **换了一份文本**(不以旧文本开头 = 重试换了内容)整份立即显示,不排队。
- **前缀不切代理对**:`safeSlice` 往回让一格。

发布走 `requestAnimationFrame`,且只在快照真的变了时通知订阅者。

工具头行的命令摘要用同一只缓冲器(`markdown: false`),参数还在写的时候不露工具名与半截 JSON。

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
| `--dur-streaming-text` | 500ms | 250ms | 0ms |
| `--ease-streaming-text` | `cubic-bezier(0, 0, 0.2, 1)` | 同 | 同 |

淡入只变文字颜色(透明到本色),列表的圆点与序号一起淡入。不用模糊也不用 `opacity`:快流时同时有几百个词在淡入,
模糊那一版在 1500 字/秒下有 20 多帧超过 50ms,改颜色后降到 0。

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
- `content/markdown/__tests__/changed-tail.test.ts`:临时收尾过的文本逐字喂,每一步与从头解析相同。
- `ui/__tests__/Buddy.test.tsx`:两种神态、减弱动效。
- 真桌面(12-14,屏外窗,假服务商每批 8–47 字、间隔 0.15–0.6 秒,含一次命令):第一跳 2 字,
  收尾最后几跳 1–3 字,零帧露出 Markdown 记号,全程行高零回缩。
- 等待行、排在最前面的工具头行与正文第一行占同样的高、同一条中线(`ToolCard.module.css` 的
  `:first-child` 三条),三者互换时小人与文字都不动;之前等待行高 28、正文第一行 18.5,贴底时整屏会动 9.5px。

## 8. 留账

- 每次启动第一次出现代码块时有两个长帧(约 290ms、120–170ms),是高亮器首次加载全部语言;同一次启动的
  第二轮为零。与出字无关,没有在这一批里改。
- `gate-stream-geometry.mjs` 与 `gate-send-flow.mjs` 靠消息流里的「停止」钮判断一轮开始,而消息流早已
  不挂 `TailSlot`,两道门因此等不到开头。判据应换成发送键的 `data-mode="stop"`。
- 工具失败、等授权没有单独的小人神态,沿用文字。几万字的长回复与读屏没有实测。

- 每帧对整段文字重新分词(与上游同形)。一段几万字的正文在 50ms 节拍上会重复付
  `Intl.Segmenter` 的钱;真机读数若顶到长帧,再做「前缀分词 + 只切新增后缀」,
  本次不做。
- 非流式路径的淡入时长(上游的非流式 0.15s)没有实现:落定后整段文字早已在屏上,
  本仓没有「落定时重播一遍」的语义。

## 9. 跟随缓冲(12-15)

出字期间贴着底时,内容长高不再当场跳到底,由 `content/viewport/glide.ts` 的 `Glide` 每帧滑一小段。
滚动的落后不靠底部留白来藏,靠 500ms 的淡入:新字刚出现时几乎看不见,看得清时已经被滚上去了。

| 参数 | 值 | 住处 |
| --- | --- | --- |
| 缓冲时间 | 120ms,临界阻尼弹簧 | `FOLLOW_BUFFER_MS` |
| 最多落后 | 约 6 行,快到时缩短缓冲时间追上 | `FOLLOW_ROOM_LINES` |
| 新字淡入 | 500ms | `--dur-streaming-text` |
| 上边渐隐 | 2 行,只在出字且跟随时 | `--follow-edge-lines` |
| 回到最新、返回刚才的位置 | 320ms(calm 160,none 0) | `FOLLOW_RETURN_MS_BY_TIER` |
| 「返回」留多久 | 5 秒,指针在按钮上动过就重新计 | `FOLLOW_RETURN_OFFER_MS` |

- 一次要移动超过一屏、或者窗口尺寸变了,直接到底,不滑。
- 写完后一秒内还在放的字继续走缓冲(`TAIL_DRAIN_MS`)。
- 掉帧之后照平时的节拍走,不一次补两帧的路。
- 滚动位置被往上拨就当帧停止;内容变矮被浏览器夹住不算。
- 正要撤掉的发送座位高度不算进目标(`vanishingPx`);跟随期间关掉浏览器的滚动锚定
  (`overflow-anchor: none`),它会在座位缩小前先往下推一下再弹回。
- none 档没有缓冲、淡入与渐隐,照旧直接到底。
- 试过底部留 6 行空白加 120ms 淡入,空白叠在原有间距上有 8 行多,用户否决。
- 真桌面(60Hz,屏外窗,假服务商):相邻两帧移动量之差的均值,1500 字/秒约 5 像素(none 档直接跳 64),
  300 字/秒 0.8,50 字/秒 0.3;往回弹 0 次,零帧超过 50ms(热身那一轮除外)。
