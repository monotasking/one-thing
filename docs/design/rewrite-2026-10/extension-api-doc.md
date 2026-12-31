# 扩展的接口文档:从代码生成,让机器保证它全

状态:**已拍定**(用户 12-31 点头,§8 三条按建议)。**第 1–3 步已做完**(未提交),第 4 步没做。

用户的要求:根据现在的代码生成 API 文档,保证它是全的,让 AI 在运行的时候不必看源码,就知道这个库怎么用。

## 1. 现在的问题

造扩展的说明(`extensions/skills/skills-extension-creator.md`)是手写的一页,里面写着「能用的都在这一页」。12-31 拿它和代码逐项对过,这句话是错的:

| 问题 | 例子 |
| --- | --- |
| 写错了 | 说每个处理函数限时 2 秒,其实 `view` 不限时,`request.before` 只有 0.05 秒 |
| 整个没提 | `request.before`、`part.end` 两个时机;存文本、列出、删除;会话的状态、子会话、监听 |
| 只有名字 | `view` 的 `hide` / `replace` / `compact` 是什么形状;`sessions.get` 返回什么 |
| 类型说不出来 | `needsKey: false` 时 `apiKey` 是空字符串;拿不到用量可以不写 |

结果是 AI 写「接模型服务商」时去翻了 onething 的源码。别人的电脑上没有源码,那里它只能猜。安装包里也没有类型文件,只有压过的 `.mjs`。

毛病不在某几句没写,而在**手写的东西没有任何检查**:接口加了一格,说明不会跟着变,也没有人知道。

## 2. 做成什么样

两层。

**说明(skill)**:造扩展时整篇读。只留怎么开始、常用例子、步骤,加一张目录:每块接口一行,写清什么时候要查它。「能用的都在这一页」改成「这里没写的用 `extension api <块>` 查;不用找 onething 的源码」。

**接口文档**:分块,用到哪块查哪块。

```text
extension api                 目录:每块一行
extension api providers       接模型服务商那一块的全部
```

`extension` 这个命令已经有了(`enable`、`log`、`reload`……),只加一个动作。文档跟着后端走,查到的永远是正在跑的那一版。

一块长这样(文字给模型读,用英文):

```text
# providers

api.providers.register(provider: ModelProvider): () => void
  Adds a provider to the model menu. The returned function takes it away again.

ModelProvider
  needsKey?: boolean        Default true. With false, `apiKey` in `stream` is ''.
  models?: OfferedModel[]   Required when the provider has `stream`.
  ...
OfferedModel
  tools?: boolean           false when the model cannot call tools.
  thinking?: { levels: ("off" | "on" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max")[]; default: one of levels }

Rules
  Give `baseUrl` with `format`, or `stream`. Not both.

Example
  ...
```

## 3. 怎么生成

每块由三样拼成:

| 内容 | 从哪来 | 谁写 |
| --- | --- | --- |
| 有哪些接口、收什么、返回什么 | `ExtensionDefinition` 出发能走到的全部类型 | 机器 |
| 限时、能改哪些格、哪些还不能用 | 运行时自己用的表:`STAGES`、`MUTABLE_FIELDS`、`APPENDABLE_FIELDS`、`REMOTE_STAGES`、`MANIFEST_FIELDS_NOT_REMOTE_YET` | 机器 |
| 干什么、要注意什么、例子 | 说明文件 `external-api-notes.md`,一个接口一格 | 人或 AI |

说明不写成代码注释:新后端代码零注释,而且这些字是给模型读的,和别的提示词一样放 `.md`。

**文件**

