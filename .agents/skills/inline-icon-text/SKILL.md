---
name: inline-icon-text
description: 做行内「图标 + 文字」时用 —— 文件引用 chip、正文链接、状态标记。判据覆盖基线对齐、视觉居中、图标尺寸与字号、官方 logo 与字标的取舍、inline-flex 的基线、overflow:hidden 的裁切，以及怎么在真实 DOM/像素上量。症状：「图标跟文件名不齐 / 链接和正文对不齐 / 图标像圆角贴纸 / g 被截断 / 换 inline-flex 后基线跑了」。
---

# 行内图标 + 文字

这份是从 2026-11-25 文件图标那一轮里抽出来的，不是通用排版教程。每条都对应一次真实的返工。

## 0. 先定「对齐」是哪一种

同一个界面里至少有三种「居中」，必须让用户选一个，别自己替他拍：

1. **baseline 对齐**：文字基线跟外面正文同一条；`g` 的下伸部自然低于基线。
2. **x-height 居中**：图标中心对文字小写字母的视觉中心；最像「嵌在字里」。
3. **整条链接盒居中**：图标 + 文件名作为一整块，盒中心对正文可视中心；文字基线会偏。

**判据**：先问「你对的是 baseline、字面中心，还是整块盒中心？」  
**验证**：三种目标用同一个 DOM 量出来会得到三个不同的数，不能混着说「对齐了」。

## 1. 外层用 inline-flex，管内部；vertical-align 管整体

行内 chip 的稳定结构：

```css
.chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  vertical-align: -0.14em; /* 整条链接对正文的偏移，按字体实测 */
}
.icon { width: 1em; height: 1em; flex: none; }
.name { line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
```

- `align-items:center` 只管 **chip 内部**：图标和名字在盒子里上下居中。
- chip 整体和外面正文的关系，用 **`vertical-align` 一个值**控制，不要拆成给图标 `transform`、给名字 `vertical-align`。
- `vertical-align: middle` 不是「行盒中心」：CSS 定义是 **baseline + 父级 x-height 的一半**。要整块盒中心，必须用实测长度值。

**反面**：给 `.icon` 加 `transform: translateY(...)` 去补。它只移动视觉、不改布局，换一个 logo 或换字号就再次错位。

## 2. inline-flex 的 baseline 由第一个 flex 项给

有图标时，`inline-flex` 的 baseline 往往变成图标的底边（或它的盒底），不是 chip 里文字的基线。  
所以「chip 内文字看着对，chip 和正文却错开」经常是这条。

**处理**：
- 要么把 chip 整体用 `vertical-align: <length>` 挪到目标位置；
- 要么别用 inline-flex，回到 `display:inline` + 图标 `inline-block` + `vertical-align`；
- 不要同时用 `inline-flex` 和一堆子项 `vertical-align` 猜。

## 3. overflow:hidden 会把基线改成盒底

`inline-block` 一旦 `overflow` 不是 `visible`，它的基线就是**下外边距缘**，不是文字基线。  
这是「引用文字和外面正文怎么都对不齐」的结构性原因。

**如果同时要 ellipsis**：

```css
.name {
  display: inline-block;
  max-width: 22ch;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.25; /* 20px：给 g 的下伸部留位置 */
  vertical-align: -0.28125em; /* 把盒底压到 baseline 下 4px */
}
```

- `line-height:1` + `overflow:hidden` 会把 `g` 的下伸部直接裁掉。
- 行高设成 1.25（20px），再用 `vertical-align` 把文字基线挪回正文基线。
- 数值随字体/字号变，必须实测，不要抄。

## 4. 官方彩色 logo 和「像连续文本」不能同时成立

- VS Code 的文件图标主题长在**固定 16×16 槽位**里（树、tab、面包屑），不在正文里。
- 正文里塞彩色 logo，盒子可以对齐，但图形本身是贴纸：TS 的官方 logo 有底色方块，白色字母还偏下。
- 要「像文本」：用单色线形 glyph，颜色 `currentColor`。
- 要「官方 logo」：接受它是块图形，只保证盒子和整条链接对齐。
- 不要把它说成「不可能」；准确说法是：**不改 logo，就不可能既保持官方原样又像普通字形**。

## 5. 图标尺寸跟字号走，但每个资产的 viewBox 不统一

- 图标盒子用 `1em`（随字号），不要写死 16px。
- Material Icon Theme 的图标原始尺寸有 16 / 24 / 32；Devicon 是 128。全按 32×32 画，16×16 的图标会缩在左上角，看起来又小又高。
- 生成 pack 时必须用**每个 icon 自己的** `width` / `height` 作为 viewBox，或先把 viewBox 收到 ink bbox。

## 6. 不要用截图代替测量，也不要把窗口留给用户

