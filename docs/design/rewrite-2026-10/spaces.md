# 空间:会话、设置、凭证按空间分开(10-23)

状态:10-23 用户拍定(交接 U49,SP-2 的落法 U51,空间收尾的几条行为 U52);SP-1、SP-2(2a / 2b / 2c)、SP-3、SP-3b 已落地(10-23),界面在 S4,分笔见 §8。

起因:用户在旧后端里用着「凭证分空间」,新后端没有空间概念。用户拍「把空间做成新后端的正式概念:会话、设置、凭证都按空间分开」。旧后端 08-13 的共识(`docs/design/workspace-spaces-2026-08.md` §2)大体沿用:作用域模型而不是换数据目录、切换像 Arc 一样所有空间同时活着、凭证严格隔离不回落、新建空间可复制。

**判据**:后端没有「当前空间」这种全局状态 —— 每个请求要么带空间 id,要么带会话 id(会话知道自己属于哪个空间);哪些设置按空间分由设置节自己声明(能力自述),核心不点名任何一节;隔离做到 AI 那一侧(AI 在一个空间里看不到另一个空间的会话与项目)。

## 1. 空间

- 一个空间 = `{ id, name, createdAt, copiedFrom, deleting }`,登记在核心的空间清单 `spaces.json` 里。自带缺省空间 `default`(名字「默认空间」):能改名,不能删。id 只收安全字符(同会话 id,`[A-Za-z0-9_-]`),不给由后端生成;名字可以重;删完的 id 可以再用。
- 契约 `spaces`:`list`、`create { name, id?, copyFrom? }`、`rename`、`delete`。
- **新建**:空白开始,或从某个空间复制 —— 复制它按空间分的设置与凭证,是拷贝,之后两边互不影响。顺序:先删掉 `spaces/<id>/` 下可能的残留;给了 `copyFrom` 按登记顺序拷各类内容,再按登记顺序在新空间打开各类内容(`SpaceContent.open`),都成了才写进清单。中途失败答 `SPACE_CREATE_FAILED`(哪一类、`copy` 还是 `open`、为什么),已拷已开的按登记的逆序清掉、删 `spaces/<id>/`,清单里没有它,同一个 id 可以再建。后端起来时(装配处 `spaces.start()`)先删掉 `spaces/` 下不在清单里的目录(上次建到一半崩了留下的),再在每个没在删的空间打开各类内容。
- **删除**(用户 10-23 拍「连会话一起删」):缺省空间不能删;删一个空间 = 它的每个会话都按 U47 的软删除处理(正在跑的先中止、后台命令停掉、临时文件删掉),它的设置与凭证文件直接删掉(钥匙不留在盘上),再从空间清单里去掉。界面上要二次确认。
- 删除的顺序与失败:先在清单上标 `deleting` 并写盘(从此不能往里建会话、改名、拿它复制),再按登记的逆序清各类按空间分的内容(核心不点名,各类在装配处登记一行 `SpaceContent { name, open?, copy?, remove }`;今天按设置、凭证、扩展作用域、会话、Job 的顺序登记,所以删的时候先取消这个空间没结束的 Job、再软删会话、再撤扩展在这个空间登记的服务商、监听与定时器、再关凭证(连这个空间在等的登录一起取消)、最后关设置),最后删 `spaces/<id>/` 整个目录(删目录那一步失败时 `step` 是 `files`),都清完才从清单去掉。中途失败答 `SPACE_DELETE_INCOMPLETE`,空间留着 `deleting`(重启后也是),再删一次接着删。

## 2. 按空间分的与全局共享的

| 按空间分 | 全局共享 |
| --- | --- |
| 会话(建时定下,不能挪;项目里的线程跟项目) | 扩展的开关(U52 ④,等真有「某个空间不要这只扩展」再做) |
| 服务商设置(自定义端点、端点档位这类) | 界面偏好(主题等,U48 ①) |
| 凭证池(严格隔离,不回落) | 模型目录 |
| agent 选择(每种会话用哪只) | MCP 服务器(用户拍「MCP 共享」) |
| 流程与定时任务(Job / 定时器) | 权限:YOLO 缺省值、命令规则(本来就按工作目录记) |
| 笔记库(用户拍「笔记库分」,`notes.md`) | 主密钥 |
| 用量统计按空间可分 | 扩展的共享文件(`ext/<扩展>/`) |
| 扩展按空间的文件(`spaces/<id>/ext/<扩展>/`,扩展按「每一样」自己选,U52 ③) | 微信的账号与登录 |