| 文件 | 是什么 |
| --- | --- |
| `scripts/next-gate/extension-api-gate.mjs` | 生成与检查。`bun run next:extension-api` 重新生成,`next:gate` 里只查不写 |
| `scripts/next-gate/extension-api-topics.json` | 分几块、每块包括哪些入口、哪些先不公开和为什么 |
| `scripts/next-gate/lib/next-type-printer.mjs`、`next-type-shape.mjs` | 把类型写成文字;拿写好的文字倒过来和真接口逐格比。两只各走各的,一只错了另一只看得见 |
| `extensions/external/external-api-notes.md` | 手写的说明:每块与每个时机的规则,每个类型一节、每格一行,最后一行 `plain` 列看名字就懂的 |
| `extensions/external/external-api.md`、`external-api-<块>.md` | 目录与每一块,生成的,提交进仓库,不许手改 |
| `extensions/external/external-api.ts`、`external-command.ts` | `api` 动作:读上面那些文件;`tools` 印这个会话此刻的工具和参数,从 `request.before` 看来的,一轮结束就忘 |

放在 `extensions/external/` 里,现有的打包步骤会把 `.md` 一起带走,不用改打包;也不算进核心大小。

**分块**(带上说明以后的大小,一块最多 1.6 万字符):

| 块 | 内容 | 字符 |
| --- | --- | --- |
| `manifest` | 清单、设置、密钥 | 4.7 千 |
| `moments` | 每个时机的数据、能改什么、限时 | 1.6 万 |
| `sessions` | 会话 | 6.9 千 |
| `conversation` | 一个会话里存了什么:`get`、`task`、`messagesOnBranch` 返回的 | 1.2 万 |
| `models` | 用模型 | 7.2 千 |
| `providers` | 接模型服务商 | 8.2 千 |
| `basics` | 命令、存数据、跑程序、日志、调用别的扩展 | 6 千 |

几块都用到的类型(比如消息)在每块里各写一遍,查一块就够,不用再跳去别处。只有 `conversation` 里那三个大类型例外,别的块写一句「去 `conversation` 看」:加上说明后会话和时机两块都超过上限,而多数扩展用不到它们。因此各块相加比总数大。

试生成时全部去重是 171 个类型、715 个字段和方法、3 万字符。其中会话账本占四分之一,先不公开(§8),不生成。

**生成器要处理的三件事**(都是试生成时真碰到的,直接把源码抄出来不行):

1. 有些类型是从常量或校验规则算出来的,抄原文只有一句 `typeof THINKING_LEVELS`,看不到有哪些档。要展开成最后的样子。
2. 能改哪些格是一串推导(`Patch<S>`),人和模型都读不懂。按时机逐个展开。
3. `PartEnd`、`PartKind` 在时机里和在账本里是两个不同的东西,同名。分块之后各在各的块里;同一块里撞名就报错。

## 4. 怎么保证它全

四道检查,进 `next:gate` 与新后端测试,每次改代码都跑。

| 检查 | 怎么判 | 挡住什么 |
| --- | --- | --- |
| ① 接口没漏 | `ExtensionApi` 和清单的每一格都正好属于一块,或者写在「先不公开」的名单里并说明为什么;生成的类型单独编译得过;和真接口互相能替换 | 漏了一块、漏了一个类型、展开错了 |
| ② 说明没漏 | 每个方法、每个字段都有说明,或者列在「看名字就懂」里;说明里写了而接口没有的也报错 | 加了接口没解释;接口删了说明还在 |
| ③ 没过时 | 重新生成一遍,和提交的逐字相同 | 改了代码没重新生成 |
| ④ 例子能跑 | 文档和 skill 里每段例子都当扩展启动;有行为要证的另写测试 | 例子抄了跑不通 |

① 不能只靠「生成时没报错」:第一次试生成就漏了整个清单,起点选错了,生成器一声没吭。所以要拿生成的结果倒过来和真接口比。

② 里「看名字就懂」的个数打印出来,审的时候看得到,免得把难写的都塞进去。

例子都是一整只能照抄的扩展,写在 `external-api-notes.md` 的「# example <块>」与 skill 里;`moments` 的例子在 skill 里,`conversation` 不配。类型由门查,真启动由测试跑。

例子只写一份:测试直接从 `.md` 里取出来跑,不在测试里再抄一遍。现在说明里的例子和测试里的是两份,会走样。

**机器保证不了的**:说明写得对不对。① 到 ③ 只管有没有。所以类型说不出来的行为,每条配一个测试,先补这几条:

- `needsKey: false` 时 `apiKey` 是空字符串
- `end` 不写 `usage` 按 0 算
- 发给 `stream` 的消息里会有思考内容、文档和工具返回的图片
- 两只扩展改同一格会冲突,只许追加的格不会;`contribute` 例外,按 `extension-protocol-v2.md` §5.2 的次序来
- 工具前后两个时机连错三次停 1 分钟;别的时机连错三次停掉这只扩展

## 5. 陌生能力演练

假设以后给扩展加一个 `api.clipboard`。要改的是:它自己的接口与实现、说明文件里它那几格、`extension-api-topics.json` 里归到哪一块的一行,再重新生成。生成器和检查里不出现任何能力的名字。漏了哪一样,① 或 ② 就红。

## 6. 不做的

- **启用时检查类型**。要把 TypeScript 整个装进安装包。现在写错字段会在启用或运行时报错,AI 照着改,够用。
- **给编辑器用的 `.d.ts`**。生成的东西能顺手给出来,但现在没有人用编辑器写扩展,有人要再加。
- **接口本身不改**。写文档时发现别扭的地方记下来,另外谈。

## 7. 分步

| 步 | 做什么 | 完成标志 |
| --- | --- | --- |
| 1(12-31 做完) | 生成器、分块、检查 ① 和 ③ | 故意删一个接口、漏归一块、改一个类型不重新生成,三种都红。实做七种漏法,自检里每次都真跑一遍 |
| 2(12-31 做完) | 写说明与规则,检查 ②;补 §4 那几条行为测试 | 每一格都有说明或列为「看名字就懂」;行为测试全过。实做 595 格,234 格列为看名字就懂 |
| 3(12-31 做完) | `extension api` 命令;skill 瘦身、改掉写错的;检查 ④ | 打包产物里查得到每一块,和源码里的逐字相同;skill 比现在的 1.6 万字符短。实做 9 千字节;`terms` 例子两次存盘会倒过来、丢一条,一并改了 |
| 4 | 挡住源码,真模型实测 | 见下 |

第 4 步出四道题,专挑这次漏掉的:

1. 自己收发的服务商,不要钥匙,不给用量,有一个不会用工具的模型
2. 发给模型之前,把历史里很长的工具结果换短
3. 一个命令,答出它在哪个会话、哪个目录里跑
4. 每轮结束把用量存下来,能列出、能删

每题 3 遍。12 遍至少过 11,**没有一遍去找源码,也没有一遍去读安装包里的程序**(程序挡不住,扩展自己要用它跑起来,所以按命令逐条查),并记下每遍查了哪几块、用了几次工具。按记喝水那次每遍约 $0.01 算,大约 $0.12–0.25;跑之前再报一次。

## 8. 已拍定(用户 12-31)

1. **每个字段都要有说明**。名字一看就懂的列进「看名字就懂」免写,个数打印出来。
2. **账本先不公开**。`api.ledger` 与 `sessions.observe`(收到的也是账本记录)列进「先不公开」,目录里说一句「还没定下来,别用」。写进文档就等于答应以后不随便改。
3. **各个工具的参数当场列**:`extension api tools` 给出这个会话里的工具和参数,第 3 步做。先看能不能从已有的接口取到这份名单,取不到就先写明最常用的几只。

## 9. 第 1 步做的时候发现、留给第 2 步的

光看类型会让人以为能用,其实对外部扩展不生效或有限制,说明里要写:

前两条已写进说明;第三条第 3 步已去掉。

- 清单的 `family`、`settings.scope`、`settings.migrate` 传不到后端,写了没用(`extension-sdk-guest.ts` 的 `onWire` 只带走别的几格)。
- 清单的 `stages` 里列得出 `settings` 与 `memory`,外部扩展登记不了这两个时机。
- 现在的 skill 说 `@onething/contract/*` 都能引。那是几十个内部文件,都没进接口文档;瘦身时去掉这句,或只留要用的。