**这次最恶心的部分**：在用户正跑着的窗口上反复截图、打开 preview、连调试端口，最后窗口留给用户关。

以后：

- 不在用户运行中的窗口上做视觉实验，除非用户明确允许。
- 不 `open` HTML/PNG，不把预览窗口留给用户。
- 允许只读检查时，只读 computed style / rect，不点、不改、不截图到用户桌面。
- 自己起的进程、临时文件，结束前自己收掉。

**真实测量**（不需要截图，或截图只在内存/临时目录里分析）：

```js
// 零宽基线标记：top 就是 baseline
const mark = document.createElement('span')
mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline'
parent.insertBefore(mark, chip)
const baseline = mark.getBoundingClientRect().top
mark.remove()
```

- 比较 chip 文字的 baseline vs 外面正文的 baseline。
- 用 `canvas.measureText` 拿 `actualBoundingBoxAscent/Descent`，算文字可视中心。
- 用 `getBoundingClientRect` 拿图标/名字/整条 chip 的盒子。
- 要视觉像素，就截到临时文件后用像素 bbox 分析，**不要打开**。
- 量完要报数字：`差 0.0x px`，不是「应该对了」。

## 7. 流程：一次只改一个变量

1. 先写清楚目标（baseline / x-height / 盒中心）。
2. 量当前值，记下来。
3. 只改一个 CSS 变量（`vertical-align` 或 `line-height` 或 `display`），再量。
4. 去掉所有临时 `transform` / `!important` / 猜测值。
5. 单测 + typecheck；视觉用真实 DOM 数字收尾。
6. 用户确认后停手，不再“顺手优化”。

## 8. 交卷前自检

- [ ] 对齐目标写清楚了吗？
- [ ] 量的是**整条链接**，不是只量图标？
- [ ] 图标和名字在 chip 内部对齐？
- [ ] 整条 chip 和正文对齐？
- [ ] `g` / `y` / `p` 的下伸部没被 `overflow:hidden` 裁？
- [ ] 图标尺寸跟字号同档？每个 asset 用自己的 viewBox？
- [ ] 没有 `transform` 微调图标？
- [ ] 没有把预览窗口/截图留给用户？
- [ ] 报的是数字，不是「应该对齐了」？

具体事故与逐次读数在 `references/incident-2026-11-25.md`。

## 9. 字体自适应的边界

| 变化 | 会不会自适应 | 说明 |
| --- | --- | --- |
| 字号变大/变小 | 会 | `1em` / `-0.14em` / `line-height:1.25` 都按 em 缩放 |
| 浏览器缩放 | 会 | 整体按 CSS 像素缩放 |
| 换字体家族 | 不完全会 | 位移是按某个字体的 x-height / ascent 量的；换字体要重测 |
| 换图标包 / logo | 不会 | logo 自己的墨迹重心不同，CSS 不知道 |

- 想要跨字体自动适配，只能用 `vertical-align: middle`（浏览器按父级 x-height 算），但它对的是 x-height 中心，不是「整条链接盒中心」。
- 要保「整条链接盒中心」，就把位移做成主题/字体相关的 token，或换字体时重测一次。
- 不要承诺「全字体绝对齐」。承诺「当前字体、当前字号下差 0.0x px」。

## 10. 0.0156px 是布局精度，不是没对齐

- Chromium 的布局单位是 `LayoutUnit`：**1/64 px = 0.015625px**。
- `em` 算出来是小数（`-0.14em × 16px = -2.24px`），字体 ascent/descent 也是小数。
- `getBoundingClientRect` 返回布局后的精确值，所以会出现 `-0.0156px` 这种数。
- 在 2x 屏上是 **0.031 设备像素**，比一个物理像素的 1/32 还小，视觉上就是零。

判据：`< 0.1px` 当零，不要为了字面上的 `0.0000` 把字体、行高、偏移全改成整数——字体度量仍然是小数，最后还是会落回 1/64 格。

## 11. 用户说「不对」时，先怀疑测量对象

这次最贵的返工不是 CSS，是**量错了对象**。

顺序应该是：

1. 用户说不对 → 先问「你说的是 baseline、x-height，还是整条盒中心？」
2. 确认量的是**整条链接**，不是只量图标。
3. 再怀疑字体、行高、overflow、flex 基线。
4. 最后才怀疑 HMR / 缓存 / 旧渲染。

不要第一反应说「你看到的是旧的」或「HMR 没刷新」。  
也不要用「应该对了」交卷，报数字。

## 12. 止损线

- 同一个视觉问题改到第三轮还没对齐，停下来重新定义目标，不再继续微调。
- 用户说「先这样」/「累了」就停手，不再顺手优化。
- 每轮只改一个变量；改完量一次；量完把 `transform` / `!important` / 临时偏移清掉。
- 自己起的进程、临时文件、预览窗口，结束前自己收。
