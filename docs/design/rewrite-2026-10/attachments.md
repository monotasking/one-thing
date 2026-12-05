# 附件:引用不拷贝,模型按能力拿到

状态:10-17 **已落地**(S1.5-b 四笔,排期 §2b 状态行);§7 的拍点按本文写的倾向执行,实现时的出入已就地写进各节。起因是审 S1 时的追问:「messages 里除了文本还有什么?」「文件呢?两家能收文件吗?能对接吗?附件是拷贝了一份还是引用?」用户拍定**用引用**。拍定后 `message/user.attachments` 的形状以本文为准;`environment.md` §4 里「`@` 一个 MCP 资源,内容作为附件进 `message/user`」按本文的引用形落。依赖 `tool-surface.md` 的会话种类与工具集合(引用路只在面上有 `read` 的会话里有;`project.md` 的项目与线程也算)。

**判据**(与 `request-composition.md` 同一套,外加一条):形状一致;缓存(同一附件两次请求字节相同);token 不堆积(大文件不进账本、不在历史里留第二份);对模型诚实(模型看不了的不假装发了,文件变了就说变了);**引用**:附件是用户文件的引用,系统不另存一份,最新的就是最新的。

## 0. 今天的实现

- `send` 只收文字;`message/user.attachments: Ref[]` 永远是空数组;`toModelMessage` 把它当图片段;两只协议类编用户消息时只取文本段 —— 图片即使有也发不出去。所以今天**没有任何非文本的东西到得了模型**。
- blob 库 `sessions/<id>/blobs/`(按 sha256 存)只给超过 64KB 的文本:账本写入时外置成 `{ ref }`,折账原样交出,视图渲染成 `[blob <hash>]`。**顺带发现**:一条超过 64KB 的用户消息,模型今天看到的是这个占位符,不是正文。§3 的解析步顺手修它。
- `Ref { hash, bytes, mime? }` 没有文件名、没有路径。

两家能收什么(10-17 查官方文档):

| | OpenAI(Chat Completions) | Anthropic(Messages) |
| --- | --- | --- |
| 图片 | `image_url`:data URL 或网址 | `image` 块:base64、网址、Files API 的 `file_id`;jpeg / png / gif / webp |
| PDF | `file` 内容块,只认 PDF,`file_data`(base64)或 `file_id` | `document` 块:base64、网址、`file_id`;有页数与体积上限(32MB、100 页) |
| 纯文本文件 | 没有专门的块,当文本发 | `document` 的 text 来源,或 Files API 按 `text/plain` 上传 |
| 先上传再引用 | Files API `purpose: user_data`,一次请求所有文件合计 50MB | Files API 正式版,上传一次拿 `file_id` 反复引用 |
| Word / Excel 等 | 不原生支持 | 同 |
| 工具结果里带图 | 不行,工具结果只能是文字 | 可以,`tool_result` 的 content 可含 image 块 |
| 只认文本的家(DeepSeek) | 一切由我们转成文字 | — |

## 1. 引用的形状

```
Attachment { path: string; name: string; mime: string; bytes: number; sha256: string }
```

- `path` 绝对路径,是**唯一的读取依据**;`name` 文件名,给界面与模型看;`mime` 以后端按文件头嗅探为准(图片、PDF),嗅不出的按扩展名,客户端给的只作兜底;`bytes` 与 `sha256` 在发送时算,是来历与变更检测,**不是**读取依据。
- `send` 的输入 `attachments: ({ path } | { name, mime, data })[]`:有路径的记路径;没有路径的(剪贴板截图、拖进来的内存数据,`data` 是 base64)后端写**一次**到 `sessions/<id>/files/<sha256 前 12 位>-<name>`,再记成路径引用。那是唯一副本,不是拷贝;同样的字节再发一次不重写。
- `send` 当场拒的(具名错误,不开轮):单个文件超过 32MB;是目录;不存在或读不了;`~` 不展开、相对路径不收(客户端自己解析);不是普通文件(设备、管道、套接字);文本内联超过 256KB(§2)。
- `message/user.attachments: Attachment[]`,取代 `Ref[]`。界面 / CLI 显示名字与大小,点开按路径打开;缩略图界面自己按路径读,后端不出缩略图。