会话不能在空间之间挪(用户拍「按推荐」):挪过去会换用另一套凭证与设置,项目还得连着线程一起挪,以后有需要再加。

## 3. 会话

- `session/created` 多一格 `spaceId`;没有这一格的旧记录算缺省空间。`session.create` 入参多 `spaceId?`(缺省 `default`);线程跟项目走(不写就是项目的,写了不同的拒 `THREAD_SPACE_MISMATCH`,同工作目录的规矩);渠道会话(微信)落在哪个空间由微信扩展的一项全局设置 `wechat.space` 决定,缺省 `default`,整个微信只落在一个空间:联系人的「当前会话」只在这个空间里找(他在这里最新建的、没归档没删的那个),改了 `wechat.space` 当场生效,新空间里没有他的会话就新建一个(U52 ①);设的空间不在或正在删时回落缺省空间、记一行 warn,`wechat.status` 的 `space` / `spaceProblem` 看得出来。
- 会话索引与会话卡片带 `spaceId`;`session.list` 可按空间筛,不给列所有空间的。
- AI 一侧的隔离:项目块(`projects:`)、`project_send` 的项目匹配、线程看板,都只认同一个空间里的会话(线程看板列的是项目的子会话,线程跟项目走,天然同一个空间);扩展经 `api.sessions.list` 查会话时显式给空间(从 `ctx.spaceId` 或 `api.sessions.spaceOf` 拿),不给列所有空间的。

## 4. 设置

- 每个设置节在清单里声明 `scope: 'global' | 'space'`,缺省 `global`。全局节存在今天的 `settings.json`;按空间的节每个空间一份,存在 `spaces/<id>/settings.json`,缺省空间的那份留在根下的 `settings.json`(U51,零迁移)。
- 设置契约(`get` / `patch` / 列表)对按空间的节要带 `spaceId`(缺省 `default`;给了就必须是清单里没在删的空间,否则 `SPACE_NOT_FOUND` / `SPACE_DELETING`,全局节不按它分);每行带 `scope` 与值是哪个空间的 `spaceId`(全局节 `null`);`settings.changed` 信号带上空间 id(全局节 `null`)。
- 扩展读设置:按空间的节要显式给空间(`api.settings.in(spaceId)`,`spaceId` 从阶段上下文、工具上下文里拿;按空间登记服务商时用 `space.settings`),不靠隐式的「当前会话」;不给空间读按空间的节直接报错,不回落缺省空间(U51)。阶段上下文 `StageContext`、会话环境 `SessionEnvironment`、工具上下文 `ToolContext` 与工具调用作用域都带 `spaceId`;`api.settings.onChange` 的第三个参数是哪个空间,`api.settings.in(spaceId).onChange` 只收那个空间(与全局节)的变化。扩展调辅助模型 `api.models.complete` 给 `sessionId` 就用那个会话的空间,不在会话里要给 `spaceId`,不给报错。
- 一开始声明为按空间的节:服务商相关的(`openai-compatible` 的端点、kimi / qwen / zhipu 的端点档位、核心的思考档位表 `models`)、`agent`、`timer`、`notes`。其余照旧全局;以后某一节要改成按空间,改它自己的清单一行。

## 5. 凭证与服务商

