# UI 状态层 · 事故病历(2026-10-26 / 27)

`../SKILL.md` 里那十六条规则的来处。每一条都是真的在屏幕上见过、并且真的改错过一次的。

场景:会话侧栏加「这一条此刻在干什么」的读数(运行中 / 等你批准 / 失败 / 中止),
连带把 hover 与 active 的底重做了一遍。下面是那一轮里出过的事。

---

## 事故一:active 做成浮层,折叠一个组就盖到别的组上

**做法**:active 画成两块绝对定位的膜(`activeVeilA/B`),由 JS 找
`document.getElementById('expose-row-' + selectedId)`,写 `translate3d(0, offsetTop, 0)`。

**症状**:把一个组收起来,选中态的蓝色还在屏幕上,盖住了下面那一个组。

**两次没修对**:

1. 第一次判断「行可能只是 `display: none`」→ 加 `rect.height === 0` 就收起。
   实机没变——那段代码在 `useLayoutEffect([selectedId, treeRef])` 里,而**折叠既不
   改 `selectedId` 也不换 `treeRef`**,effect 一次都没重跑。
2. 第二次补 `collapseKey`(哪些组收着的指纹)进依赖。折叠对了,但**发一条消息让
   列表重排**,同样的问题又出现(顺序变了,`selectedId` 没变)。

**真解**:用户一句话点破——「这个元素移到上面,它不应该跟着动吗」。
active 就是那一行的 `background`:

```css
.row[aria-selected='true'] { background: var(--st-sel); transition: background-color 120ms; }
```

元素在哪底就在哪,**没有同步这件事可做**,此后所有布局变化自动正确。

→ 规则 1 / 规则 9。

---

## 事故二:删一个选择器,把兄弟共用的基础块一起带走

**做法**:`.hoverVeil, .activeVeil { position: absolute; height; border-radius; opacity: 0 }`
是一个共用块。删 active 那块时,只删了自己那个 `{ background; transition }`。

**症状**(用户报的两个「像 bug 的细节」):

1. **没有 hover,膜还亮着**——`opacity: 0` 的缺省随共用块一起没了;
2. **圆角与选中底不一样**——`border-radius` 也没了(量出来 `0px` 对 `6px`)。

**真解**:把基础块完整恢复给 `.hoverVeil`,删之前先看整块。

→ 规则 3。

---

## 事故三:膜比行窄 4px,两块底的圆角落在不同的 x 上

**做法**:膜的 `left: 2px; right: 2px`(照着列表容器两侧的内缩写的),行的 border box
贴满容器。

**读数**:膜 `x 8 w 275`,行 `x 6 w 279`。

**真解**:`left: 0; right: 0`。行的 `padding` 在内侧,背景铺的是 border box,浮层同理。

→ 规则 3。

---

## 事故四:漏了 scrollTop,膜比目标行低两行

**做法**:`top = rect.top - treeRect.top`(视口差),而膜长在滚动内容里。

**读数**:`rowTop 108`、`veilTop 156`,差 48(列表滚过 48px)。

**当时的第一版修法**:补 `tree.scrollTop`。方向对,但同一处还有第二个问题(见事故五)。

→ 规则 4。

---

## 事故五:事件委托拿不到真正的那一行

**做法**:在树容器上挂 `onPointerOver`,用 `closest('[role="treeitem"]')` 找目标行。

**症状**:hover 到一行时膜不跟;截图里看到「右侧一块蓝」——膜停在上一行的位置。

**原因**:`.actions` 是绝对定位浮层、覆盖在行尾那一段,指针划过它时事件目标是
它自己,而 `closest` 会从它往上找 —— 找对了,但那一刻**另一个** handler 也在跑。

**真解**:落点改成由行自己的 `onPointerEnter` 上报(它最清楚自己在哪儿),
清除挂在容器上(`onPointerLeave`)——行对行的 leave 会先灭后亮,闪一下。

→ 规则 6 / 规则 7。

---

## 事故六:状态与 ⋯ 挤在同一处

**做法**:状态格与 `.actions` 本来就叠着(⋯ 绝对定位压在状态那一格上),
但状态一直 `opacity: 1`。

**症状**:hover 时圆环 / 徽章和三个点画在同一处,读起来是一坨。

**真解**:hover / 键盘活动 / 菜单开着三判据共用一份,把状态让掉(只动 opacity)。

→ 规则 8。

---

## 事故七:同一段 keyframes 写了两遍,速度还不同

**做法**:会话行光弧自己写了 `@keyframes cometSpin 1s`,preview 里又写了
`@keyframes previewSpin 1s`,而全仓的 spinner 是 `--kf-spin` + `--dur-spin: 700ms`。

**症状**:三颗转速相同、速度不同的圈。

**真解**:统一到 `--kf-spin` / `--dur-spin`,并把那两段自写的删掉
(`styles/motion.css` 是全仓唯一产地)。

→ 规则 11。

---

## 事故八:CSS animation 的相位各不相同

**症状**:光弧、preview 小圈、composer spinner 并排时角度不一致。

**原因**:`animation` 的计时起点是**元素挂载那一刻**。

**真解**:一个 `requestAnimationFrame` 时钟写 `--spin-angle`,所有圈只
`transform: rotate(var(--spin-angle))`。时钟自己在 `prefers-reduced-motion` 与
页面 `hidden` 时停。

→ 规则 12。

---

## 事故九:切会话时 588ms 长任务

**读数**(CDP `PerformanceObserver` longtask + CPU profiler):

```
「微信 · o9cq800…」  62 · 62 · 142 · 94 · 142 · 94 · 588 · 588ms
1511ms  (program)                    ← 布局 / 样式 / 绘制
  16ms  fitSoftTabs @ Tabs.tsx:43    ← 写属性之后读宽度,强制同步布局
```

**真解(已做)**:`fitSoftTabs` 把 `clientWidth` / `columnGap` 的读取挪到写之前。
大头 `(program)` 那 1.5 秒没定位到(需要更细的 Layout / Paint 分项 trace)。

→ 规则 10。

---

## 事故十:点组头把下面一串标题都选上了

**症状**:点组头展开 / 收起时,下面几个 session 的标题出现反色选区。

**原因**:列表没有 `user-select: none`;按下与抬起之间移动几像素,浏览器开始选字,
而列表里的字是一行行等高标题。

**真解**:加在树容器上一处声明,代价是标题不能拖选复制。

→ 规则 13。

---

## 事故十一:「修好了」其实是「写了段不会执行的代码」

第一次修「折叠后 active 还在」时,加的是 `if (rect.height === 0) 收起`,而那段代码
在一个**永不重跑**的 effect 里。一口咬定修好了,用户复现仍在。

→ 规则 16(以及整份文档的最后一条)。

---

## 一处没有修完的

`fitSoftTabs` 那个 `(program)` 1.5 秒——长任务从 588ms 降了一些,但没消掉。
要定位它需要分项 trace(Layout / UpdateLayoutTree / Paint),`gate:perf` 有现成的
场景⑤c 可参照。