## 2. 三类附件、两条路

按 `mime` 分三类:**图片**(png / jpeg / gif / webp)、**文档**(pdf)、**文本**(`text/*`、json / csv / md / yaml / 代码,按扩展名表)。其余的(扩展名不在表里的文本如 `launch.command`、`Makefile`,以及 zip、docx、音视频这类二进制)**不拒**(2026-11-14 改,此前拒「这种文件模型看不了」):记成 `mime: application/octet-stream`,发给模型时一律走内联,编成一个文本段 `<attachment name=… path="绝对路径" mime=… bytes="总字节" truncated="true|false">前 16KB 的文本</attachment>`(`ATTACHMENT_OTHER_TEXT_MAX_BYTES`,在 UTF-8 字边界截);前 16KB 里有 0 字节就当二进制,不放正文,只有 `<attachment … binary="true" />`。**视频**例外(2026-12-03):扩展名是 mp4 / mov / m4v / webm / mkv / avi 的,不发字节也不发那枚空标签,只有一行 markdown 链接 `[名字](绝对路径)` —— 模型看不了视频内容,要看得用工具按那个路径读。转成文本或 PDF 仍是以后一只扩展的事。

两条路,由会话种类与路径决定,核心一个判断:

- **引用路**:会话有工作目录、常驻面上有 `read`、路径在工作目录之内、且是文本(coding 会话与 `project.md` 的项目、线程都满足;chat 会话永远不满足)。用户消息里只放一行
  `<attachment path="src/a.ts" mime="text/x-typescript" />`(路径相对工作目录;不带 bytes,文件随时会变,发送时的大小会误导模型),正文不进请求。模型用 `read` 读,读到的永远是当下版本;内容只以工具结果的形式进账本(那是模型真看到的)。coding 缺省 agent 的规矩里有一句「带 `path` 没正文的附件用 `read` 读」(`tool-surface.md` §5)。
- **内联路**:其余一切 —— chat 会话的全部附件、coding 会话里工作目录之外的文件、以及图片与 PDF(不管在哪)。拼请求时按路径读字节,编成这家的块:图片 → image 块(base64);PDF → Anthropic `document` / OpenAI `file`;文本 → 一个文本段 `<attachment name="报告.csv" mime="text/csv">正文</attachment>`。
- **顺序**:附件段在前,用户的话在后,两家一样(Anthropic 建议图在文前;统一一个顺序,金样只有一种形状)。
- **文本内联上限 256KB**(约六到十三万 token)。超了 `send` 拒,错误里说:coding 会话放进工作目录用 `read`,chat 会话拆小。不静默截断。
- 发送时按会话**当前**模型查一次能力位(§3):收不了图 / PDF 就拒,用户当场知道;中途换了模型走 §3 的占位。

## 3. 解析步:读文件放在拼请求的最后一步

- `modelHistoryOf` 保持纯函数,答 `HistoryMessage[]`:内容段是 **`HistoryPart`**(text / reasoning / `image_ref`(助手产的图)/ `attachment` / `text_blob` / `reasoning_blob`(超过 64KB 外置的思考,签名照带)/ `tool_result_blob` / tool_use / tool_result),引用段不读盘。交给服务商的是另一型 **`ModelContentPart`**(text / reasoning / `image` / `document` / tool_use / tool_result),没有未解析的段,编码器在类型上拿不到它们(10-18 审查后拆开:此前一个联合里混着两种 `image` 形状与三种引用段,编码器只能靶 `'data' in part` 判断、对引用段静默丢)。
- 新增一步 **resolve**(核心,`session/session-attachment-resolve.ts`,IO 注入):`modelHistoryOf` 之后、`view` 变换之前,把引用段换成字节段 —— `image { mime, name, data }`、`document { mime, name, data }`、`text`;**同一步把 `{ ref }` 的 blob 读回正文**(修 §0 的洞)。所以 `view` 变换与压缩看到的是真正文;字节段由压缩自己渲染成 `[附件 name]`,估算也不把 base64 当字数(实现时从「view 之后」挪到「view 之前」:否则压缩转录里超长消息只剩引用段的 JSON,对写摘要没用)。`request.before` 的观察者(预算表、压缩的校准)看到真实大小。
- 校验,每次请求都做:读文件、算 sha256 与记录比。相同 → 原样;**不同** → 内容前面加一行 `[附件 name 在发送后被改过,以下是当前内容]`;**读不到** → 整段换成一行 `[附件 name 已不存在]`。三种都**不让这一轮失败**:变的是用户的文件,不是程序;模型被告知了,就是诚实的。改了与删了都让缓存前缀从那条消息起重算一次,接受。
- 模型能力:`ModelInfo.inputs: { image: boolean; document: boolean }`,文本永远可以。模型收不了的段换成一行 `[图片 name,这个模型看不了]`,不悄悄丢。`claude` 四个模型两格都真;`deepseek` 两格都假;`fake-counted` 两格都真(测试用),`fake-1` 都假。
- 协议类编码字节段:OpenAI `image_url` 的 data URL、`file { filename, file_data }`;Anthropic `image` / `document` 的 base64 source。核心零服务商名,金样钉字节。
- 大小与缓存:字节每次请求重发,两家都按前缀缓存,相同字节就命中;一个 5MB 的 PDF 每轮重传 7MB base64,是带宽不是 token。**Files API** 是以后的优化:协议类按 sha256 在自己的 derived 存 `file_id`,上传一次复用;这次不做。
- 预算表 `request/recipe.budget.segments` 多一段 `attachments`;图片与 PDF 的估算系数写在估算器里,真数校准照旧。