- 每个空间一个凭证池,用同一把主密钥加密,存在 `spaces/<id>/credentials.json`(缺省空间的留在根下的 `credentials.json`);`credentials.*` 契约带 `spaceId`(不给是 `default`,给了必须是清单里没在删的空间),信号载荷也带;凭证 id 只在一个空间里唯一,所以带 id 的命令都靠 `spaceId` 找;OAuth 登录也按空间(ChatGPT 订阅登在哪个空间就只在哪个空间可用),同一家同一时刻只能有一次在等的登录,不分空间(回调端口是那一家固定的)。扩展自己存的密文(`api.secrets`,今天只有微信)全局,存在根下的 `credentials.json`,任何空间的 `credentials.list` 都列上、`remove` 给哪个空间都删得到;`api.secrets.status()` 问的是它。
- 主密钥:读到的钥匙记在内存里,几个空间的池子只问一次钥匙串;同一时刻只铸一把;盘上已经有加密的池子而钥匙读不到时不另铸(答已锁定 `key-missing`),免得空白空间铸出第二把、把丢了钥匙的旧池子永远锁死。
- 环境变量里的钥匙只在缺省空间生效;口令导出 / 导入一次一个空间;复制空间时 OAuth 登录只拷账号不拷令牌,新空间要重新登录(刷新令牌会轮换,两边共用会互相作废);删空间只删本地,不联网注销(U51)。
- 服务商实例按空间各建一份(钥匙与端点都可能按空间不同):核心的服务商登记表是两层「空间 → 服务商」。扩展经 `api.spaces.each(space => …)` 对每个空间登记(现在的与以后新建的都跑,空间删了或扩展停用时跑 `space.onDispose`),`space` 上有那个空间的 `settings`、`credentials`、`providers`;顶层的 `api.providers.register / registerWithApiKey / registerWithOAuth` 就是「每个空间登记一份」,所以只要钥匙的服务商扩展不用改。查余额的查法与 OAuth 登录流程全局只登记一次。端点由设置定的(`openai-compatible` 的端点、kimi / qwen / zhipu 的档位)设置节声明 `scope: 'space'`、改用 `api.spaces.each`;`openaiCompatible.endpoints` 带 `spaceId`。
- 一次模型请求属于某个会话,就用那个会话所在空间的凭证池与服务商设置;换模型的校验、附件能力检查也按那个空间。`models.list` 带空间,列这个空间里登记着的服务商与模型,没钥匙或没登录的服务商照样列(发请求时才答没有钥匙)。
- 扩展读钥匙要显式给空间:`api.credentials.in(spaceId)` 或 `space.credentials`;`api.models.info(providerId, modelId, where)` 的 `where` 必填,给 `{ sessionId }` 或 `{ spaceId }`,按那个空间答。

## 6. 其余功能跟着空间走

- Job 与定时器带空间,它们建的会话落在同一个空间:`job/created` 记 `spaceId`(旧账没有的算缺省空间),`job.start` 入参 `spaceId?`(缺省 `default`),call 节点的辅助请求也按 Job 的空间发;`job.list` 可按空间筛。图里写的会话(run / fanout 的 `session.id`、新建会话的 `parentSessionId`、等账本的 `sessionId`)都要在 Job 的空间里,不在就拒 `WORKFLOW_INVALID`,逐处写明节点、会话与它所在的空间(U52 ②)。定时器设置 `scope: 'space'`,到点起的 Job 落在定时器所在的空间;扩展起 Job 要显式给空间(`api.jobs.start(…, { spaceId })`),分叉对比的 Job 落在会话所在的空间。删空间时它没结束的 Job 记成取消(原因「空间 <id> 删了,Job 跟着取消」,账本留着),它的定时器跟着停、设置文件跟着删。定时器的状态(处理到收件账本哪一条、每条最近起的 Job、这份状态从哪一条起算 `since`)存在按空间的文件里,空间删了跟着没了;同一个 id 删了再建,从建的那一刻起算,不继承旧的 fired 与 `lastJobId`。
- 扩展按空间的文件(U52 ③):`api.storage.in(spaceId)` 与 `space.storage`,和 `api.settings.in` 一样必须显式给空间,放 `spaces/<id>/ext/<扩展 id>/`,种类(truth / derived)照 `api.storage` 的规矩;共享的 `api.storage` 不变。删空间随 `spaces/<id>/` 一起删,不另登记 `SpaceContent`;复制空间不拷。读写过扩展作用域的门:空间没开或已关答 `SPACE_NOT_FOUND`;关空间时先拒新的读写、再等在跑的那几次做完,所以收尾里晚到的写被拒、删掉的目录不会被重新建出来;`space.storage` 钉在那一次打开上,同一个 id 删了再建也不放行。
- 用量:费用记录本来就在每个会话的记录里,汇总多一个按空间的维度(`cost.usage` 的 `by: 'space'`,入参 `spaceId?` 只算那个空间;每笔请求算在它所在会话的空间名下)。
- 笔记:笔记库按空间配,环境块列出的是会话所在空间的笔记库(`notes.md` 落地时照这里做)。
- CLI:全局参数 `--space <id>`,填进入参里有 `spaceId` 一格的命令与查询(自己写了的不动);不写就照后端的缺省:建会话落缺省空间,列会话列所有空间。
- 旧数据不迁移(U3);新后端已有的会话都算缺省空间。