## 4. 失败表

| 情况 | 哪一步 | 结果 |
| --- | --- | --- |
| 文件不存在 / 是目录 / 不是普通文件 / 超 32MB / 文本超 256KB | `send` | 具名错误,不记消息、不开轮 |
| 类型不在三类里(没扩展名、扩展名不认识、二进制) | resolve | 不拒;名字、路径、前 16KB 文本编成 `<attachment>` 段(二进制只有名字与路径;视频只有一行 markdown 链接,§2) |
| 当前模型收不了图 / PDF | `send` | 具名错误,提示换模型 |
| 发送后文件改了 | resolve | 「已改过」一行 + 当前内容;轮照常 |
| 发送后文件删了 | resolve | 「已不存在」一行;轮照常 |
| 中途换成收不了的模型 | resolve | 「这个模型看不了」一行;轮照常 |
| `sessions/<id>/files/` 写失败 | `send` | 具名错误(底层写失败是唯一让 `send` 以非契约错误失败的) |
| 服务商拒收(体积、页数) | request | 照旧是 `request/error`,这一轮失败;上限在 §1 先挡掉绝大多数 |

## 5. 不变量(每条一个会红的测试)

1. 引用路:面上有 `read` 的会话里工作目录内的文本附件,请求里只有那一行、没有正文;模型随后 `read` 读到的是当下版本;面上没有 `read` 的会话同一附件走内联。
2. 内联路:图片进 image 块、PDF 进 document / file、文本进 `<attachment>` 段,附件段在用户的话之前;`encode-v1` 金样两家各一例(夹具用几十字节的 png 与一页 PDF)。
3. 同一附件两次请求字节相同;改了文件 → 带「已改过」行 + 新内容;删了 → 「已不存在」行;三种轮都不失败。
4. 模型不收图:`send` 拒(具名错误);会话中途换成不收图的模型 → 占位行。
5. 剪贴板数据:写一次 `sessions/<id>/files/`,同样 sha256 再发不重写;记录里是路径引用,`data` 不进账本。
6. 超过 64KB 的用户文本进请求是正文,不是 `[blob …]`。
7. 压缩转录里附件只出现名字。
8. `send` 的每条拒绝各一例,都是契约错误码。

## 6. 改动清单与分笔

每笔单独审、单独提交;顺序按依赖。笔 4 依赖 `tool-surface.md` 笔 1 与笔 4。

| 笔 | 改什么 | 动哪里 |
| --- | --- | --- |
| 1 契约与 send | `Attachment` 形;`session.send` 收 `attachments`;嗅探 mime、算 sha256、§1 的全部拒绝;没路径的写 `sessions/<id>/files/`;CLI `chat --attach <path>`(可多个);夹具 `ledger-v1` 加一条带附件的用户消息 | `contract/session-records.ts`、`contract/session.ts`、`contract/shapes.ts`(或新 `attachments.ts`)、`session/session-commands.ts`、`storage/storage-layout.ts`(`files` 一行)、`apps/cli-next/src/cli-next-chat.ts` |
| 2 解析步与能力位 | `ModelContentPart` 的 `attachment` 引用段与三种字节段;resolve 一步(含 blob 回读);sha256 比对与三种占位;`ModelInfo.inputs`,四家声明;`send` 时查能力;预算段 | `contract/stages.ts`、`session/session-model-view.ts`、`provider/provider-base.ts`、`extensions/{claude,deepseek,fake-provider}`、`view-v1` 金样 |
| 3 编码 | 两只协议类编三种字节段;`encode-v1` 金样 | `provider/provider-openai-chat.ts`、`provider/provider-anthropic-messages.ts`、`provider/__fixtures__` |
| 4 引用路 | 面上有 `read` 的会话、工作目录内文本 → 一行;coding 缺省 agent 规矩多一句 | `session/session-model-view.ts`、`extensions/agent/` |

不在这次范围:Files API(§3)、PDF / Office 转文本的扩展、目录附件、MCP 资源 `@`(S3-1 按 §1 的形落)、界面缩略图。

## 7. 待拍的点

1. 引用形 `{ path, name, mime, bytes, sha256 }`;没有路径的数据写一次到 `sessions/<id>/files/` 再引用(§1)。
2. 发送后文件改了 → 注明一行 + 当前内容;删了 → 占位一行;都不让轮失败(§3)。候选:改了或删了就让这一轮失败并提示。我倾向不失败:用户在编码会话里改自己的文件是常态。
3. 模型收不了:发送时按当前模型拒,中途换模型走占位(§3)。
4. 上限:单文件 32MB、文本内联 256KB,超了拒不截断(§1、§2)。
5. 附件段在用户的话之前(§2)。
6. 引用路只给「有工作目录 + 面上有 `read` + 工作目录内 + 文本」;图片与 PDF 一律内联(§2)。候选:工作目录内的图片也走引用路、让 `read` 返回图片。否决理由:OpenAI 的工具结果只能是文字,图进不去,两家形状就不一致了。

## 推理链(按 `design-reasoning-chain` 十环)

| 环 | 问与答 |
| --- | --- |
| 一 | 今天:`send` 只有文字 → 账本 `attachments: []` → 视图当图片 → 编码器只取文本。没有任何非文本到得了模型;>64KB 文本到模型是 `[blob]` |
| 二 | 大头是字节:一张截图 1–2k token,一页 PDF 约 1.5–3k,一份 200KB 文本五到八万 token;重发靠缓存命中不花钱,但窗口硬额度每轮都占 → 上限要定在 `send` |
| 三 | 「拷贝还是引用」的精确约束:账本要能重放模型看过的历史;重放靠的是字节相同,不是靠我们存了一份 → 记 sha256 就能判「还是不是那份」,不需要留副本 |
| 四 | 按「模型能不能自己去读」分两条路:能(coding + 工作目录内 + 文本)就只给路径,不能就内联;再细(按大小决定内联还是引用)省不出 token 却多一种形状,停 |
| 五 | `send` 时做一切能当场拒的(存在、大小、类型、模型能力);拼请求的最后一步才读字节(`view` 变换与压缩不碰字节);编码是纯函数 |
| 六 | 能力位由模型自述(`ModelInfo.inputs`),字节段的编码在协议类,核心只做「引用 → 字节」与占位;mime 分类是一张表 |
| 七 | 八条不变量各一测试;七行失败表 |
| 八 | `message/user.attachments` 落账界面就能画名字与大小;`request/recipe.budget` 多一段附件;改了 / 删了的占位行在界面的轨迹里能看到 |
| 九 | 否决拷进 blob 库(用户拍定;编码会话里拷一份就是冻结过期快照还占磁盘)、否决静默截断大文本(对模型不诚实)、否决 Files API 先行(省带宽不省 token,等真有人传大 PDF 再做,协议类里加不改模型面) |
| 十 | 「除了文本还有什么?」→ 一;「文件呢?能对接吗?」→ 一的对照表;「拷贝还是引用?」→ 三与九;「最好用引用」→ 四(引用路与内联路的分法) |