## 7. 保证(写成测试)

1. 没有 `spaceId` 的旧记录折成缺省空间;新建会话带空间,线程跟项目。
2. `session.list` 按空间筛;项目块、`project_send`、线程看板看不到别的空间。
3. 按空间的设置节:两个空间各改各的,互不影响;在会话里读到的是那个会话空间的值;全局节两个空间读到同一份。
4. 凭证:A 空间的钥匙在 B 空间的会话里用不上,也不会回落;`models.list` 按空间不同。
5. 新建空间复制:设置与凭证拷过去,之后改一边另一边不变;空白开始就是空的。
6. 删空间:它的会话全部软删、正在跑的被中止、后台命令被停,设置与凭证文件不在盘上了,别的空间不受影响;缺省空间删不掉。
7. Job / 定时器建的会话落在它自己的空间。
8. Job 的图写了别的空间的会话就拒;微信的当前会话只在落点空间里找,改了设置当场生效。
9. 扩展按空间的文件:删空间随目录删、复制不拷、关了的空间读写答 `SPACE_NOT_FOUND`、晚到的写不会重建目录;定时器状态随空间删,同一个 id 再建不继承。

## 8. 落地分笔

- **SP-1 空间与会话(核心)**(10-23 已落地):空间清单与契约(含复制与连会话删除的骨架)、会话的 `spaceId`、列表按空间筛、CLI `--space`。
- **SP-2 设置与凭证按空间**(10-23 已落地,分三笔:2a 空间生命周期与设置(`SpaceContent.open`、`spaces.start()`、建空间失败回滚 `SPACE_CREATE_FAILED`、逆序清与删目录、设置节 `scope`、按空间存取与契约、核心的思考档位表 `models` 按空间、上下文带 `spaceId`、`api.settings.in`);2b 凭证(`CredentialsPools`、主密钥缓存与只铸一把、契约与信号带 `spaceId`、登录 / 余额 / 导出导入按空间、`api.secrets.status()`、CLI `login --space`);2c 服务商与模型(两层服务商登记表、`api.spaces.each` 与扩展作用域、顶层登记每个空间一份、模型请求与校验按会话的空间、`models.list` 按空间、kimi / qwen / zhipu / openai-compatible 改成按空间,含原排 SP-3 的服务商端点设置)。Job 的辅助模型请求暂按缺省空间,SP-3 换成 Job 自己的空间)。
- **SP-3 扩展跟上**(10-23 已落地):agent 设置按空间(`agent.list` / `agent.activate` 带 `spaceId?`,会话按自己空间的设置选 agent)、threads 的项目块与 `project_send` 只认同一个空间的项目(`api.sessions.list` 显式给空间,另加 `api.sessions.spaceOf`)、微信 `wechat.space` 与回落缺省空间、`cost.usage` 按空间分与筛(`usage.json` 版本 2)、Job 带空间(`jobs-index.json` 版本 2;Job 的辅助模型请求换成 Job 自己的空间)、定时器设置按空间、删空间时取消它没结束的 Job(登记成一项 `SpaceContent` jobs)。
- **SP-3b 空间收尾**(10-23 已落地,U52):微信的当前会话只在 `wechat.space` 落点里找;Job 的图写了别的空间的会话就拒;扩展按空间的文件 `api.storage.in` / `space.storage`;定时器状态搬进按空间的文件(旧的共享状态文件不读、激活时删掉);扩展开关不按空间。
- 界面(空间切换器、按空间筛的列表、设置页按空间)在 S4。
