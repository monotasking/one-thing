/**
 * 中文文案字典 —— 全仓 UI 文案的**唯一来源**,也是 MessageKey 的定义处。
 * `as const` 让 key 集合在类型层固化:en.ts 少一条就编译期报错。
 *
 * 键名按「面」分组(common / topbar / composer / dock / item / stage / pinned /
 * settings / browser / expose / list / search / quicklook / kind / card / shortcut),
 * 组名即语义,不按文件分 —— 同一句话在两处出现时只该有一个键。
 * 插值占位是 {name} 形,替换规则见 index.ts 的 format()。
 */
export const zh = {
  /* ── 通用 ─────────────────────────────────────────────────────────── */
  'common.close': '关闭',
  'common.closeTab': '关闭 {label}',
  'common.confirm': '确定',
  'common.cancel': '取消',
  'common.help': '说明',
  /** 外壳的一级标题。只念不看(.visually-hidden)—— 一张没有 h1 的页,
   * 读屏软件的「按标题跳」那一手从第一步就落空。 */
  'a11y.appTitle': 'onething 工作台',

  /* ── 顶栏 ─────────────────────────────────────────────────────────── */
  'topbar.newSession': '新会话',

  /* ── 顶栏 agent 切换器 ────────────────────────────────────────────── */
  // 「默认助手」是名册里查不到 id=default 那条记录时的兜底名 ——
  // 名册给了名字就用名册那份,这一句只在它缺席时出面。
  'agent.default': '默认助手',
  'agent.menuLabel': 'Agent 切换器',
  'agent.rosterUnavailable': '名册不可用',
  'agent.manage': '管理 Agents…',
  'agent.switchFailed': '切换 Agent 失败',
  /* 模型切换失败(上行没被后端认下)—— 药丸会变回原来那个,所以这句话要说出来。 */
  'model.switchFailed': '切换模型失败',
  /* 思考档位没写进去(S4-b 笔 8,新后端的 `models.setThinking` 被拒)—— 阶梯会退回原来那一档,所以这句话要说出来。 */
  'model.thinkingFailed': '思考档位没改成',

  /* 点会话列表一行是什么意思(C2,设计 session-continuity-2026-09.md §4.2)。
   * 三档的名字说的是**结果**不是机制 —— 用户看的是「点完屏幕上多不多一格」。 */
  'sessions.openMode': '点会话时',
  'sessions.openModeHint': '在左边的会话列表里点一行,那一下开在哪儿',
  'sessions.openMode.preview': '预览',
  'sessions.openMode.newTab': '新标签',
  'sessions.openMode.replace': '替换',

  /* ── 斜杠命令(命令名 / 说明 / 用法都来自 core 的注册表,是**数据**不进字典;
   *    这里只有壳自己要说的那几句)────────────────────────────────────── */
  'command.done': '{name} 完成',
  'command.failed': '{name} 没能执行',
  /* 用法那句原样来自注册表的 `usage`,这里只包一句「用法:」。 */
  'command.usage': '用法:{usage}',
  'command.needsSession': '这条命令需要先有一条会话',
  'command.cdDone': '工作目录已改为 {path}',
  /* 压缩是**发出去就完** —— 结果以一张卡落在会话里,壳没有第二块地方画进度。 */
  'command.compactStarted': '已请求压缩上下文',
  'command.compactFailed': '压缩没有发出去',
  /* S4-b 笔 9:新后端的 `/compact`(`historyCompact.compact`,压完才回)在飞时挂的那一句、压成之后那一句,与没压成
   * 时按错误码说的人话;`/cd`(`session.setWorkdir`)没换成时按错误码说的人话。 */
  'command.nextCompacting': '正在压缩上下文…',
  'command.nextCompactDone': '上下文已压缩',
  'command.nextCompactRunning': '这一轮还在跑,先停止再压缩',
  'command.nextCompactNothing': '最近 4 轮原样保留,还没有可压的',
  'command.nextCompactStale': '会话刚有新动静,再压一次',
  'command.nextCompactFailed': '压缩没成:写摘要的请求失败,或压完仍超过上限',
  'command.nextCdNotAbsolute': '工作目录要写绝对路径',
  'command.nextCdNotFound': '没有这个目录',
  'command.nextCdChat': '聊天会话没有工作目录;要工作目录就建编程会话',
  'command.nextCdThread': '线程的工作目录跟着项目,不能单独换',
  'command.nextCdProject': '项目里还有线程,先删线程再换目录',
  'command.nextCdRunning': '这一轮还在跑,先停止再换目录',

  /* ── 输入框(Composer 形态学:本体行 / 抽屉槽 / 状态条 / ask 形态 / 附件) ── */
  'composer.placeholder': '说点什么…( @ 文件 · / 命令 )',
  'composer.send': '发送',
  /* 忙态下发送键换的那句 aria-label。它说的是**动作**(停下这一轮),
   * 不是状态(「正在生成」)—— 读屏读到的必须是按下去会发生什么。 */
  'composer.stop': '停止生成',
  /* Esc 两段式停止的预备话(08-31 拍板对齐 Vue 口径):有草稿时占位符不可见,预备即静默。 */
  'composer.escStopHint': '再按一次 Esc 停止生成',
  'composer.attach': '添加附件',
  'composer.workdir': '工作目录:{path}',
  'composer.workdirUnset': '选择工作目录',
  'composer.attachments': '附件',
  'composer.removeAttachment': '移除附件',
  'composer.model': '选择模型:{name}',
  /*
   * 药丸带着档字时的无障碍名(09-05 庚复审补)。屏幕上药丸右半画着「· 高」,
   * 而 `composer.model` 只念模型名 —— 读屏的人因此听不到「此刻想得多深」,
   * 那正是这枚药丸新长出来的那半格意思。`{level}` 用的就是屏幕上那一个词
   * (`THINKING_LABEL_KEY` 那张表),眼睛看到的与耳朵听到的是同一份事实。
   * 不思考的型仍走上面那条 —— 不念一个「思考 无」出来。
   */
  'composer.modelWithThinking': '选择模型:{name},思考 {level}',
  /* 三层事实都答不上来时药丸上那句话 —— 不拿一个默认模型名去顶。 */
  'composer.modelUnset': '选择模型',
  'composer.modelSearch': '搜模型或 Provider…',
  /* ── 思考档位(09-05 庚:药丸右半 + 抽屉右栏那条竖排阶梯)──────────────
   * 档名是**六档 + 关**,与 `ThinkingEffort` 一一对应;注是一句手感,不是参数说明。
   * 它们是文案不是数据 —— 换一门语言这几个字当然要跟着变(与窗口 / 价格相反)。 */
  'composer.thinkOff': '关',
  'composer.thinkMinimal': '最少',
  'composer.thinkLow': '低',
  'composer.thinkMedium': '中',
  'composer.thinkHigh': '高',
  'composer.thinkXhigh': '极高',
  'composer.thinkMax': '最大',
  /* 只有开 / 关那一族(qwen3.5 / 智谱:能开关但一档都没有)药丸上写的字。 */
  'composer.thinkOn': '开',
  'composer.thinkNoteOff': '不思考,最快',
  'composer.thinkNoteMinimal': '几乎不想',
  'composer.thinkNoteLow': '略想',
  'composer.thinkNoteMedium': '日常',
  'composer.thinkNoteHigh': '认真想',
  'composer.thinkNoteXhigh': '想很久',
  'composer.thinkNoteMax': '想到底',
  'composer.thinkNoteOn': '按这一型的缺省想',
  /* 阶梯那一组的组头与无障碍名。 */
  'composer.thinkLabel': '思考',
  /* 这一型压根没有思考这回事 —— 说实话,不画一个禁用的控件冒充。 */
  'composer.thinkNone': '这一型不思考',
  /* 右栏那张卡上的两行读数。价格单位写死「每 1M token」,与目录的单位一致。 */
  'composer.modelWindow': '窗口',
  'composer.modelPrice': '价格 / 1M',
  'composer.modelPriceValue': '{input} 进 / {output} 出',
  /* 目录一条都读不到时右栏说的实话(不是空白,也不是骨架)。 */
  'composer.modelCardUnknown': '这一型的读数还没拉到',
  /* ACP agent 卡(2026-09-24):agent 自己列的选项。 */
  'composer.agentOptionsLoading': '正在连接 agent…',
  'composer.agentOptionsFailed': '读不到这个 agent 的选项:{error}',
  'composer.agentOptionsRetry': '重试',
  'composer.agentOptionsNone': '这个 agent 没有可调的选项',
  'composer.agentOptionsDraft': '发出第一条消息后生效',
  'composer.agentOptionsDraftEmpty': '发出第一条消息后,可以在这里选它的模型',
  'composer.agentOptionFailed': '没能改 agent 的设置',
  'composer.agentMode': '模式:{name}',
  'composer.agentModeTip': '模式:{name}。点开可以换',
  'composer.agentModeReadonlyTip': '模式:{name}。这台 agent 的模式只能在它自己那边改',
  /* 权限药丸(10-26):这条会话动手之前先不先问你。悬停只写它叫什么(10-26 文案规矩)。 */
  'composer.permissionName': '权限',
  'composer.permission': '权限:{state}',
  'composer.permissionAsk': '先问我',
  'composer.permissionDirect': '直接动手',
  'composer.permissionFollowsProject': '跟着项目:在项目的主聊天里切',
  'composer.permissionFailed': '没能换成「{state}」',
  'composer.agentModeLabel': '模式',
  'composer.agentModeReadonly': '这台 agent 的模式暂时只能在它自己那边改。',
  'composer.agentModelNote': '这里改的是 {name} 自己用哪个模型',
  'composer.pickerLeaveAgent': '选下面的模型 = 这条会话改用模型服务,不再由 {name} 处理',
  'composer.headFiles': '引用文件',
  'composer.headCommands': '命令',
  /* 抽屉里命令分的另外两组(09-12)。三个组头在一列里各出现恰好一次。 */
  'composer.headSkills': '技能',
  'composer.headPlugins': '插件',
  'composer.headAgentCommands': 'Agent 命令',
  'composer.hintFile': '⏎ 引用',
  'composer.hintCommand': '⏎ 选用',
  'composer.noMatch': '无匹配',
  /* 候选在飞、手上还没有旧候选时列表那一行。**纯文字**:Spinner 只许在按钮内 /
   * 状态栏(禁令区),而且这一行的寿命常常只有一次去抖那么长。 */
  'composer.searching': '正在找…',
  /* 候选这一发失败:旧候选留屏,这一行与它并陈(律②:错误不抹掉旧答案)。 */
  'composer.searchFailed': '这一发没找成,先看上一批',
  /* S4-b 笔 9:新后端的 @ 文件 —— 聊天会话没有工作目录;工作目录本身在敏感区里(~/.ssh 这类)时一个文件都不列。 */
  'composer.fileNoWorkdir': '这条会话没有工作目录',
  'composer.fileSensitiveWorkdir': '工作目录在敏感区里,不列文件',
  /* `/skill:<名字> [说明]` 里方括号中那个词 —— 选中之后它是输入框里的幽灵占位,
   * 说的是「接着说你要它干什么」。 */
  'composer.skillArg': '说明',
  'composer.context': '上下文用量',
  /* 窗口大小拿不到时读屏软件听见的那句 —— 不能说成 0%。 */
  'composer.contextUnknown': '上下文用量未知',
  /* 压缩中:那圈脉动给眼睛看,这两句给读屏软件听 —— 说的是同一件事。 */
  'composer.contextCompacting': '上下文用量 · 正在压缩',
  'composer.contextUnknownCompacting': '上下文用量未知 · 正在压缩',

  /* ── 读数明细(数来自账本,句子在这里) ───────────────────────────── */
  'meter.context': '上下文',
  'meter.contextValue': '{used} / {max} · {pct}%',
  /* 用量有、模型窗口不知道:只说用量,并如实交代占比算不出来。 */
  'meter.contextNoWindow': '{used} · 窗口未知',
  /* 整份读数缺席(还没有会话 / 账本没答上话)。 */
  'meter.empty': '还没有读数',
  'meter.tokens': 'Tokens',
  'meter.tokensValue': '↑{sent} ↓{received}',
  'meter.cost': '花费',
  'meter.costValue': '${cost}',
  /* 厂商自己报的价 —— 与上面那行并存,报了才出现。 */
  'meter.costProvider': '厂商报价',
  'meter.cache': '缓存命中',
  /* 「省 $x」在整仓没有产地,D2 波一连同那半句一起删了 —— 不编省钱数字。 */
  'meter.cacheValue': '{pct}%',
  /* 压缩中才出现的那一行。k/N 只有多块才有 —— 单块编一个「1 / 1」是撒谎。 */
  'meter.compact': '压缩',
  'meter.compacting': '正在压缩',
  'meter.compactingProgress': '正在压缩 · {chunk} / {total}',
  'meter.contextAgent': '上下文 · agent 自报',
  'meter.costAgent': 'agent 报价',
  'meter.costAgentValue': '{amount} {currency}',

  /* ── 配额与余额(批 5 §8.4):插在「上下文」行之后,一窗一行,只画有数的 ─────── */
  'meter.quotaWindow': '{label} 已用 {pct}% · {reset} 重置',
  /* 窗口没给重置时刻:不编「重置」那半句。 */
  'meter.quotaWindowNoReset': '{label} 已用 {pct}%',
  'meter.quotaWindow5h': '5 小时',
  'meter.quotaWindow7d': '本周',
  'meter.quotaWindowDays': '{n} 天',
  'meter.quotaBalance': '余额 {amount}',
  'meter.quotaCredits': '{amount} 点',
  'meter.quotaLocalMonth': '本月已用 {amount}(本地估算)',
  'meter.quotaFailed': '余额获取失败',
  /* 行的键:配额 / 余额 / 本月 —— 值那一格才是 8.4 表里那句话。 */
  'meter.quota': '配额',
  'meter.balance': '余额',
  'meter.month': '本月',
  'meter.weekday0': '周日',
  'meter.weekday1': '周一',
  'meter.weekday2': '周二',
  'meter.weekday3': '周三',
  'meter.weekday4': '周四',
  'meter.weekday5': '周五',
  'meter.weekday6': '周六',

  /* ── 状态条 / 执行抽屉 ────────────────────────────────────────────── */
  'status.toggle': '执行状态',
  'agentStrip.toggle': 'agent 状态',
  'agentStrip.compacting': 'agent 正在整理上下文',
  'agentStrip.processError': 'agent 进程出错了',
  'agentStrip.severityInfo': '提示',
  'agentStrip.severityWarning': '警告',
  'agentStrip.severityError': '错误',
  'status.running': '正在执行 {name} · {step}',
  'status.done': '执行完成 · {name} · {count} 步',

  /* ── ask 形态(本体变形成的问卷) ─────────────────────────────────── */
  'ask.multi': '多选',
  'ask.reject': '拒绝回答',
  'ask.failed': '提交失败，请重试',
  'ask.loadFailed': '待回答的问题未能同步，请重新打开会话重试',
  'ask.sending': '正在提交…',
  'ask.rejected': '(拒绝了这组问题)',
  'ask.other': '其他',
  'ask.otherPlaceholder': '就在这行写,回车即答',
  'ask.hint': '‹ › 换题 · 再点取消 · esc 拒绝整单',
  'ask.submit': '提交 {done}/{total}',
  'ask.step': '{index}/{total}',
  'ask.prev': '上一题',
  'ask.next': '下一题',
  'ask.joiner': '、',
  'ask.openLink': '打开链接',

  /* ── Dock 与右键菜单 ──────────────────────────────────────────────── */
  /** 整条 Dock 的地标名(`<nav aria-label>`)。Dock 挂在 `<main>` 外面,没有地标
   * 就是一块「不在任何地标里」的页面内容(axe region);它是一排通往各块面的入口,
   * 所以地标类型是导航而不是补充说明。 */
  'dock.label': '应用坞',
  'dock.add': '添加',
  'dock.openWith': '打开方式',
  'dock.openStage': '弹窗',
  'dock.openFloat': '浮窗',
  'dock.openFull': '全屏',
  'dock.openPinned': '钉在右侧',
  'dock.edge': '停靠边',
  'dock.edgeBottom': '下边',
  'dock.edgeTop': '上边',
  'dock.edgeLeft': '左边',
  'dock.edgeRight': '右边',
  'dock.align': '沿边位置',
  'dock.alignStart': '靠前',
  'dock.alignCenter': '居中',
  'dock.alignEnd': '靠后',
  'dock.size': '大小',
  'dock.sizeSm': '小',
  'dock.sizeMd': '中',
  'dock.sizeLg': '大',
  'dock.magnify': '磁性放大',
  'dock.magnifyHint': '指针滑过时脚下的图标鼓起来;关掉之后整条纹丝不动',
  'dock.magnifyLevel': '放大幅度',
  'dock.magnifySm': '小',
  'dock.magnifyMd': '中',
  'dock.magnifyLg': '大',
  'dock.runningDot': '运行中指示点',
  'dock.runningDotHint': '正开着的那几块瓦上画一颗小圆点',
  /* **在 Dock 上隐藏**(W7-p 裁定 7,审计 A 的 A10)。从前这一档只在「所有应用」
   * 那块面里有一颗开关 —— 一个「把这块瓦从条上收走」的动作,却要先打开另一块面
   * 才找得到。右键这一行与那颗开关是**同一格状态**(`stage.hiddenItems`),
   * 常驻 Dock 的那几块瓦禁灰不消失(判词在 ui/Menu 的 `disabled` 上)。 */
  'dock.hideTile': '在 Dock 上隐藏',
  'dock.settings': 'Dock 设置…',

  /* ── Dock 上那几块瓷砖的名字(是界面标签,不是内容) ───────────────── */
  'item.files': '文件',
  /* W6-a:那块瓦现在是**目录**的启动瓦(一个目录一份面板)。 */
  'item.dirs': '目录',
  'item.viewer': '查看器',
  'item.diff': '改动',
  'item.terminal': '终端',
  'item.browser': '浏览器',
  'item.sessions': '会话总览',
  'item.search': '检索',
  'item.notifications': '通知',
  'item.settings': '设置',
  'item.providers': '模型服务',
  'item.workspace': '工作区',
  'item.apps': '所有应用',
  /* 音乐(音乐收尾 · 壳半边)。面里是电台 + 播放器 + 歌词三块。 */
  'item.music': '音乐',
  'item.todo': '待办',
  'item.memory': '内存',
  'memory.release': '释放缓存',
  'memory.releasing': '释放中…',
  'memory.released': '已释放 {count} 项,约 {bytes}',
  'memory.releaseFailed': '释放失败:{reason}',
  'memory.readFailed': '读取失败:{reason}',
  'memory.loading': '正在读取…',
  'memory.totalUnknown': '总量未知',
  'memory.pressureOk': '正常',
  'memory.pressureSoft': '超过软上限',
  'memory.pressureHard': '超过硬上限',
  'memory.pressureUnknown': '无法测量',
  'memory.partial': '部分进程无法测量,总量偏低',
  'memory.processes': '进程',
  'memory.noProcesses': '没有可测量的进程',
  'memory.unmeasured': '无数据',
  'memory.holders': '缓存',
  'memory.unitSessions': '{count} 个会话',
  'memory.unitEvents': '{count} 条',
  'memory.unitViews': '{count} 个网页',
  'memory.releaseHint': '释放可以重新生成的缓存,包括后台网页和不在使用的会话。释放后再次打开需要重新加载。',
  'memory.budgetLabel': '内存占用',
  'memory.overview': '内存概览',
  'memory.totalLabel': '总占用',
  'memory.trendWindow': '近 5 分钟',
  'memory.processCount': '共 {count} 个',
  'memory.trend': '占用趋势',
  'memory.trendWarming': '正在采集数据',
  'memory.trendSummary': '近 {minutes} 分钟 · 最低 {low} · 最高 {high}',
  'memory.agoNow': '刚刚',
  'memory.agoSeconds': '{count} 秒前',
  'memory.agoMinutes': '{count} 分钟前',
  'memory.composition': '占用分布',
  'memory.catCore': '核心',
  'memory.catUi': '界面',
  'memory.catWeb': '网页',
  'memory.catSystem': '系统服务',
  'memory.catCoreHint': '主进程,负责会话、工具调用、搜索索引与后台任务',
  'memory.catUiHint': '应用窗口的渲染进程',
  'memory.catWebHint': '内置浏览器打开的网页。每个标签页占用一个进程,页面中嵌入的其他网站各自再占用一个进程',
  'memory.catSystemHint': 'Chromium 的 GPU、网络、音频等服务进程',
  'memory.holdersHint': '以下缓存都可以重新生成。内存超过上限时会自动释放,也可以点击「释放缓存」手动释放。',
  'memory.holderFill': '{name}用量',
  'memory.nameCore': '主进程',
  'memory.nameNetwork': '网络服务',
  'memory.nameAudio': '音频服务',
  'memory.nameStorage': '存储服务',
  'memory.detailSessions': '{count} 个会话',
  'memory.detailCapacityPerSession': '每个会话最多保留 {count} 条',
  'memory.detailIdle': '{count} 个未在使用',
  'memory.detailProtected': '{count} 个正在使用',
  'memory.detailTabs': '共 {count} 个标签页',
  'memory.detailHidden': '{count} 个在后台',
  'memory.detailAudible': '{count} 个正在播放声音',
  'memory.detailHibernated': '已自动释放 {count} 次',
  'memory.hardLine': '硬上限',
  'memory.softLine': '软上限',

  /* ── 所有应用(Dock 露面管理)─────────────────────────────────────── */
  'apps.subtitle': '这台壳里能打开的全部。关掉一行,它的 Dock 瓦就不见了 —— 随时能从这里打开它。',
  'apps.inDock': '显示在 Dock',
  'apps.showRow': '在 Dock 上显示{name}',
  'apps.alwaysInDock': '常驻 Dock',
  'apps.open': '打开{name}',
  'apps.hiddenCount': '已隐藏 {count} 块',

  /* ── 舞台 / 钉栏 ──────────────────────────────────────────────────── */
  'stage.pinToEdge': '钉到边',
  'stage.toFloat': '变浮窗',
  'float.toStage': '上舞台',
  'float.toDock': '收回 Dock',
  /* W4:浮窗那颗 ✕ 关的是**这扇窗**,里面的标签全部转为隐藏(设计 §2.2)——
     所以它不叫「收回 Dock」:那句话只对瓦说得通,而一扇窗里可能装着文件。 */
  'float.close': '关闭这扇窗',
  /* 一扇窗还什么都没显示时的兜底无障碍名(树刚建、内容未定的那一帧)。 */
  'float.window': '浮窗',
  /* ── 真全屏(W2,设计 §4)────────────────────────────────────────────── */
  'full.region': '全屏',
  'full.exit': '退出全屏',
  /* 这一种进不了全屏时的结构化拒绝(今天只有聊天;W5 撤)。 */
  'full.refused': '这一格不能全屏',
  /* ── 四边架子(W2:钉栏泛化成四条边,名字按边给) ─────────────────── */
  'shelf.labelLeft': '左侧栏',
  'shelf.labelRight': '右侧栏',
  'shelf.labelBottom': '底栏',
  'shelf.collapse': '收起{name}',
  'shelf.popOut': '弹出 {name} 为浮窗',
  'shelf.closeAll': '关闭整栏 {name}',
  'shelf.expand': '展开{name}',
  'shelf.resize': '调整{name}厚度',
  'shelf.railMenu': '{name}细梁动作',
  'shelf.railHideAll': '隐藏收起把手(所有边)',
  'shelf.railToggle': '收起后显示把手',

  /* ── 设置面 ───────────────────────────────────────────────────────── */
  'settings.dockDisplay': 'Dock 显示方式',
  'settings.dockDisplayHint': 'Dock 始终是浮层;自动隐藏时移到那条边才滑出来',
  'settings.shelfRail': '收起后的把手',
  'settings.shelfRailHint': '架子收起来之后留不留一条可点的细梁;隐藏后收起的架子零厚度,用快捷键或点 Dock 那块瓦照样展开',
  'settings.shelfRailShown': '显示',
  'settings.shelfRailHidden': '隐藏',
  'settings.dockAlways': '常驻',
  'settings.dockAutohide': '自动隐藏',
  'settings.defaultOpen': '默认打开方式',
  'settings.defaultOpenHint': '点 Dock 图标时的落点:弹窗居中,浮窗可拖可缩,钉栏常驻右侧',
  'settings.defaultOpenNote': '只有从没被放过的瓦才用得上它 —— 放过一次,它就记住你放的地方',
  'settings.workdir': '工作目录',
  'settings.language': '语言 / Language',
  'settings.localeSystem': '跟随系统',
  'settings.localeZh': '中文',
  'settings.localeEn': 'English',

  'settings.sectionGeneral': '通用',
  'settings.sectionDock': 'Dock',
  'settings.sectionKeymap': '快捷键',

  /* ── 设置页分页(2026-09-13)。导航行与页标题共用一个键。 ───────────────
   * 「外观」是**页**,底下两节是「主题」与「阅读」;`settings.sectionReading`
   * 的值因此从「外观 · 阅读」改成「阅读」——它已经住在外观页里,再写一遍
   * 「外观」是重复。键没动(它有别的读者:壳里那句节标)。 */
  'settings.pageAppearance': '外观',

  /* ── 外观·主题(2026-09-13)。明暗一行 + 两档各一套主题。 ───────────────
   * 三行都即点即生效(与阅读四轴同一条纪律,没有保存钮)。 */
  'settings.sectionTheme': '主题',
  'settings.themeMode': '明暗',
  'settings.themeModeHint': '跟随系统时按系统明暗在两套主题间切换',
  'settings.themeModeSystem': '跟随系统',
  'settings.themeModeLight': '浅色',
  'settings.themeModeDark': '深色',
  'settings.themeLight': '浅色主题',
  'settings.themeDark': '深色主题',
  'settings.themeLoadFailed': '主题设置读取失败',
  'settings.themeSaveFailed': '主题设置保存失败',

  /* ── 外观·阅读(08-31)。四根正交的轴,只管聊天正文列。 ───────────────── */
  'settings.sectionReading': '阅读',
  'settings.readingFs': '字号',
  /* 档名说的是「相对大小」不是像素数:用户挑的是「这样读着舒不舒服」,
   * 不是「13 还是 14」。像素数留在 tokens.css 里。 */
  'settings.readingFsSm': '小',
  'settings.readingFsMd': '标准',
  'settings.readingFsLg': '大',
  'settings.readingFsXl': '特大',
  'settings.readingDensity': '密度',
  'settings.readingDensityHint': '段落、标题、卡片之间留多少白;跟着字号等比缩放',
  'settings.readingDensityCompact': '紧凑',
  'settings.readingDensityComfortable': '舒适',
  'settings.readingDensityRelaxed': '宽松',
  'settings.readingCol': '列宽',
  'settings.readingColStandard': '标准',
  'settings.readingColWide': '宽',
  'settings.readingColFull': '满幅',
  'settings.motion': '动效',
  'settings.motionHint': '没选过时跟随系统的「减弱动态效果」;选了就以你选的为准',
  'settings.motionStandard': '标准',
  'settings.motionCalm': '克制',
  'settings.motionNone': '无',

  /* ── 快捷键设置区 ─────────────────────────────────────────────────── */
  'keymap.toggleFull': '全屏',
  'keymap.hint': '点键位槽尾的 ＋ 再按下组合(追加一个键);Esc 取消,Backspace 整条解绑,键帽上的 × 只删那一个',
  'keymap.recording': '按下组合…',
  'keymap.unbound': '未绑定',
  'keymap.reset': '恢复默认',
  'keymap.resetOf': '恢复「{name}」的默认组合',
  'keymap.recordOf': '为「{name}」添加一个快捷键',
  'keymap.structuralNote': 'Esc 逐层退出、总览的方向键与回车、浮窗拖拽是形态语法的一部分,不参与改键',

  /* ── 响应链的作用域名(focus/scopes.ts 的 labelKey)──────────────────
   *    只补**真缺**的那几格:根 / 查看器 / 文件 / 检索 / 会话总览 / 设置 / Dock
   *    的名字早就有键了(a11y.appTitle · viewer.label · item.* · dock.label),
   *    再开一份就是同一句话的第二个产地。哪一格复用了谁写在那张表上。 */
  'focus.scope.composer': '输入面板',
  'focus.scope.chat': '消息流',
  'focus.scope.permission': '权限卡',
  'focus.scope.leaf': '标签页',
  'focus.scope.stageLayer': '舞台',
  'focus.scope.floatLayer': '浮窗',
  'focus.scope.shelfLayer': '边栏',
  'focus.scope.fullLayer': '全屏层',
  'focus.scope.jumpbar': '跳转条',
  'focus.scope.drawer': '抽屉',
  'focus.scope.projectDrawer': '看板',
  'focus.scope.zoom': '缩放层',
  'focus.scope.popover': '浮层',
  'focus.scope.tooltip': '提示',
  'focus.scope.dialog': '对话框',
  'focus.scope.menu': '菜单',
  'focus.scope.palette': '工作区快切',
  'focus.scope.pet': '宠物',

  /* ── 浏览器面(壳,不是页面内容;B2:content/browser/BrowserLeaf.tsx)── */
  'browser.address': '地址',
  'browser.addressPlaceholder': '输入网址,或者搜点什么',
  'browser.back': '后退',
  'browser.forward': '前进',
  'browser.reload': '刷新',
  'browser.stop': '停止',
  'browser.newTab': '新标签页',
  'browser.openTabsSection': '开着的标签页',
  'browser.closeOffscreen': '关闭不在屏上的标签({count})',
  'browser.noHost': '此宿主没有内嵌浏览器,页开在桌面里。',
  'browser.gone': '这一页找不到了。',

  /* ── 页内查找(B3-a)。`browser.find` 同时是 ⌘F 那条局部键在设置页键位表上的
   *    名字 —— 原话说的是「这一页」,与终端那句「这块屏幕」、查看器那句「这份
   *    文件」是三句话,所以各有各的键(i18n 纪律:同一句话才只该有一个键)。 */
  'browser.find': '在这一页里查找',
  'browser.findPlaceholder': '查找',
  'browser.findPrev': '上一处',
  'browser.findNext': '下一处',
  'browser.findClose': '收起查找',

  /* ── 网页权限询问(B3-a)。卡的形复用既有权限卡。 */
  'browser.perm.title': '{origin} 想要{capability}',
  'browser.perm.titleAnonymous': '这个网页想要{capability}',
  'browser.perm.notifications': '给你发通知',
  'browser.perm.geolocation': '知道你在哪儿',
  'browser.perm.media': '用摄像头或麦克风',
  'browser.perm.clipboardRead': '读你的剪贴板',
  'browser.perm.midi': '连你的 MIDI 设备',
  'browser.perm.pointerLock': '接管你的鼠标指针',
  'browser.perm.unknown': '一格它没说清的能力',

  /* ── 下载落地(B3-a)。一行文字读数,禁 spinner 禁 Toast。 */
  'browser.downloadStarted': '正在下载 {name}…',
  'browser.downloadDone': '已下载 {name}',
  'browser.downloadFailed': '{name} 没下成',
  'browser.downloadReveal': '在文件管理器中显示',
  'browser.downloadDismiss': '收起这条下载读数',

  /* ── 身份与 @ 引入(B3-b)────────────────────────────────────────── */
  'browser.actions': '这一页的动作',
  'browser.giveToChat': '把这一页交给对话',
  'browser.giveToChatNoComposer': '此刻没有开着的对话可以接这一页',
  'browser.profileBadge': '身份:{name}',
  'browser.profileSection': '身份',
  'browser.openInProfile': '在「{name}」中打开此页',
  'browser.newTabInProfile': '新标签页(「{name}」)',
  'browser.profileDefaultName': '默认',
  /* 起始页 */
  'browser.startHint': '输入网址,或者搜点什么',
  'browser.startEngine': '用{name}搜',
  'browser.startEngineSection': '搜索引擎',

  /* ── 会话总览 Exposé ──────────────────────────────────────────────── */
  /* 09-12 方向 A:顶上三行导航,搜索是其中一行。这一条是它**静息时那行字**;
   * 点开之后那只输入框读的仍是下面 placeholder / label 两条(同一件的两种形,
   * 文案也该是同一组)。**不画快捷键提示** —— 今天没有「聚焦会话搜索」这条
   * 全局命令,画一个按不出来的键位是在说谎(正本 §7 留账)。 */
  /* A6(09-13):这一行改叫**筛选** —— 它滤的是这张列表,与 Dock 上那块「搜索」
   * 瓦(全机检索)不是一件事,两处都叫「搜索」时人只能靠位置分辨。键名不动:
   * 这一行是同一件东西,换的是它该叫什么。 */
  'expose.searchRow': '筛选',
  'expose.searchPlaceholder': '筛选会话、章节、消息',
  'expose.searchLabel': '筛选会话',
  /* 带词收回那一档(A6 §9 拍板 4):行上自己把词说出来,别做看不见的过滤器。 */
  'expose.filterChip': '筛选 · {query}',
  'expose.filterClear': '清除筛选',
  'expose.noMatchingSessions': '没有匹配的会话',

  /* ── 侧栏范围(SCOPE_SPECS 读这几条;侧栏项不带数字)──────────────── */
  'expose.scopeLabel': '项目',
  'expose.scopeAll': '全部',
  'expose.scopeCollab': '协作',
  'expose.scopeLoose': '无项目',
  /* A6:项目多过 `EXPOSE_SCOPE_FILTER_MIN` 时菜单顶上那格筛选框,与「久没动过的
   * 折成一行」。N 是**收着的那几个**的个数(展开之后这一行还在,它是开关)。 */
  'expose.scopeFilterPlaceholder': '筛选项目',
  'expose.scopeOlder': '更早 · {n} 个',
  'expose.newSession': '新会话',

  /* ── 分节(SECTION_BUCKETS 读这几条;节头不带计数)────────────────── */
  'expose.sectionPinned': '置顶',
  'expose.sectionToday': '今天',
  'expose.sectionYesterday': '昨天',
  'expose.sectionThisWeek': '本周',
  /* 跨年的月份才带年;本年的月份标题**就是** time.month<N> 自己,不再包一层。 */
  'expose.sectionMonthYear': '{year} 年 {month}',

  /* ── 行上的两个动作(图钉 / 展开)与它们的播报 ────────────────────── */
  'expose.pin': '置顶',
  'expose.unpin': '取消置顶',
  'expose.pinnedAnnounce': '已置顶 {name}',
  'expose.unpinnedAnnounce': '已取消置顶 {name}',
  'expose.expandRoom': '展开 {name}',
  'expose.collapseRoom': '收起 {name}',
  /* W5-b:会话行的右键菜单(09-12 起行尾那颗 ⋯ 弹的是同一张表),以及那颗
   * 空心「已打开·隐藏」点的 accname。头两行菜单项复用 `files.menuOpen*`
   * (同一句话只该有一个键),Quick Look 那行复用 `card.preview`。 */
  'expose.rowMenu': '更多操作',
  /* 09-12 拍板 4:会话这边**竖着并排不存在**(两格只有左右),所以「在下方打开」
   * 名不副实,改名为它真做的事。**不复用 `files.menuOpenBelow`** —— 那把键在
   * 文件树里字字属实(那边真的 `splitLeaf(leaf.id, 'col')`),改它的文案会把
   * 文件树那一行一起改错。一句话一把键。 */
  'expose.menuOpenNewTab': '在新标签页打开',
  /* ── A2 补齐的四行动作 ──────────────────────────────────────────────
   * 「关闭」= 把这条从所有开着它的格子里摘掉,**不删数据**(拍板 5)——
   * 所以它与「删除…」必须是两句一眼分得开的话,而后者带省略号(还有一问)。
   * 置顶那一行复用 `expose.pin` / `expose.unpin`(行上那颗图钉退役之后,
   * 菜单与 ⌘⇧P 说的是同一句话,同一把键)。 */
  'expose.menuClose': '关闭',
  'expose.menuRename': '重命名…',
  'expose.menuFork': '分叉',
  'expose.forkFailed': '没能分叉这条会话',
  'expose.menuDelete': '删除…',
  /* 原地改名那只框的名字:**只念不看**(`labelHidden`)—— 屏幕上它就长在那一行
   * 标题的位置上,画一个可见标签会把行挤成 A1 刚治好的样子。 */
  'expose.renameLabel': '会话名称',
  /* 唯一允许的确认(数据会没)。正文点名那条会话 —— 一句「确定删除吗」在
   * 一屏 400 行里说不清删的是哪一条。 */
  'expose.deleteConfirmTitle': '删除会话',
  'expose.deleteConfirmBody': '删除「{name}」?这条会话与它的历史会没。',
  'expose.deleteConfirmAction': '删除',
  /* 两句**只在没成时**播报的话(成了的那一下屏幕自己说明白了)。后端原话原样
   * 带上:这一族的失败原因通常是「这条会话不在了」/ 沙箱拒绝,人看得懂。 */
  'expose.renameFailed': '改名没成:{error}',
  'expose.deleteFailed': '删除没成:{error}',
  'expose.openStateHidden': '打开着(已隐藏)',
  /* 空态 / 载入态:数据源说了算,不留 mock 兜底 —— 假数据比空更糟。 */
  'expose.loading': '正在读会话…',
  'expose.emptyTitle': '这里还没有会话',
  'expose.emptyHint': '在 onething 里开一条会话,它会出现在这里',
  'expose.disconnectedTitle': '没连上 core',
  'expose.disconnectedHint': '会话数据来自本机正在跑的 core;{error}',

  /* ── 新会话列表(S4-b 笔 5,交接 U58;文案照样例页 `docs/session-list-proposal-2026-10.html`)────────
   * 只在新后端下出现。行上的置顶 / 改名 / 删除与旧树同一句话(复用 `expose.*`),这里只有新列表才有的。 */
  'sessionSidebar.modeChat': '聊天',
  'sessionSidebar.modeCoding': '编程',
  'sessionSidebar.modeLabel': '会话类型',
  'sessionSidebar.newChat': '新聊天',
  'sessionSidebar.newSession': '新会话',
  'sessionSidebar.search': '搜索',
  'sessionSidebar.sectionProjects': '项目',
  'sessionSidebar.newMenuLabel': '新会话放在哪里',
  'sessionSidebar.newMenuDirs': '新会话放在哪个目录',
  'sessionSidebar.newMenuProject': '或者开一个项目',
  'sessionSidebar.newProjectIn': '在 {name} 开项目',
  'sessionSidebar.newMenuNoDirs': '列表里还没有工作目录。先添加一个,新会话就放在那里。',
  'sessionSidebar.filterChat': '搜索聊天',
  'sessionSidebar.filterCoding': '搜索项目、会话与目录',
  'sessionSidebar.sectionEarlier': '更早',
  'sessionSidebar.untitledChat': '新聊天',
  'sessionSidebar.untitledCoding': '新会话',
  'sessionSidebar.projectMark': '项目',
  'sessionSidebar.lightAttention': '有线程要你处理',
  'sessionSidebar.lightFailed': '有线程失败了',
  'sessionSidebar.newIn': '在 {name} 里新建会话',
  'sessionSidebar.addDir': '添加工作目录',
  'sessionSidebar.addDirTitle': '选一个目录放进列表',
  'sessionSidebar.dirMenu': '目录的操作',
  'sessionSidebar.newHere': '在这里新建会话',
  'sessionSidebar.removeDir': '从列表移除',
  'sessionSidebar.removeDirNote': '只是不在列表里显示,里面的会话不会删除。再添加这个目录就回来了。',
  'sessionSidebar.emptyChat': '还没有聊天。点上面的「新聊天」开始。',
  'sessionSidebar.emptyCoding': '列表里还没有项目和目录。点上面的「添加工作目录」放一个目录进来。',
  'sessionSidebar.noMatchChat': '没有名字里带「{query}」的聊天',
  'sessionSidebar.noMatchCoding': '没有名字里带「{query}」的会话或目录',
  'sessionSidebar.menuChangeWorkdir': '换工作目录…',
  'sessionSidebar.menuArchive': '归档',
  'sessionSidebar.archivedAnnounce': '已归档 {name}',
  'sessionSidebar.moveTitle': '换工作目录',
  'sessionSidebar.moveBody': '「{name}」之后在新目录里读写文件、跑命令,在列表里也会挪到那个目录的组里。',
  'sessionSidebar.moveConfirm': '换过去',
  'sessionSidebar.listedDirs': '列表里的目录',
  'sessionSidebar.otherDir': '其他位置…',
  'sessionSidebar.otherDirTitle': '选一个工作目录',
  'sessionSidebar.otherDirLabel': '目录路径',
  'sessionSidebar.otherDirPlaceholder': '输入目录的绝对路径,例如 /Users/me/code/新项目',
  /* 写没成时那条通知的标题;正文是下面那张错误码对照表转的人话(表里没有的说后端原话)。 */
  'sessionSidebar.failed.pin': '置顶没成',
  'sessionSidebar.failed.rename': '改名没成',
  'sessionSidebar.failed.archive': '归档没成',
  'sessionSidebar.failed.remove': '删除没成',
  'sessionSidebar.failed.workdir': '换工作目录没成',
  'sessionSidebar.failed.addDir': '添加目录没成',
  'sessionSidebar.failed.removeDir': '移除目录没成',
  'sessionSidebar.error.dirNotAbsolute': '目录要给绝对路径(以 / 开头)。',
  'sessionSidebar.error.dirNotFound': '这个目录不存在,或者那是一个文件。',
  'sessionSidebar.error.dirSensitive': '这个目录在敏感区里(比如 ~/.ssh、钥匙串、浏览器资料),不能放进列表。',
  'sessionSidebar.error.sessionNotFound': '这条会话已经不在了。',
  'sessionSidebar.error.sessionRunning': '它正在跑一轮,等这一轮结束或先停下再试。',
  'sessionSidebar.error.sessionHasChildren': '项目里还有线程,先把线程删掉。',
  'sessionSidebar.error.workdirFollowsProject': '线程的工作目录跟着项目走,不能单独换。',
  'sessionSidebar.error.chatWithWorkdir': '聊天会话没有工作目录;要工作目录就建一个编程会话。',
  'sessionSidebar.error.titleEmpty': '名字不能是空的。',
  'sessionSidebar.error.spaceNotFound': '这个空间已经不在了。',
  'sessionSidebar.error.spaceDeleting': '这个空间正在删,不能往里加东西。',

  /* ── 项目视图(S4-b 笔 5b,交接 U59 ①;文案照样例页)──────────────────────────────
   * 看板在项目会话的聊天右边一列;线程会话的聊天顶上一条「← 项目名 | T3 标题」。 */
  'projectView.board': '看板',
  'projectView.boardLabel': '线程看板',
  'projectView.loading': '正在读看板…',
  'projectView.empty': '还没有线程。在主聊天里让它开一个。',
  'projectView.state.waiting': '等你同意',
  'projectView.state.blocked': '卡住',
  'projectView.state.failed': '失败',
  'projectView.state.running': '进行中',
  'projectView.state.idle': '空闲',
  'projectView.state.completed': '完成',
  'projectView.duration.under5': '不到 5 分钟',
  'projectView.duration.minutes': '{n} 分钟',
  'projectView.duration.hours': '{n} 小时',
  'projectView.duration.days': '{n} 天',
  'projectView.drawerShow': '看板',
  'projectView.drawerShowAttention': '看板 · 有线程要你处理',
  'projectView.drawerHide': '收起看板',
  'projectView.backToBoard': '回到看板',
  'projectView.threadLabel': '线程 {name}',
  'projectView.reply': '回复',
  'projectView.markDone': '标为完成',
  'projectView.marking': '正在标…',
  'projectView.reopen': '重新打开',
  'projectView.reopening': '正在重开…',
  'projectView.replyPlaceholder': '回复 {name}…',
  'projectView.replyLabel': '回复 {name}',
  'projectView.setStatusFailed': '线程的状态没改成',
  'projectView.unavailable': '这台后端没有线程',

  /* ── 组列表视图 09-04 退役(方向 A:总览与组列表合并成一张树)──────────
   * `list.*` 六条与 `expose.sessionCount*` 两条随 `ListView` 一起删:
   * 没有第二屏了,也没有一处再写「N 会话」(08-30 计数禁令)。 */

  /* ── 检索面板(search/:搜索行 + 一张平铺列表) ────────────────────── */
  /* 自述还没回来时的兜底占位:**不列档名**(列出来的必然是猜的)。 */
  'search.placeholder': '搜索…',
  /* 有自述之后的占位:档名由 `capabilities.ts` 的 `scopeNamesOf` 串出来递进来
   * (落差 #51:写死那串「搜文件、章节、消息、会话…」上一次说对是在「章节」
   * 还是一个档的时候)。 */
  'search.placeholderOf': '搜{names}…',
  /* 串档名用的顿号。它是**标点不是文案**,但中英两边不是同一个符号,所以成对进字典。 */
  'search.scopeJoin': '、',
  'search.label': '搜索',
  'search.scopeLabel': '搜索范围',
  'search.scopeAll': '所有',
  /* ── 能力自述的文案键(S4a)────────────────────────────────────────
   * tab 上的名字由 `search.capabilities` 回来的 `manifest.labelKey` 点名,
   * 壳只负责按那个键查字典。所以**加一类能搜的东西 = 这里加两行(zh/en)**,
   * 面板一个字不改;插件能力自带成品文案(它的 `labelKey` 查不到就画原文)。
   * `search.scopeSessions` / `search.scopeFiles` 两条随旧那三档一起退役 ——
   * 今天会话那一档的名字来自 `search.capability.chats`。 */
  'search.capability.chats': '会话',
  'search.capability.messages': '消息',
  'search.capability.files': '文件',
  'search.capability.notes': '笔记',
  'search.capability.prompts': '提示词',
  'search.capability.actions': '命令',
  'search.resultsLabel': '结果',
  'search.noResults': '无结果',
  /* 零结果那一屏:一句话说清**没搜到什么**,第二行给下一步(与当前生效的片对应)。
   * 「无结果」三个字不说出用户搜的是什么,而那正是这一刻他最想确认的东西。 */
  'search.noResultsFor': '没有和「{query}」匹配的结果',
  'search.emptySearchAllSpaces': '搜全部空间',
  'search.emptyClearFilters': '清除过滤',
  /* 徽上的字。**由目标渲染器点名**(`search/targets/<kind>.tsx` 的 `badge()`),
   * 一种 `target.kind` 一句;文件那一种的徽是**数据**(扩展名),不在这张表里。 */
  'search.badgeSession': '会话',
  'search.badgeMessage': '消息',
  'search.badgeNote': '笔记',
  'search.badgePrompt': '提示',
  'search.badgeAction': '命令',
  /* 两颗事实徽(§9「徽」那一条)。归档会话**搜得到**(S3b 治好的那条病),
   * 所以要让人一眼看出这一行来自一间已归档的会话;跨空间徽只在「全部空间」
   * 过滤下才画 —— 那格过滤片是 S4b,今天这一颗画不出来。 */
  'search.badgeArchived': '已归档',
  'search.badgeOtherSpace': '别的空间',
  /* 来自向量路的行。**不是计数徽** —— 它说的是「这一条未必逐字含那个词」。 */
  'search.badgeSemantic': '语义',
  /* 后端把占位名(`New Chat`)归了空;首条用户消息也没有时画这一句。
   * 它是一个**状态**不是一个名字,所以行上斜体降一档。 */
  'search.untitledSession': '未命名会话',
  /* D5 文件侧接真数据之后新增的两句。两句说的都是**产地的实情**,不是暂时的空:
   * 「最近打开的文件」后端没有产地,所以空词时文件侧本来就没有东西可给;
   * 检索失败与「没搜到」是两件事,合成一句就等于把失败说成空结果。 */
  /* S4b:壳这一侧只剩**一条**查询路(`search.query`),所以失败也只剩一句。
   * `search.filesNeedQuery` / `search.filesFailed` / `search.messagesFailed`
   * 三条随那三个壳自带产地一起退役 —— 空词那一形今天由 chats 能力自己接住,
   * 失败由后端一处说。 */
  'search.queryFailed': '没搜成',
  /* `all` 档里某一组塌了(§9 第四条:「某组 error 时组头一句『没搜成』」)。
   * 它与上面那句是两件事:上面那句说的是「这一发整个塌了」,这一句说的是
   * 「六组里有一组没答上来,别的照常」。 */
  'search.groupFailed': '没搜成',
  /* 会话进去了,那条消息却不在它的账本里(被删 / 被压缩掉)。**说出来**而不是
   * 咽下去:用户按了一下总得知道结果,而「滚到附近」是在说谎。 */
  'search.messageGone': '已进入会话 —— 那条消息不在里面了',
  /* 列表最后一条 item。计数是**读数**不是徽:它说的是「此刻看到了多少」,
   * 而总数只有在文件侧取尽的那一刻才真的知道(后端不下发总数,判据见
   * search/transitions.ts 的「分页」一节)—— 不知道就只说「加载更多」,不猜一个数。 */
  'search.loadMore': '加载更多',
  'search.loadMoreCount': '加载更多 · 已显示 {shown} / {total}',
  'search.loading': '加载中…',
  'search.loadFailed': '没加载出来 · 再试一次',
  /* 「不挑」那一档不等去外部枚举的那一路(文件),壳随即自己去问一次;这是那一块
   * 在那段时间里说的话。**不是「加载中…」**:那句说的是「你看到的行后面还在长」,
   * 这句说的是「这一类还没被问过」,它底下一行都没有。 */
  'search.scanning': '扫描中…',
  /* 扫盘的预算到点了。说清楚手上有多少,也承认不知道一共有多少 —— 这一路本来就
   * 答不出总数,所以这句话里永远不出现「共 N 条」。 */
  'search.partialScan': '已扫描 {shown} 条 · 未扫完',
  /* ── 底部状态行(§9 第三条)。四条读数各说各的一件事,一条都不合并。 ── */
  /* 后端给的**真总数**(单类档,能力知道才给)。上面那一行说的是「我手上有多少」,
   * 这一行说的是「全集有多大」—— 两个数,两句话。 */
  'search.totalCount': '共 {total} 条',
  /* 严格档没中、放宽之后才有的命中(§6.2)。不说出来,用户会以为自己那个词
   * 精确命中了这些行。**三级三句**(阶梯在 search/kernel/pipeline/search-kernel-pipeline-plan.ts:
   * ①严格 ②去相邻 ③至少一半的词 ④任一词)—— 从前一句「按任一词匹配」包打三级,
   * 那在只放宽到②的时候是一句谎话:它说得比实际远。 */
  'search.relaxed1': '已放宽:不要求相邻',
  'search.relaxed2': '已放宽:命中至少一半的词',
  'search.relaxed3': '已放宽:按任一词',
  /* 这一发还在路上。**首发在飞时画的是它,不是「无结果」** —— 后者是一句谎话
   * (检索面终稿 拍点 K,报备修正)。 */
  'search.searching': '搜索中…',
  /* 某一类的头页塌了。组头退役之后这句话唯一诚实的落点是页脚(拍点 A);
   * 后端原话不上屏,进日志。 */
  'search.blockFailed': '{name}没搜成',
  'search.retry': '重试',
  /* 这台上根本没起索引(`status.mode === 'error'`)。**没有重试** ——
   * 重建索引不是一颗按钮能承诺的事。 */
  'search.indexUnavailable': '索引不可用 · 只显示未建索引的结果',
  /* 现在答的这一份还没追上账本。数是**真读数**(`search.status` 的 pending)。 */
  'search.indexPending': '索引更新中(剩 {pending})',
  /* 折账本的是另一台进程(§5.6)。今天恒 owner,所以这一行画不出来 ——
   * 键先备着,持有权落地那天壳一个字不改。 */
  'search.indexReader': '由 {host} 维护',
  /* 语义召回(S7 §15)还没就绪的那两态。四态里只有这两态值一行字:
   * `ready` 与 `off` 什么都不画 —— 开关关着不是新闻,能用了也不必宣布。 */
  'search.vectorDownloading': '语义召回:下载中',
  'search.vectorEmbedding': '语义召回:建向量中(剩 {pending})',
  /* 两句「这一下没接上」。**说出来而不是静默吞掉** —— 一次按下去什么都不发生的
   * 点击,比一句「还没接上」更让人怀疑是不是自己按错了。 */
  /* ── 页级动作(R3:动作不是结果)────────────────────────────────────────
   * 后端只交 `labelKey + params`(能力自报),句子在这里 —— 「新建提示词 “jira”」
   * 里那个引号中间的字是**料**,不是句子的一部分。 */
  'search.action.createPrompt': '新建提示词 “{title}”',
  'search.action.createDailyNote': '新建今天的日记',
  'search.action.createNote': '新建笔记“{title}”',
  /* 行动作(P5)。这一条画不画由**那篇笔记所在的库**答(它给不给得出
   * `openInApp`),所以它永远不会出现在一台按下去什么都不会发生的屏幕上。 */
  'search.action.openInApp': '在 Obsidian 中打开',
  'search.actionUnavailable': '这条动作在这里还打不开:{action}',
  /* 一条后端动作没做成。**后端的原话只进日志**(R6),屏幕上只有这一句。 */
  'search.actionFailed': '这一下没做成',
  /* ── 页脚提示(P5)────────────────────────────────────────────────────
   * 搜是搜到了,只是少用了一条路。三句对三种处境,因为读的人接下来该做的事
   * 不一样:去把 app 打开 / 去把那个库打开 / 什么都不必做(再试一次就行)。 */
  'search.notice.liveNotRunning': '{system} 未运行,这次没用它搜',
  'search.notice.liveVaultNotOpen': '{vault} 没在 {system} 里打开,这次没用它搜',
  'search.notice.liveFailed': '{system} 这次没搜完,没用上它的结果',
  'search.targetUnavailable': '这一类结果还打不开:{kind}',

  /* ── 过滤片(S4b,§9 第五条)────────────────────────────────────────────
   * 片名是**片自己叫什么**(空间 / 角色 / 时间),值是**此刻挑的是哪一格**。
   * 两截分开,因为片名永不弯腰、值才是那个会长的东西(挤压纪律)。
   * 一颗片画不画由能力自述说了算 —— 这些键在没有产地时一句都不上屏。 */
  'search.filterSpace': '空间',
  'search.filterSpaceCurrent': '当前',
  'search.filterSpaceAll': '全部',
  'search.filterRole': '角色',
  'search.filterRoleAny': '不挑',
  'search.filterRoleUser': '用户',
  'search.filterRoleAssistant': '助手',
  'search.filterTime': '时间',
  'search.filterTimeAny': '不挑',
  'search.filterTimeToday': '今天',
  'search.filterTimeWeek': '7 天',
  'search.filterTimeMonth': '30 天',
  'search.filterTimeCustom': '自定',
  /* 两颗两态片。**缺省是「含」**(等价于一格都不发)—— 关掉它才落成一格过滤。 */
  /* 两颗从前的「两态片」改成两格选项(09-05 裁定:按下态语义反了,改形根治)。
   * 片名是名词(「归档」),值才是「含 / 不含」—— 与空间 / 角色 / 时间同一形。 */
  'search.filterArchived': '归档',
  'search.filterReasoning': '推理',
  'search.filterWith': '含',
  'search.filterWithout': '不含',
  /* 笔记 app 自己的搜索(P5)。片名同样是名词(「Obsidian 搜索」),值才是
   * 「用 / 不用」—— 写成「用 Obsidian 搜 · 不用」屏幕上读出来是自相矛盾的。 */
  'search.filterLive': 'Obsidian 搜索',
  'search.filterLiveOn': '用',
  'search.filterLiveOff': '不用',
  /* ── 续搜(S4b,§4.6)──────────────────────────────────────────────────
   * 范围片是「加一格过滤,词留着」;枢轴是「换一次查询」。两句话说清这个区别,
   * 所以不合并成一句「在这里搜」。 */
  'search.continueInSession': '在此会话内搜',
  'search.continueInDir': '在此目录内搜',
  'search.pivotSessionMessages': '它的消息',
  'search.pivotFileMentions': '提到它的消息',
  'search.scopeChipRemove': '去掉这个范围',
  'search.historyBack': '回上一条查询',
  'search.historyForward': '再往前一条',
  /* 行的右键动作表(动作单产地 = 右键上下文菜单,09-01 判例)。 */
  'search.rowActions': '这一条能做什么',
  'search.rowOpen': '打开',
  /* 「查看全部」从组头搬进这张表(R1:组头退役)。说的是同一件事,落点换了。 */
  'search.onlyThisKind': '只看这一类',
  /* ── 预览窗(S4b,§4.5)────────────────────────────────────────────────
   * 五种状态各有一句,一句都不合并:没选中 / 这一类没有预览 / 算不出(后端原话
   * 跟在下一行)/ 壳还画不出这种媒介 / 载荷不成形。 */
  'search.previewEmpty': '选一条看看',
  'search.previewNone': '这一类还没有预览',
  'search.previewFailed': '预览算不出来',
  'search.previewUnavailable': '这种预览还画不出来:{kind}',
  'search.previewMalformed': '这份预览的形状不对',
  'search.previewLoading': '正在读…',
  'search.previewRoleUser': '用户',
  'search.previewRoleAssistant': '助手',
  'search.previewMessageCount': '消息',
  'search.previewUpdatedAt': '更新于',
  'search.previewUnknownTime': '不知道',
  'search.previewBatchSummary': '共 {total} 条 · 画出来 {shown} 条',

  /* ── 聊天区(D3:正文/工具名/错误原文都是**数据**,不在这儿) ────────── */
  'chat.noSession': '还没有选中会话',
  'chat.loading': '正在读这条会话…',
  // 列表顶端那一行读数(工单 5 ⑥)。两句都是**文字**——列表/卡的加载态禁 spinner。
  // 第三档(到头了 / 还不知道)09-21 起**不说话**,那一格照旧占一行,所以没有第三句。
  'chat.olderMore': '还有更早的',
  'chat.olderLoading': '正在取更早的…',
  // 工具结果太大、还没取正文时,卡上那几句(工单 5 ②)。
  'chat.tool.resultDeferred': '结果 {size},展开时取',
  'chat.tool.resultLoading': '正在取结果…',
  'chat.tool.resultFailed': '这一格结果读不到',
  'chat.tool.threads.opened': '开了线程',
  'chat.tool.threads.sent': '发给线程',
  'chat.tool.threads.opening': '正在开…',
  'chat.tool.threads.failed': '没开成',
  'chat.error': '读不到这条会话',
  'chat.empty': '这条会话还没有消息',
  'chat.errorCard': '出错了',
  /* 用户消息里那枚 `@路径` chip 的 Tooltip / 无障碍名(content/user-message)。
   * 路径是数据不是文案 —— 它按 {path} 插进来,两门语言都原样带全路径。 */
  'chat.ref.openFile': '打开 {path}',
  'chat.images.group': '{count} 张图片',
  'chat.image.view': '查看 {name}',
  'chat.ref.openDir': '打开目录 {path}',
  /* 技能引用那枚 chip(09-12):点了打开那条技能所在的目录。技能名是数据。
   * 三条路全落空时那句 warn —— 不带详情,因为没有详情可看。 */
  'chat.ref.openSkill': '打开技能目录 {name}',
  'chat.ref.openSkillFailed': '打不开技能目录 {name}',
  /* 提示词引用那枚药丸没有标题时的兜底(它不可点,只是把这一格说出来)。 */
  'chat.ref.promptUntitled': '未命名提示词',
  /* 助手提议的那条命令(B2):点它只是把命令填进输入框 —— **发不发是人的事**,
   * 所以这句话说的是「填进去」,不是「运行」。命令本身是数据,按 {command} 插入。 */
  'chat.ref.fillCommand': '填入 {command}',
  'chat.ref.fillCommandFailed': '这条会话现在没有输入框',
  /* 出处引用(B2):点了在内置浏览器里开一格。地址是数据不进字典,所以失败那句
   * 话里也不带地址 —— 它就在 chip 的提示上。 */
  'chat.ref.openLinkFailed': '打不开这个链接',
  'chat.thought': '思考',
  'chat.streaming': '正在生成',
  /* ── 上下文更新 chip(U3)──────────────────────────────────────────────
   * 块名是**回合通道片段 id 的人话名**,不是这里发明的分类:改名要去产地
   * (prompts/builder.ts 的 turn 片段 / variable-board.ts / plugin-context.ts)。
   * 壳不认识的块 id **原样显示 id**,不进字典 —— 那是数据不是文案。 */
  'chat.contextDeltaTitle': '上下文更新',
  'chat.contextDeltaCount': '{name} {n}',
  'chat.contextDeltaRemoved': '移除 {n}',
  'chat.contextDeltaGone': '已移除',
  'chat.contextDeltaCollapse': '收起',
  'chat.contextDeltaBlockVariables': '变量',
  'chat.contextDeltaBlockTodo': '待办',
  'chat.contextDeltaBlockSkills': '技能',
  'chat.contextDeltaBlockActiveProject': '当前项目',
  'chat.contextDeltaBlockKnownProjects': '项目清单',
  'chat.contextDeltaBlockAgentsMd': '项目约定',
  'chat.contextDeltaBlockVoice': '语音',
  'chat.contextDeltaBlockPlugins': '插件',
  /* S4-b 笔 6b:新后端的环境块(扩展 workspace / mcp / threads 写的那几块)。 */
  'chat.contextDeltaBlockWorkdir': '工作目录',
  'chat.contextDeltaBlockPermissions': '权限',
  'chat.contextDeltaBlockBackground': '后台命令',
  'chat.contextDeltaBlockDate': '日期',
  'chat.contextDeltaBlockMcp': 'MCP',
  'chat.contextDeltaBlockThreads': '线程',
  'chat.contextDeltaBlockProjects': '项目',
  'chat.retry': '重试',
  'chat.discard': '不发了',
  /* ── 压缩折痕(U2)────────────────────────────────────────────────────
   * 「重试」不在这里 —— 它复用 `chat.retry`(同一件事在同一台上不该有两种叫法)。
   * provider 那句失败原文是**数据**,原样显示,不进字典。
   * 分隔号 `·` 是排版,拼在代码里(与上下文更新折痕那一行同一手)。 */
  'chat.compactRunning': '正在压缩上下文',
  'chat.compactProgress': '{chunk} / {total}',
  'chat.compactDone': '已压缩 {n} 条',
  'chat.compactSize': '{before} → {after}',
  'chat.compactRetained': '剩 {after}',
  'chat.compactFailed': '压缩失败',
  'chat.compactCollapse': '收起摘要',
  /* 流式读数行(台一定稿):一句话说完「还活着 + 跑了多久」。
   * tokens 那一格**不在这句话里** —— 壳今天没有活的 token 产地,详见汇报的留账。
   * 09-05:`{s}s` 改成 `{d}` —— 值由 `format/quantity.formatDuration` 交出来时
   * **已经带着单位**(一位小数的 `12.4s`,分钟档是 `1m 05s`),字典里再补一个
   * `s` 就会在分钟档写出 `1m 05ss`。单位归产地,不归模板。 */
  'chat.streamReadout': '正在生成 · {d}',
  /* ── 活性读数(§6.6)—— 「它是在接收流式,还是卡住了」───────────────────
   * 判据是**静默时长**(上一次收到 delta 到此刻),不是总耗时:一轮跑十分钟但
   * 每秒都在吐字是正常的,跑三十秒一个字没来才是异常。两句话分两键:软阈值只
   * 陈述事实(不下结论),硬阈值才补一句判断 —— 「可能」两个字不许去掉,
   * 壳没有能力知道它真的卡死了。 */
  'chat.streamStalled': '已 {silent} 没有新内容 · {d}',
  'chat.streamStuck': '可能卡住了',
  'chat.stop': '停止',
  /* ── 收场通知(2026-09-09 `length` 事故)────────────────────────────────
   * 这一轮**为什么提前结束**。事实全在账本里(`request/end.stopReason` + 同一条
   * 请求的配方与用量),这几句只是把它说成人话。
   * 「哪些收场原因值得占屏幕」不在这里 —— 那是 core 的 `stop-reasons.ts` 那张表,
   * 壳按它交出来的 `kind` 查这几个键。表里加一档而这里还没有对应句子时,落到
   * `chat.stopGeneric`(原样摆出 provider 的词),不会说错话。
   * 四句 output-limit 的分法:有没有可见正文 × 知不知道上限是多少。没有正文而
   * 产出几乎全是推理,那不是「被截断」,是「想完就没额度了,一个字没回」——
   * 用户要做的事不一样(前者续写,后者调上限 / 少让它想)。
   * `{max}` 已经带着进位(`format/quantity`),模板里不再补单位以外的东西。 */
  'chat.stopOutputLimit': '输出达到上限 {max} token,回复被截断',
  'chat.stopOutputLimitNoLimit': '输出达到上限,回复被截断',
  'chat.stopOutputLimitThinking': '输出达到上限 {max} token,思考还没结束就被截断,没有生成回复',
  'chat.stopOutputLimitThinkingNoLimit': '输出达到上限,思考还没结束就被截断,没有生成回复',
  'chat.stopContentFilter': '回复被内容过滤截断',
  /* provider 报的那个词是**数据**,原样摆出来,不进字典。 */
  'chat.stopGeneric': '回复提前结束({reason})',
  'chat.copy': '复制',
  /* 幽灵动作行整条的名字(读屏软件读它,眼睛看到的是两个字钮)。 */
  'chat.messageActions': '这条回复的动作',

  /* ── 跟随丸(§5.3 三张脸)────────────────────────────────────────────────
   * 三张脸只有两句字:生成中那张**一个字都不写**(三个点带动画,09-04 用户定),
   * 所以它只有无障碍名。箭头是文案的一部分(它说的是「往下」这个方向),
   * 不是图标 —— 图标会跟着字号变、会被换主题的人换掉,而这个箭头不该。 */
  'chat.follow.sent': '↓ 已发送',
  'chat.follow.reply': '↓ 回到最新',
  /* 生成中那张脸的无障碍名:先说此刻在发生什么,再说按下去会怎样。 */
  'chat.follow.streamingLabel': '正在生成,回到最新',
  'chat.tool.pending': '待执行',
  'chat.tool.queued': '排队中',
  'chat.tool.received': '已收齐',
  'chat.tool.executing': '执行中',
  'chat.tool.completed': '已完成',
  'chat.tool.failed': '失败',
  'chat.tool.cancelled': '已取消',
  'chat.tool.inputStreaming': '参数生成中',
  /* ACP A2-c:外部 agent 自报的「跑到哪一步」(替状态词,不替耗时)与卡脚的终端钮。 */
  'chat.tool.phasePending': '等待',
  'chat.tool.phaseInProgress': '进行中',
  'chat.tool.openTerminal': '打开终端',
  'chat.tool.terminalGone': '这格终端已经关了',
  /* ACP A4-a / A2-c:agent 经宿主工具面 `send_notification` 发来的一条提醒 ——
   * 会话里一行系统行,会话不在屏上时再进通知中心。`agent` 是名册上的名字。 */
  'chat.agentNotice.label': '{agent} 的通知',
  'chat.agentNotice.title': '{agent}:{title}',
  'chat.agentNotice.untitled': '{agent} 发来通知',
  /* S4-b 笔 6a:新后端里超过 64KB 的正文只在账本里留一枚引用,取回来之前屏上是这一句;
   * 工具结果截过、完整输出已经清掉(对话结束了)时接在截过的那份后面的一句。 */
  'chat.nextBlobPending': '(这段内容 {size},正在取…)',
  'chat.nextBlobFailed': '(这段内容 {size},读不到)',
  'chat.tool.nextFullOutputCleared': '完整输出只在对话进行中保留',
  /* S4-b 笔 6b:别的会话推到这条会话里的通知(新后端的 notice/posted)—— 复用 agent 提醒那一种系统行,
   * `from` 是来源会话发通知那一刻的标题;点一下去那条会话。 */
  'chat.ledgerNotice.reply': '{from} 的回复',
  'chat.ledgerNotice.permission': '{from} 要授权',
  'chat.ledgerNotice.status': '{from} 的状态',
  'chat.ledgerNotice.file': '{from} 发来文件',
  'chat.ledgerNotice.someSession': '另一条会话',
  'chat.ledgerNotice.attachments': '附件:{names}',
  /* S4-b 笔 10:新后端的权限卡答不出去时说的那句(卡留着,还能再答)。认得出的具名错误换成这几句,
   * 别的(连不上后端这类)照抄那句原话。 */
  'chat.nextPermissionGone': '这张卡已经不在等回答了,可能已在别处答掉',
  'chat.nextPermissionNoAlways': '这张卡没有「以后不问」这一项,只能允许一次或拒绝',
  'chat.nextPermissionSessionGone': '这条会话已经不在了',
  /* S4-b 笔 7:新后端的分支 —— 分了叉的用户消息下那颗「‹ 2 / 3 ›」(组的可访问名与两颗钮),以及带渠道的会话不许重试时那一句。 */
  'chat.branch.label': '分支 {n} / {total}',
  'chat.branch.prev': '上一个分支',
  'chat.branch.next': '下一个分支',
  /* S4-b 笔 11:新后端换到一条手里没有的分支要先取它那一页,取不到时说这一句(屏上照旧是原来那条)。 */
  'chat.branch.loadFailed': '这条分支没取到,还在看原来那条',
  /* S4-b 笔 9:新后端的附件 —— 发出去之前模型卡说收不了、后端按错误码拒的几种,以及气泡里附件的两种标记。 */
  'chat.nextAttachmentRefused': '这个模型看不了「{name}」,换一个看得了的模型再发',
  'chat.nextAttachmentGone': '附件不存在或读不了',
  'chat.nextAttachmentIsDirectory': '附件是目录,不能发',
  'chat.nextAttachmentTooLarge': '附件超过 32MB',
  'chat.nextAttachmentTypeUnsupported': '这种文件模型看不了',
  'chat.nextAttachmentTextTooLarge': '文本附件超过 256KB:放进工作目录让模型自己读,或拆小',
  'chat.nextAttachmentModelRefused': '会话当前的模型看不了这种附件,换一个看得了的模型再发',
  'chat.attachment.changed': '发送后改过',
  'chat.attachment.gone': '文件已不在',
  'chat.nextRetryChannel': '接渠道的会话不能重试',

  /* ── 工具卡(C2-a:一种卡 / 头行 / 三段流中态)──────────────────────────
   * 成果词是**事实的复述**,不是打卡词:「N 行」「+a −d」「退出 0」都在说这次
   * 调用做出了什么。上面那八档状态从此只在「还没有成果词可说」时才露面。
   *
   * C2-a 退役三键:`durationMs` / `durationS`(耗时改走 §5.7 的唯一产地
   * `format/quantity.ts`,只到 0.1s、永不写毫秒 —— 一个数的写法本来就没有译文)、
   * `toolGroup.count`(「执行了 N 步」那句计数旁白随头行退役)、
   * `toolGroup.moreKinds`(头行的溢出改写「+N」,是数不是话)。 */
  'chat.tool.lines': '{n} 行',
  'chat.tool.diffStat': '+{add} −{del}',
  'chat.tool.exitOk': '退出 0',
  'chat.tool.exitCode': '退出 {code}',
  'chat.tool.results': '{n} 条结果',
  'chat.tool.arguments': '参数',
  'chat.tool.result': '结果',
  'chat.tool.noResult': '这次调用没有留下结果',
  /* 执行中的行现在也能展开(C2-a 拍点 ⑩):它还没到留下结果的时候,
   * 对一条正在跑的调用说「没有留下结果」是说错,不是说少。 */
  'chat.tool.noOutputYet': '还没有输出',
  /* C2-b:一次还在跑的调用**此刻**报出来的输出。它是读数不是结果 —— 每来一份
   * 快照整段替换,也从不进账本。 */
  'chat.tool.liveOutput': '实时输出',
  /* 活性读数(§6.6)。壳**只会说「多久没收到数据」**,「卡住了」永远不是壳的判断
   * —— 真正的收场是引擎那一侧的超时与重试,这一行只是让那段等待看得见。 */
  'chat.tool.stallArgs': '参数已 {n} 秒没有新字符',
  'chat.tool.stallData': '已 {n} 秒没收到数据',
  'chat.tool.stallStuck': '可能卡住了',
  'chat.toolGroup.failed': '{n} 失败',
  'chat.toolGroup.times': '×{n}',

  /* ── 检索段(§5.3 四件套) ─────────────────────────────────────────────
   * 查询词、标题、域名、摘录一律是**外部事实**,不进字典 —— 换一门语言它们
   * 不该跟着变。这里只有句子的骨架。 */
  'chat.research.label': '检索',
  'chat.research.sources': '{n} 个来源',
  'chat.research.queries': '{n} 组查询',
  'chat.research.direct': '直接打开',
  'chat.research.noSources': '这一组没有搜到来源',
  'chat.research.openFailed': '未读到正文',
  /* 说不清此刻在忙哪一件时的那句话 —— 不编一个查询词把句子撑起来。 */
  'chat.research.working': '正在检索',
  /* 收起行:N 个来源里真打开读过的那几篇(其余只在搜索结果里露过面)。 */
  'chat.research.readCount': '细读 {n} 篇',
  'chat.research.unread': '{n} 篇未读到',
  'chat.research.searchFailed': '{n} 次搜索失败',
  /* 流中态步骤单。 */
  'chat.research.found': '已找到 {n} 个来源',
  'chat.research.steps': '{n} 步',
  'chat.research.olderSteps': '前面还有 {n} 步',
  'chat.research.verbSearch': '搜索',
  'chat.research.verbRead': '阅读',
  'chat.research.resultCount': '{n} 条',
  'chat.research.noResults': '没有结果',
  'chat.research.stepFailed': '失败',
  'chat.research.read': '已读',
  /* 展开清单与来源详情。 */
  'chat.research.filterLabel': '筛选来源',
  'chat.research.filterAll': '全部 {n}',
  'chat.research.filterRead': '只看已读 {n}',
  'chat.research.openInBrowser': '在内置浏览器打开',
  'chat.research.copyLink': '复制链接',
  'chat.research.rawCall': '看原始调用',

  /* ── 内容块的壳(檐上的动作、限高折叠、降级说明) ─────────────────────
   * 块的 `reason`(unknown-kind:… / tool-default)是**标识**不是文案,
   * 与错误边界的 `where` 同一条判据:换语言它不该跟着变,所以它不在这儿。 */
  'block.actions': '更多动作',
  /* 能跑的那几种围栏(bash/sh/zsh/shell/console)檐上多的这一颗,排在复制前面。 */
  'block.action.run': '运行',
  'block.action.copySource': '复制源码',
  'block.action.copyMarkdown': '复制 Markdown',
  'block.action.copyCsv': '复制 CSV',
  /* 列头上的 ⧉ —— 块内热区,不进檐上的动作组,但共用同一个执行器。 */
  'block.action.copyColumn': '复制这一列',
  'block.action.viewSource': '查看源码',
  'block.action.hideSource': '收起源码',
  /* 图的两格(P3):放大常显在檐上,下载 PNG 收在 ⋯ 里。 */
  'block.action.zoom': '放大',
  'block.action.downloadPng': '下载 PNG',
  'block.expand': '展开',
  'block.collapse': '收起',
  /* 超宽表的削列尾格(R4b):文字读数,不是计数徽。 */
  'block.table.moreColumns': '还有 {n} 列',
  'block.renderFailed': '这块没画出来',
  /* 放大浮层没有可见标题,这句是它的无障碍名。 */
  'block.zoom.label': '放大预览',
  /* 图渲染失败:一行灰说明 + 渲染器的原话(原话不进字典,它是事实不是文案)。 */
  'block.figure.renderFailed': '这张图没画出来',
  /* 图片块的五句 + 行内芯片那一句(正本 apps/desktop-react/docs/markdown-image-2026-09.md)。
   * 地址、alt、宿主名都是**数据**,所以只有 {host} / {alt} 这两个插值位,别的不进字典。 */
  'block.image.load': '加载图片',
  'block.image.remote': '来自 {host} 的图片',
  'block.image.loadFailed': '这张图没加载出来',
  'block.image.noBase': '相对路径,这里没有文档位置',
  'block.image.badScheme': '不支持的地址',
  /* 行内图芯片的读屏名:芯片上只有名字,「图片」两个字靠这一句补。 */
  'block.image.inline': '图片 {alt}',
  /* 公式排不出来的两句。块那一档有地方画一行说明(原话另起一格,与图块同形);
   * 行内那一档在一句话中间,只有一只 Tooltip 的位置,所以人话与原话合成一句。 */
  'block.math.failed': '这条公式没排出来',
  'block.math.renderFailed': '这条公式没排出来:{message}',

  /* ── Quick Look ───────────────────────────────────────────────────── */
  'quicklook.enter': '进入 ↵',
  'quicklook.dismiss': '收回',
  'quicklook.hintSwitch': '换会话',
  'quicklook.hintEnter': '进入',
  'quicklook.prev': '上一个会话',
  'quicklook.next': '下一个会话',
  /* 模型 / agent 徽的悬停说明:徽面上是**数据**(模型名、agent id),说明才是文案。 */
  'quicklook.modelTitle': '模型 · {model}',
  'quicklook.agentTitle': 'Agent · {agent}',
  /* 消息数(产地 SessionMeta.messageCount)。0 是真值,所以「0 条消息」照常说得出口。 */
  'quicklook.messageCount': '{count} 条消息',
  'quicklook.messageCountOne': '{count} 条消息',
  'quicklook.loading': '正在读消息…',
  'quicklook.empty': '这条会话还没有消息',
  'quicklook.roleUser': '你',
  'quicklook.roleAssistant': 'AI',
  'quicklook.roleSystem': '系统',
  'quicklook.roleError': '错误',

  /* ── 会话种类徽(一个字的徽 + 它的悬停全称) ───────────────────────── */
  'kind.chatBadge': '话',
  'kind.roomBadge': '室',
  'kind.dmBadge': '私',
  /* agent ⇄ agent 私聊。徽用符号而不是汉字:它说的正是「两头都不是人」这件事,
   * 而 ⇄ 在两门语言里读法相同(en 那本原样同一个字符)。 */
  'kind.swapBadge': '⇄',
  'kind.workBadge': '工',
  'kind.agentBadge': '代',
  'kind.chat': '会话',
  'kind.room': '房间',
  'kind.dm': '私聊',
  'kind.swap': 'Agent 私聊',
  'kind.work': '派工',
  'kind.agent': '代理执行',

  /* ── 会话卡 ───────────────────────────────────────────────────────── */
  'card.preview': '预览',

  /* ── 钢琴键会话目录(键上的文本是消息内容,属于 mock,不在这儿) ────── */
  'toc.title': '会话目录',
  'toc.jumpTo': '跳到第 {index} 条消息',
  'toc.empty': '这条会话还没有目录',
  'toc.chapterTask': '任务',
  'toc.chapterQuestion': '问答',

  /* ── 相对时间(纯函数只产出标识,成品句子在这里拼) ─────────────────── */
  'time.clock': '{hh}:{mm}',
  'time.yesterday': '昨天',
  'time.date': '{month}月{day}日',
  'time.weekday0': '周日',
  'time.weekday1': '周一',
  'time.weekday2': '周二',
  'time.weekday3': '周三',
  'time.weekday4': '周四',
  'time.weekday5': '周五',
  'time.weekday6': '周六',
  /* 月份名。中文是「9 月」,英文是「September」—— 一门语言一种体例,
   * 所以它是一族十二条,而不是一个 '{month} 月' 的模板(那样英文拼不出月名)。
   * 本年的分节标题**就是**这一条;跨年的由 expose.sectionMonthYear 再包一层。 */
  'time.month1': '1 月',
  'time.month2': '2 月',
  'time.month3': '3 月',
  'time.month4': '4 月',
  'time.month5': '5 月',
  'time.month6': '6 月',
  'time.month7': '7 月',
  'time.month8': '8 月',
  'time.month9': '9 月',
  'time.month10': '10 月',
  'time.month11': '11 月',
  'time.month12': '12 月',

  /* ── 快捷键字面(两种语言相同,但仍走字典:组件里不落字面文案) ────── */
  'shortcut.left': '←',
  'shortcut.right': '→',
  'shortcut.space': 'Space',
  'shortcut.esc': 'Esc',
  'shortcut.enter': '↵',

  /* ── 分区错误边界(工程卫生批①)──────────────────────────────────── */
  'error.title': '这块崩了',
  'error.hint': '其余部分还在正常跑。点重试重新挂载这一块;还是不行就把下面的技术细节发给我们。',
  'error.retry': '重试',
  'error.detail': '技术细节',

  /* ── 性能 HUD(dev 工具,localStorage `onething.perfHud` 开)────────── */
  'perf.title': '性能',
  'perf.empty': '暂无读数',
  'perf.longFrame': '长帧 {ms}ms',
  'perf.slowEvent': '{name} 延迟 {ms}ms',
  'perf.span': '{name} {ms}ms',
  'perf.budgetOk': '在预算内',
  'perf.budgetOver': '超预算',
  'perf.close': '关闭性能 HUD',
  'perf.report': '聚合',
  'perf.reportHint': '按名字聚成 p50/p95/max,打进控制台',
  'perf.rowDetail': '展开这条的完整现场',
  'perf.batchMore': ',本批另有 {count} 条',
  'perf.batchRest': '本批另有 {count} 条超预算:',

  /* ── 通知系统(08-30 批)────────────────────────────────────────────────
   * 面板标题不另起一个键:它就是 'item.notifications' 那两个字,
   * 同一句话不该有第二个键(与 SHELF_SIDE_CHOICES 复用 Dock 那四个边键同一条)。
   * 组头三个键与 'time.yesterday' 刻意分开:那一个是时间戳里的「昨天」,
   * 这三个是列表的**组标**(英文小写、灰、字距撑开),两种体例不共用一个键。 */
  'notify.filterAll': '全部',
  'notify.filterWarn': '警告',
  'notify.filterError': '错误',
  'notify.filterLabel': '按级别过滤',
  'notify.copyAll': '复制全部',
  'notify.markAllRead': '全部已读',
  'notify.clear': '清空',
  'notify.today': '今天',
  'notify.yesterday': '昨天',
  'notify.earlier': '更早',
  'notify.empty': '还没有通知',
  'notify.repeat': '×{count}',
  'notify.openLog': '打开完整日志(app.jsonl)',
  'notify.more': '+{count} 更早 · 打开通知中心',
  /* 弹框上通往通知中心那条可展开记录的门(09-01:栈与完整 URL 不铺在弹框上)。 */
  'notify.viewDetails': '查看详情',

  /* 各产地报出来的那句话。它们是**界面文案**(换语言要跟着变),
   * 所以在字典里;而错误本身的文字是数据,原样进 body / detail。 */
  /* 09-01 改人话:从前这里直接摆 `event.filename`(一条带 ?t= 的完整模块 URL),
   * 用户读到的是一句机器话。现在 {where} 收的是短名(见 services/crash.ts 的
   * shortWhere),完整那条在详情里。 */
  'notify.crash': '界面出错了 · {where}',
  'notify.disconnected': '没连上 core',
  'notify.sendFailed': '消息没发出去',
  'notify.createSessionFailed': '新建会话失败',
  'notify.bindWorkdirFailed': '会话已建,但没归进项目目录',
  'notify.abortFailed': '停止没有发出去',
  'notify.abortStuck': '停止发出去了,这一轮还没收尾',
  'notify.abortStuckHint': '命令已经被 core 收下;收尾要等引擎那边结束这一轮。',
  // 08-31 起复制反馈就地长在按钮上,notify.copied / copyFailed 两键成孤儿(照仓惯例保留)。
  'common.copied': '已复制',
  'common.copyFailed': '没能复制',
  // 09-02 批 6:「正在保存…」是**任何一颗异步钮**的忙态话,不是查看器的话。
  // 从前三处(查看器存盘、模型目录手填钮、总览新建卡)借的都是 `viewer.saving` ——
  // 一个域的键被别的域借用,改一个字就会在两个不相干的面上同时变。
  'common.saving': '正在保存…',
  /* 任何一颗**不是在存东西**的异步钮的忙态话(音乐那十三条做法都是)。 */
  'common.working': '进行中…',
  'notify.copied': '已复制这条回复',
  'notify.copyFailed': '没能复制',
  'notify.retryFailed': '重试没有发出去',
  'notify.retryRejected': '重试被 core 拒了',
  'notify.retryBusy': '这一轮还在跑,先停止再重试',
  'notify.retryBusyHint': '重试会删掉这条回复重新生成;引擎忙的时候不发。',
  'notify.retryStuck': '重试发出去了,core 还没开新一轮',
  'notify.retryStuckHint': '命令已经被 core 收下,但账本上没长出新的 run。',
  'notify.permissionFailed': '审批没有发出去',

  /* ── 权限卡与已授权账页(应用级许可 · 壳半边,2026-09-10)───────────────────
   * **效果类那 17 个名字是后端枚举 → 字典键的一张明表**(照 content/tools/status.ts
   * 的 TOOL_STATUS_KEYS 立法):不拼键、认不出来的原样摆那个英文枚举 —— 那是事实,
   * 编一句中文是猜。表在 content/permission/effect-label.ts。
   * **资源串(路径 / 地址 / 命令)一个字都不在字典里**:它们是数据。 */
  'permission.waiting': '等待授权:{title}',
  'permission.queuedLabel': '排队等待授权:{title}',
  'permission.queued': '排在前一个审批后面',
  'permission.allowOnce': '允许一次',
  'permission.allowSession': '本会话',
  'permission.allowWorkdir': '本工作目录',
  'permission.allowAlways': '始终允许「{app}」',
  'permission.reject': '拒绝',
  'permission.sending': '提交中…',
  'permission.answeredAllow': '已允许,等核心确认',
  'permission.answeredReject': '已拒绝,等核心确认',
  'permission.diffLabel': '改动',
  'permission.effect.read': '读取',
  'permission.effect.file_edit': '改文件',
  'permission.effect.file_write': '写文件',
  'permission.effect.file_destructive_edit': '覆盖文件',
  'permission.effect.bash': '执行命令',
  'permission.effect.mcp': '调用 MCP 工具',
  'permission.effect.external_directory': '访问项目之外的目录',
  'permission.effect.sensitive_file_read': '读取敏感文件',
  'permission.effect.capability_change': '改指向',
  'permission.effect.net_fetch': '访问网络',
  'permission.effect.user_ask': '向你提问',
  'permission.effect.session_message': '往会话里发消息',
  'permission.effect.session_spawn': '新建会话',
  'permission.effect.session_destructive': '删会话内容',
  'permission.effect.plugin_exec': '运行插件',
  'permission.effect.external-agent': '调用外部 agent',
  'permission.effect.ui_change': '改界面',
  'permission.effect.browser_navigate': '让内置浏览器去一个地址',
  'permission.effect.mcp_consent': 'MCP 服务器请求许可',
  /* ── 搜索 · 语义召回(content/settings/SearchSettings.tsx;设计
   * docs/design/search-index-2026-09.md §15)────────────────────────────────
   * 判据在 `data/search-settings-source.ts` 的 `semanticPhaseOf` / `semanticModelPhaseOf`,
   * 两族句子(开关行 / 模型行)各说各的。模型 id 是数据,不进这里 —— 09-17 报障后
   * 它连屏都不上了。
   *
   * **09-17 报障后整族重写**(用户:「你的 label 这么冗余吗?上面显示已下载,下面
   * 正在下载中,有毛病?……这是给用户看的吗?」)。三条规矩:
   *  ① 一句话只说一件事,能省的字省掉(「打开后会在后台给全部消息建一份向量索引」
   *     那种交代实现的长句退役);
   *  ② 「下载」二字只属于模型行;
   *  ③ 认得出的失败**不把机器原话括在屏上** —— 原话挂 Tooltip,只有「不认识」那一类
   *     把原话直接上屏(不认识时没有人话可说)。 */
  'settings.sectionSearch': '搜索',
  'search.semanticLabel': '按含义找',
  'search.semanticHint': '字面搜不到时,再按意思相近的找。',
  'search.semanticLoadFailed': '搜索设置拉不到',
  'search.semanticSaveFailed': '这一格没能存上',
  'search.semanticStatusUnknown': '检查中…',
  'search.semanticStatusUnsupported': '这个版本不支持',
  'search.semanticStatusNeedsModel': '先下载模型',
  'search.semanticStatusStarting': '正在启动…',
  'search.semanticStatusEmbedding': '正在建立索引…',
  'search.semanticStatusEmbeddingCount': '正在建立索引,还剩 {count} 条',
  'search.semanticStatusReady': '已就绪',
  'search.semanticStatusFailed': '没跑起来',
  'search.semanticStatusFailedReason': '没跑起来:{reason}',
  'search.semanticStatusFailedNetwork': '没跑起来:连不上,检查网络代理',
  'search.semanticStatusFailedRuntime': '没跑起来:这台机器跑不了这个模型',
  'search.semanticStatusFailedModel': '没跑起来:模型文件不完整,重新下载',
  'search.semanticModelLabel': '模型',
  /* ── 模型那一行(2026-09-17:用户裁「把开关和下载模型拆开,下载要能知道进度」)──
   * 字节数由 `format/quantity` 的 formatBytes 念(单位符号是数据,不进字典),
   * 这里的句子只负责它周围那半句人话。副文案五态,判据在 `semanticModelPhaseOf`。
   * `semanticModelDownloading` 只当进度条的 aria-label(屏上那半句由下面两行说)。 */
  'search.semanticModelUnknown': '检查中…',
  'search.semanticModelAbsent': '未下载',
  'search.semanticModelAbsentSize': '未下载 · 约 {size}',
  'search.semanticModelDownloading': '正在下载模型',
  'search.semanticModelDownloadingSize': '已下载 {loaded}',
  'search.semanticModelDownloadingProgress': '{loaded} / {total} · {percent}%',
  'search.semanticModelReady': '已下载',
  'search.semanticModelReadySize': '已下载 · {size}',
  'search.semanticModelFailed': '没下成',
  'search.semanticModelFailedReason': '没下成:{reason}',
  'search.semanticModelFailedNetwork': '没下成:连不上,检查网络代理',
  'search.semanticModelFailedRuntime': '没下成:这台机器跑不了这个模型',
  'search.semanticModelFailedFiles': '没下成:文件不完整,重试一次',
  'search.semanticModelDownload': '下载',
  'search.semanticModelRetry': '重试',
  'search.semanticModelCancel': '取消',
  'search.semanticModelRemove': '删除',
  'search.semanticModelRemoveBlocked': '先关掉开关',
  /* ── 占用空间(2026-09-18;content/settings/SearchStorage.tsx)──────────────
   * 用户 09-17:「我要知道搜索占得空间,不管是现在的 fts5 还是向量库。」
   * 这一节只回答「占了多少」,所以没有一句解释性的文案 —— 四个名词 + 两句状态。
   * 字节数由 `format/quantity` 的 `formatBytes` 念,单位符号是数据不进字典。 */
  'search.storageTitle': '占用空间',
  'search.storageLexical': '字面索引',
  'search.storageVector': '向量库',
  'search.storageModel': '模型',
  'search.storageTotal': '合计',
  'search.storageMeasuring': '计算中…',
  'search.storageFailed': '没量出来',
  /* ── 内置浏览器(B2′:content/settings/BrowserSettings.tsx)──────────────────
   * 「开着会有什么后果」那两句是**会造成后果的警告**,所以它们是文案不是数据,
   * 双语成对。端口是数据,由 `{port}` 插进来 —— 换一门语言它不该变。 */
  'settings.sectionBrowser': '内置浏览器',
  'settings.sectionNetwork': '网络代理',
  'network.enable': '使用网络代理',
  'network.hint': '修改自动保存，对应用和内置浏览器的新请求生效，无需重启。',
  'network.url': '代理地址',
  'network.urlHint': '支持 HTTP、HTTPS 和 SOCKS5。停止输入后自动保存，也可按回车或移开焦点立即保存。',
  'network.bypass': '不使用代理的地址',
  'network.bypassHint': '多个地址用分号或逗号分隔，例如 localhost;127.0.0.1;*.local。',
  'network.urlRequired': '请先填写代理地址，再启用代理。',
  'network.urlInvalid': '请输入有效的代理地址，例如 http://127.0.0.1:7890。',
  'network.urlProtocol': '代理地址应以 http://、https:// 或 socks5:// 开头。',
  'network.loading': '正在读取代理设置…',
  'network.loadFailed': '无法读取代理设置',
  'network.saveFailed': '尚未保存，已保留你的修改，请重试。',
  'network.pending': '等待保存修改…',
  'network.unsavedInvalid': '尚未保存，请修正代理地址后再应用修改。',
  'network.enabledStatus': '已保存 · 代理已启用',
  'network.disabledStatus': '已保存 · 代理已关闭，使用直连',
  'network.retry': '重试',
  'network.retrySave': '重新保存',
  'network.test': '测试连接',
  'network.testing': '正在测试…',
  'network.testHint': '检测能否访问 Google 连通性检查地址，10 秒后超时。',
  'network.testSuccess': '连接成功',
  'network.testFailed': '连接失败',
  'network.environmentStatus': '正在使用启动时环境变量里的代理 · 在这里改过之后以这里的设置为准',
  'network.testTimeout': '10 秒内没有回应',
  'network.testProxyUnreachable': '连不上代理服务器，请检查地址和端口，或代理是否在运行',
  'network.testProxyRejected': '代理拒绝了这次连接，可能需要账号和密码',
  'network.testUnreachable': '连不上连通性检查地址',
  'network.testHttpStatus': '连通性检查地址返回了 HTTP {status}',
  'network.testOther': '未能连上',
  'browser.cdpLabel': '允许 AI 与外部工具控制(CDP)',
  'browser.cdpHint':
    '开启后下次启动生效;本机任何程序都能驱动这个浏览器,包括登着账号的页面与 onething 自己的界面。',
  'browser.loadFailed': '浏览器设置拉不到',
  'browser.cdpSaveFailed': '这一格没能存上',
  'browser.mcpInstall': '给 AI 装上',
  'browser.mcpInstalling': '安装中…',
  'browser.mcpInstalled': '已装上',
  'browser.mcpInstalledNote': '已装上,重启 onething 后 AI 可用。',
  'browser.mcpInstallFailed': '没能装上',
  'browser.copyConfig': '复制给 Claude Code / Cursor 的配置',
  'browser.copyConfigTip': '复制一段 JSON,贴进它们的 MCP 配置里。',
  'browser.cdpPortNote': '调试口开在 127.0.0.1:{port},只监听本机。',
  'browser.newPageNote': 'new_page 在 Electron 上不可用,AI 开新标签走内置 browser 工具。',
  'browser.searchEngineLabel': '地址栏搜索用',
  'browser.searchEngineHint': '地址栏里打一句不像网址的话时,去哪儿搜。',
  'browser.searchEngineSaveFailed': '搜索引擎没能存上',
  'browser.profilesLabel': '身份',
  'browser.profilesHint': '一格身份 = 一套独立的 cookie 与登录。同一个网站可以用两个号各开一格标签页。',
  'browser.profileName': '身份的名字',
  'browser.profileAdd': '新建身份',
  'browser.profileDelete': '删掉这个身份',
  'browser.profileDeleteTitle': '删掉「{name}」?',
  'browser.profileDeleteBody': '这个身份下的登录与数据会消失,它开着的标签页会被关掉。这一下撤不回来。',
  'browser.profileDeleteConfirm': '删掉',
  'browser.defaultProfileLabel': '新标签页用哪个身份',
  'browser.profileSaveFailed': '身份没能存上',
  'settings.sectionPermissions': '已授权',
  'permissions.hint': '这些是你点过「本会话」「本工作目录」「始终允许」之后记下来的许可。',
  'permissions.empty': '还没有记下任何许可 —— 每一次动手都会问你。',
  'permissions.loadFailed': '授权账页拉不到',
  'permissions.revokeFailed': '撤销没有成功',
  'permissions.ungrouped': '单条许可',
  'permissions.revoke': '撤销',
  'permissions.revoking': '撤销中…',
  'permissions.revokeApp': '全部撤销',
  'permissions.scopeSession': '本会话',
  'permissions.scopeWorkspace': '本工作目录',
  'permissions.revokeOne': '撤销「{what}」',
  'permissions.revokeAppOf': '撤销「{app}」的全部许可',
  'permissions.commandsTitle': '放过的命令',
  'permissions.commandsHint': '在权限卡上点了「这几类以后不问」的命令记在这里,只在那个工作目录里算。',
  'permissions.commandsEmpty': '还没有放过的命令 —— 跑命令前都会先问你。',
  'permissions.rulesLoadFailed': '读不到这一节',
  'permissions.ruleRemove': '不再放过',
  'permissions.ruleRemoveOf': '不再放过「{what}」({dir})',
  'permissions.ruleRemoveFailed': '没能删掉这条命令',
  'permissions.saveFailed': '没能保存',
  'permissions.saving': '保存中…',
  'permissions.connectorsTitle': '不问就用的连接器',
  'permissions.connectorsEmpty': '每台连接器的工具都先问你。',
  'permissions.connectorAutoHint': '它的工具不问就用。',
  'permissions.askAgain': '改回先问',
  'permissions.askAgainOf': '「{name}」改回先问',
  'permissions.newSessionsTitle': '新会话',
  'permissions.defaultYolo': '新会话直接动手,不先问我',
  'permissions.defaultYoloHint': '只管之后新建的会话;每条会话里还能单独切换。',

  /* ── 文件面板(D5:content/FilesPanel.tsx)────────────────────────────────
   * 面板标题不另起一个键:它就是 'item.files' 那两个字(与通知中心复用
   * 'item.notifications' 同一条)。
   * **路径、目录名、文件名、后端的英文原话一个字都不在字典里** —— 它们是数据,
   * 换一门语言不该变(判据见 i18n/index.ts 顶部)。这里只有「这台此刻处在哪种
   * 状态」的那几句人话。 */
  'files.treeLabel': '文件树',
  'files.refresh': '重新读取',
  'files.rootLoading': '正在确定根目录…',
  'files.rootFailed': '没能确定根目录',
  /* 会话没带工作目录时退到主目录。这句话必须说出来:用户看到的不是他以为的那棵树。 */
  'files.rootFallback': '这条会话没有工作目录,显示的是主目录',
  'files.reveal': '在文件管理器中显示',
  'files.revealFailed': '没能在文件管理器中定位',
  'host.clientCannotOpenLocal': '这台客户端打不开本机的文件和文件夹。',
  /* 目录的四态。空 / 没权限 / 不在了 / 别的失败,各说各的 —— 不合并成一句
   * 「读不到」:能不能改、要不要改,取决于是哪一种。 */
  'files.dirLoading': '正在读取…',
  'files.dirEmpty': '这个目录是空的',
  'files.dirDenied': '没有权限读这个目录',
  'files.dirMissing': '这个目录不在了',
  'files.dirFailed': '读不到这个目录',
  /* 面包屑(08-31 IDE 紧凑树:面板内那个与 tab 重名的「文件」大标题退役,
   * 头上换成路径本身)。**路径的每一段都是数据**,字典里只有这一句无障碍名。 */
  'files.breadcrumb': '当前路径',
  /* 详情面(双击一行)。大小与时间只活在这里,不进树。 */
  'files.detailTypeLabel': '类型',
  'files.detailSizeLabel': '大小',
  'files.detailModifiedLabel': '修改时间',
  'files.detailPathLabel': '完整路径',
  'files.typeFile': '文件',
  'files.typeDirectory': '目录',
  'files.copyPath': '复制路径',
  'files.collapseAll': '全部收起',
  'files.hint': '单击打开 · 行尾 ⋯ 或右键出菜单',
  'files.rowMenu': '更多操作',
  'files.splitLabel': '树与查看区的分隔杆(← → 调宽度,↵ 回默认)',
  'files.menuOpen': '打开查看',
  'files.menuExpand': '展开',
  'files.menuCollapse': '收起',
  'files.openWith': '打开方式',
  'files.openIn.panel': '面板内',
  'files.openIn.stage': '主区域',
  'files.openIn.edgeBottom': '下侧钉',
  'files.openIn.edgeLeft': '左侧钉',
  'files.openIn.edgeRight': '右侧钉',
  'files.openIn.float': '浮窗',
  'files.openModeSoon': '还没接上',
  'files.menuKeep': '保留',
  'files.menuHide': '隐藏',
  'files.menuClose': '关闭',
  'files.menuOpenRight': '在右侧打开',
  'files.menuOpenBelow': '在下方打开',
  'files.openStateShown': '打开着',
  'files.openStateHidden': '打开着(已隐藏)',
  /* ── 「改动」面(正本 apps/desktop-react/docs/changes-panel-2026-09.md §3.5)───
   * 面板标题不另起一个键:它就是 'item.diff' 那两个字(与文件面复用 'item.files'
   * 同一条)。**路径、分支名、仓库名、后端的英文原话一个字都不在字典里** ——
   * 它们是数据,换一门语言不该变。这里只有「这台此刻处在哪种状态」的那几句人话,
   * 外加八个状态字母的无障碍名(屏幕上是一枚字母,读屏软件要听见一个词)。 */
  'diff.noWorkdir': '这条会话没有工作目录,没有可看的改动',
  'diff.notRepo': '这个目录不是 git 仓库',
  'diff.clean': '没有未提交的改动',
  'diff.refresh': '重新读取',
  'diff.retry': '重试',
  'diff.filesSection': '改动的文件',
  'diff.splitLabel': '文件列与 diff 的分隔杆(← → 调宽度,↵ 回默认)',
  /* 改名那一行的来处。`{from}` 是路径,是数据。 */
  'diff.renamedFrom': '← {from}',
  /* 行尾那一格(二进制文件没有行数)。它要短 —— 那一列只有 52px。 */
  'diff.binaryShort': '二进制',
  'diff.binary': '二进制文件,不展示 diff',
  'diff.truncated': '这块 diff 太大,只显示了前 1 MiB',
  /* 选中的文件在两次刷新之间被撤销了改动。 */
  'diff.noDiff': '这个文件此刻没有改动',
  /* 整文件视图(批 ③-b):导航与两句诚实态。「上一处 / 下一处」说的是**改动块**,
   * 不是行 —— 删三行加两行是一处,人读 diff 时它就是一件事。 */
  'diff.prevChange': '上一处改动',
  'diff.nextChange': '下一处改动',
  'diff.changeAt': '第 {k} 处改动,共 {n} 处',
  'diff.fileBinary': '二进制文件,不展示内容',
  'diff.fileTruncated': '这个文件太大,只读了前 1 MiB',
  /* 批⑤(正本 `docs/changes-file-view-2026-09.md` §6):列与正文拆开之后,行上那张
   * 动作表。「打开方式」与「在文件管理器里显示」两行复用目录面板那两句 —— 同一件事
   * 在两块面里说两种话,人得记两套。 */
  'diff.rowMenu': '改动动作',
  'diff.menuOpenChange': '打开改动',
  'diff.menuOpenFile': '在查看器里打开文件',
  /* 八个状态字母的无障碍名(M/A/D/R/C/?/!/T)。 */
  'diff.statusM': '已修改',
  'diff.statusA': '新增',
  'diff.statusD': '已删除',
  'diff.statusR': '已改名',
  'diff.statusC': '已复制',
  'diff.statusU': '未跟踪',
  'diff.statusX': '有冲突',
  'diff.statusT': '类型变了',
  /* 新后端(契约 `git`)的几种读不到,说人话(S4-d)。「不是仓库」不在这里:它是面板的一种状态(`diff.notRepo`)。 */
  'diff.gitUnavailable': '这台机器上没有能用的 git。装上 git 之后再点重试(macOS 上在终端里跑 xcode-select --install 装命令行开发者工具)',
  'diff.workdirGone': '这个工作目录已经不在了(被删、改名或不是目录)',
  'diff.noSession': '没有用这个目录的会话,改动是按会话的工作目录读的',

  /* 目录面板(W6-a)。 */
  'files.recentDirs': '最近打开的目录',
  'files.openDirTitle': '打开目录…',
  'files.openDirConfirm': '打开',
  'files.openDirPlaceholder': '绝对路径,例如 /Users/me/notes',
  'files.openDirFailed': '没能打开目录 {path}',
  /* 从 Agent 导入会话(ACP A5-b)。 */
  'acpImport.title': '从 Agent 导入会话',
  'acpImport.titleAgent': '从 {name} 导入',
  'acpImport.fromAgent': '从 {name} 导入…',
  'acpImport.fromAny': '从 Agent 导入…',
  'acpImport.dirTitle': '选择 {name} 会话所在的目录',
  'acpImport.pickAgent': '选一台 Agent',
  'acpImport.noAgents': '没有能导入会话的 Agent。',
  'acpImport.back': '返回',
  'acpImport.changeDir': '换一个目录…',
  'acpImport.loading': '正在读取…',
  'acpImport.loadFailed': '没有读到会话列表。',
  'acpImport.retry': '重试',
  'acpImport.unsupported': '{name} 不支持列出存着的会话({error})',
  'acpImport.unavailable': '{name} 现在连不上({error})',
  'acpImport.failed': '没有读完({error})',
  'acpImport.empty': '这个目录下没有 {name} 存着的会话。',
  'acpImport.listLabel': '存着的会话',
  'acpImport.untitled': '未命名会话',
  'acpImport.adopting': '正在导入…',
  'acpImport.adopted': '已导入',
  'acpImport.adoptFailed': '没有导入({error})',
  'acpImport.done': '已导入 {n} 条',
  'acpImport.alreadyDone': '之前导入过,打开的是那一条',
  'workbench.leafTabs': '标签',
  'workbench.hiddenTabs': '隐藏的标签',
  'workbench.hiddenNote': '已隐藏',
  /* 一颗 ⋯、一张表、两节(W7-t / B1):滚出视野的与收起来的。
   * 两节答的是同一句话 —— 「这一格此刻点不到」。 */
  'workbench.reachTabs': '够不着的标签',
  'workbench.offscreenTabs': '看不见的',
  /* ⌘W 落在关不掉的那一格上时说的那句话(W7-t / B12)——
   * 与拖拽拒绝那句同一口 announce。 */
  'workbench.tabNotClosable': '这一格关不掉 —— 它是这儿最后一格同类',
  /* 动作表自己的无障碍名(W6-c)。开它那颗钮上仍旧写着「分屏」;
   * 表自己按它**是什么**起名,不按它第一项叫什么起名。 */
  'workbench.tabActions': '标签动作',
  'workbench.rename': '重命名',
  'workbench.renameLabel': '新名字',
  'workbench.split': '分屏',
  'workbench.splitRight': '在右侧',
  'workbench.splitLeft': '在左侧',
  'workbench.splitDown': '在下方',
  'workbench.splitUp': '在上方',
  'workbench.splitterLabel': '分隔杆',
  'workbench.topbarTabs': '中央区标签',
  /* 中央区什么都没有的那一态(W7-t / A12)。空态说两句话:
   * 这儿本来该有什么、以及怎么让它回来。 */
  'workbench.centerEmpty': '这儿什么都没开着',
  'workbench.centerEmptyNew': '新建会话',
  /* 一个标签装两格(W6-a)。 */
  'workbench.pair': '二合一',
  /* 关这一格标签(W7-c 裁定 3 的第六项)。它与 tab 上那颗 ✕、与 ⌘W 是同一件事,
   * 所以句子只说动作、不带宾语 —— 宾语就是右键点中的那一格。 */
  'workbench.tabClose': '关闭',
  /* 预览格那两句(C2)。`tabPreview` 是**只念不看**的状态词(斜体给眼睛看,
   * 这一句给读屏软件听);`tabKeep` 是右键表里那一行「转正」。 */
  'workbench.tabPreview': '预览',
  'workbench.tabKeep': '保留',
  /* 钉住那一行(C3,设计 §3.4)。一个开关两句话,同一行轮流说 —— 判词在
   * `LeafActions` 的 `isCompanion` 那一格上。播报是**落定**的一部分,
   * 所以「已钉住 / 已取消钉住」跟着动作走,不是菜单的装饰。 */
  'workbench.tabPin': '钉住(不随会话收放)',
  'workbench.tabUnpin': '取消钉住',
  'workbench.tabPinned': '已钉住 —— 换会话时它留在原处',
  'workbench.tabUnpinned': '已取消钉住 —— 它跟着会话收放',
  'workbench.pairRight': '与右边的标签二合一',
  'workbench.pairLeft': '与左边的标签二合一',
  'workbench.unpair': '拆开',
  /* 格头上那颗 × 只关这一格(W7-t / B7,设计 §6)。 */
  'workbench.closePairSide': '关闭{name}',
  'workbench.unpaired': '已拆开',
  'workbench.pairedWith': '已与{name}并排',
  'workbench.pairSplitter': '两格分隔杆',
  'workbench.pairBroken': '这一格的两格读不出来',
  /* ── 拖拽(W3)—— 浮影上那句话与落区上那句话共用这一族 ─────────────── */
  'drag.toFloat': '撕成浮窗',
  'drag.toEdgeLeft': '移到左侧',
  'drag.toEdgeRight': '移到右侧',
  'drag.toEdgeTop': '移到上方',
  'drag.toEdgeBottom': '移到下方',
  /* 那一种自述了 `ContentKind.regions`,而这个落点不在里面(W5-b 裁定 8)。
   * 它顶掉了 W3 那句专供会话行的 `drag.sessionOnlyCenter`:拒绝从此由种类自述
   * 生成,不再是某一处手写的判据。 */
  'drag.regionRefused': '这一种开不到这里',
  /* **这条边摆不下**(W7-p 裁定 3):四条边与中央区分同一块地,预算不够时
   * **拒绝并保持原样**,不许把中央区压成 0(审计 A 的 A3:四边各钉 400,
   * 真机量到中央区 h=0、输入框浮在上架子的内容上)。拒绝要说话,不许静默。 */
  'stage.shelfNoRoom': '{side}放不下了 —— 先收一条架子',
  'drag.movedToEdge': '已移到{side}',
  'drag.movedIntoLeaf': '已并入{name}',
  'drag.movedToFloat': '已撕成浮窗',
  'drag.menuMoveTo': '移到架子',
  /* W3-b 裁定 8 立、W7-c 从菜单里搬到**全局命令**:条内换序的键盘等价。
   * 走的仍是同一只 `reorderTab`;命令名要在设置页那一列里说得出自己动的是什么,
   * 所以带上宾语「标签」。 */
  'keymap.moveTabLeft': '标签左移一位',
  'keymap.moveTabRight': '标签右移一位',
  'drag.reordered': '已移到第 {at} 位,共 {total} 位',
  'drag.menuTearOff': '撕成浮窗',
  /* ── 浮影下那行字(W6-b,设计 v3 §5「浮影下那行字永远不空」)──────────────
   * 它是拖拽期间**唯一一处**出现的文字:落区上不再写字。每一种落点各一句,
   * 一张表 —— 判据换了落点,字跟着换,两处不必各写一遍。 */
  'drag.hint.back': '松手放回',
  'drag.hint.strip': '放到第 {at} 位',
  'drag.hint.open': '开成新标签',
  'drag.hint.float': '松手成新浮窗',
  'drag.hint.pairLeft': '与「{name}」二合一 · 放在左侧',
  'drag.hint.pairRight': '与「{name}」二合一',
  'drag.hint.replaceLeft': '替换左半边的「{name}」',
  'drag.hint.replaceRight': '替换「{name}」',
  'drag.hint.edgeLeft': '钉成左侧架子',
  'drag.hint.edgeRight': '钉成右侧架子',
  'drag.hint.edgeBottom': '钉成下方架子',
  'drag.hint.splitLeft': '分屏到左侧',
  'drag.hint.splitRight': '分屏到右侧',
  'drag.hint.splitTop': '分屏到上方',
  'drag.hint.splitBottom': '分屏到下方',
  /* 拒绝三句(§5 第一行 + §6「不允许」+ U3 的「家不许空着」)。 */
  'drag.refuseHere': '这里不能放',
  'drag.refusePairNest': '两格的标签不能再并',
  /* U3:中央区最后一格常驻内容撕不走。**不点种类名** —— 判据认的是种类自述的
   * `resident.region`,而这句话是拒绝行里的固定一句(`DropRules.accepts` 只交
   * 一个 key,交不了变量),所以用壳自己的词说「中央区」与「一格」。 */
  'drag.refuseResidentLeave': '中央区要留一格,这一格挪不走',
  /* 09-25:全屏铺着时起拖当场作废(`useContentDrag.onStart`),这一句是给读屏的交代。 */
  'drag.refuseFull': '先退出全屏再拖',
  'drag.sideLeft': '左侧',
  'drag.sideRight': '右侧',
  'drag.sideBottom': '下方',
  'files.detailAction': '详情',
  'files.copiedPath': '已复制路径',
  'files.menuRename': '重命名…',
  'files.renameLabel': '新名字',
  'files.renameFailed': '没能改名',
  'files.renameExists': '这一层已经有「{name}」了,没有覆盖',
  'files.renameInvalid': '名字不能是空的,不能带 /,也不能是 . 或 ..',
  'files.renameSensitive': '这个位置受保护(像 ~/.ssh 这类),不能改名',
  'files.renameMissing': '要改名的那一项已经不在了',
  'files.retry': '重试',
  'files.bind': '绑定…',
  'files.bindTitle': '选择工作目录',
  'files.bindPlaceholder': '输入工作目录的绝对路径',
  'files.bindFailed': '没能绑定工作目录',
  'files.detailLoading': '正在读取信息…',
  'files.detailDenied': '没有权限读这一项的信息',
  'files.detailMissing': '这一项不在了',
  'files.detailFailed': '读不到这一项的信息',

  /* ── 文件查看器(content/viewer,F1)──────────────────────────────────────
   * 从前那一层「预览」的字典整条退役了 —— 它说的是「瞄一眼」,而这里是**看**:
   * 一份文件按它自己的样子完整地铺开(代码带行号、markdown 按正文排版、图能缩放)。
   * 文件名、路径、后端原话照旧一个字都不在字典里:它们是数据。 */
  'viewer.label': '文件查看器',
  'viewer.close': '关闭查看器',
  'viewer.reading': '正在读取…',
  'viewer.empty': '这个文件是空的',
  /* 五种「看不成」各说各的,一种都不回退到别的那一种。 */
  'viewer.binary': '这是二进制文件,没法按文本查看',
  'viewer.oversize': '这个文件超过 {limit},没有按文本打开',
  'viewer.denied': '没有权限读这个文件',
  'viewer.missing': '这个文件不在了',
  'viewer.failed': '读不到这个文件',
  'viewer.imageFailed': '这台取不到这张图的字节',
  /* 只载了开头一段(判据:真实字节数 > 已经要到的量)。 */
  'viewer.truncated': '文件有 {size},已经载入前 {shown}',
  'viewer.loadedPercent': '已载入 {percent}% · 共 {size}',
  'viewer.loadMore': '继续加载',
  /* 刷新:把盘上此刻那一份重新拿过来。与「继续加载」是两件事 —— 那个说的是
     同一次阅读继续往下,这个说的是这份东西在盘上变了。 */
  'viewer.refresh': '刷新',
  /* 各形自己那一格动作(工具条与状态栏)。 */
  'viewer.wrap': '折行',
  'viewer.mdView': '渲染方式',
  'viewer.mdRendered': '渲染',
  'viewer.mdSource': '源码',
  'viewer.zoomLabel': '缩放',
  'viewer.zoomFit': '适应',
  'viewer.zoomActual': '1:1',
  'viewer.mediaFailed': '这台取不到这个文件的字节,放不了',
  'viewer.noFile': '还没有打开的文件 —— 去文件树里点一个',
  /* ⌘L 跳转条 —— 跳转的唯一入口。四档里今天只有行号真接上。 */
  'viewer.jumpLabel': '跳转到',
  'viewer.findLabel': '在这份文件里检索',
  'viewer.findReadout': '检索 ⌘F',
  'viewer.jumpHitCount': '第 {index} 个 · 共 {total} 个',
  'viewer.jumpNoHit': '没有命中',
  'viewer.jumpPlaceholder': '行号,或 # 符号 · / 检索 · @ 改动',
  'viewer.jumpLine': '行号',
  'viewer.jumpSymbol': '符号',
  'viewer.jumpSearch': '检索命中',
  'viewer.jumpDiff': '改动处',
  'viewer.lineReadout': '行 {line}:1  ⌘L',
  /* 键位档。档只是一张表,换档即时生效。 */
  'viewer.keymapDefault': '默认键位',
  'viewer.keymapVim': 'Vim',
  /* 轻编辑:铅笔 → 等宽可写文本 → ⌘S。 */
  'viewer.edit': '编辑',
  'viewer.editDone': '完成编辑',
  'viewer.editing': '正在编辑 {name}',
  'viewer.unsaved': '未保存',
  'viewer.save': '保存 ⌘S',
  // `viewer.saving` 已删(09-02 批 6):那句话进了 `common.saving` —— 它本来就是
  // 任何一颗异步钮的忙态话,查看器只是它的第一个消费者(而后来又被另外两处借走)。
  'viewer.saved': '已保存',
  'viewer.saveFailed': '没能保存',
  'viewer.conflict': '这个文件在你打开之后被改过 —— 没有覆盖',
  'viewer.confirmTitle': '还有没保存的改动',
  'viewer.confirmBody': '{name} 有改动还没保存。关掉就没了。',
  'viewer.discard': '不保存',
  'viewer.saveAndClose': '保存并关闭',

  /* ── 模型服务(providers/:左栏家名册 + 右面按接入模式分块)─────────────────────
   * 面板标题不另起键:它就是 'item.providers' 那四个字(与文件面复用
   * 'item.files' 同一条)。
   * **provider 名、模型 id、账号邮箱、后端原话一个字都不在字典里** —— 它们是
   * 数据,换一门语言不该变(判据见 i18n/index.ts 顶部)。这里只有「这一家此刻
   * 处在哪种状态」的那几句人话。
   *
   * `providers.factRaw` 是**透传格**:副行里要嵌一段真数据(账号、尾号)时用它,
   * 这样副行那串事实仍然是同构的一串 Fact,组件不必为「有一段不用翻译」分叉。 */
  'providers.railTitle': '模型服务',
  'providers.railCount': '{count} 家已接入',
  'providers.searchPlaceholder': '搜索服务商',
  /* 窄面板里左栏收成一条图标条,这两句是那颗钮的名字(它同时是 aria-label 与提示)。 */
  'providers.railExpand': '展开服务商名册',
  'providers.railCollapse': '收起服务商名册',
  'providers.groupCloud': '云服务',
  'providers.groupLocal': '本地',
  'providers.groupCustom': '自定义',
  'providers.addCustom': '＋ 自定义服务商',
  'providers.railEmpty': '没有匹配的服务商',
  'providers.loading': '正在读取模型服务…',
  'providers.loadFailed': '读不到模型服务名册',
  'providers.retry': '重新读取',
  'providers.pickOne': '在左边选一家',

  /* 内置服务商的一句副语(详情头)。后端名册里的 `description` 就是这里的键名;
   * 自定义服务商的描述是用户自己写的,是数据,不走字典。不点模型名 —— 模型名会过时。 */
  'providers.desc.openai': 'OpenAI 官方接口',
  'providers.desc.claude': 'Anthropic 官方接口',
  'providers.desc.claude-code': '用 Claude 订阅',
  'providers.desc.codex': '用 ChatGPT 订阅',
  'providers.desc.kimi-code': '用 Kimi 会员',
  'providers.desc.github-copilot': '用 GitHub Copilot 订阅',
  'providers.desc.deepseek': 'DeepSeek 官方接口',
  'providers.desc.kimi': 'Moonshot 官方接口',
  'providers.desc.zhipu': '智谱官方接口',
  'providers.desc.qwen': '阿里云百炼',
  'providers.desc.gemini': 'Google AI 接口',
  'providers.desc.openrouter': '聚合多家模型',
  'providers.desc.grok': 'xAI 官方接口',
  'providers.desc.grok-oauth': '用 X Premium 订阅',
  'providers.desc.acp': '本机 Agent',

  /* 副行 / 分段器上的事实句。每一句都对应一条真读数,没有一句是凑数的。 */
  'providers.factRaw': '{text}',
  'providers.factConfigured': '已配置',
  'providers.factUnconfigured': '未配置',
  'providers.factSignedIn': '已登录',
  'providers.factSignedOut': '未登录',
  /* 「不知道」与「没有」是两件事:凭证那一口读不到时说这句,不说「未配置」。 */
  'providers.factUnknown': '状态未知',
  'providers.factKeys': '{count} 把',
  'providers.factCooling': '冷却中',
  'providers.factSelected': '已选 {count} 型',
  'providers.factDisabled': '已停用',
  'providers.factLocal': '本地',
  'providers.factCustom': '自定义',

  /* 模式名。同一家的每种模式各带一份凭证与一份模型目录,不混用。 */
  'providers.modeApi': 'API 密钥',
  'providers.modeSub': '订阅',
  'providers.modeAcp': 'ACP',
  'providers.modeCustom': '自定义端点',
  'providers.modeLabel': '接入模式',

  /* 家的头部 */
  'providers.enable': '启用',
  'providers.enableFamily': '启用 {name}',

  /* API 模式 */
  'providers.keySection': 'API 密钥',
  'providers.keyNeverRead': '只显示密钥尾号。',
  'providers.keyStored': '已存 {tail},输入新的可替换',
  'providers.keyEmpty': '粘贴 API 密钥',
  'providers.keyLabel': '{name} 的 API 密钥',
  'providers.keySave': '保存',
  'providers.keySaved': '已保存',
  'providers.keySaveFailed': '密钥没保存上',
  'providers.baseUrl': '高级 · Base URL',
  'providers.baseUrlSave': '保存 Base URL',
  'providers.baseUrlDefaultIs': '留空使用默认地址。',
  'providers.baseUrlDialOwned': '切换计费档位会重置这个地址。',

  /* 凭证池:多把密钥 / 顺序 / 轮换策略 / 冷却
   * 「顺序即优先级」不是一句提示,是这张表的**读法** —— 第 1 条就是最先用的那条。
   * 策略名与语义句逐字照生产(SpaceCredentialPool.vue:367-377):这几个字用户
   * 已经认识了,这块壳没有资格另起一套。 */
  'providers.keyCount': '密钥 · {count} 条',
  'providers.keyNone': '还没有密钥。',
  'providers.keyAdd': '＋ 添加密钥',
  'providers.keyAddNew': '新密钥',
  'providers.keyAddNote': '备注名(可空)',
  'providers.keyAddSubmit': '添加',
  'providers.keyNewEmpty': '粘贴新的密钥',
  'providers.keyReveal': '显示密钥',
  'providers.keyHide': '隐藏密钥',
  'providers.keyMenuFor': '第 {ordinal} 条的更多动作',
  'providers.keyMenuReplace': '换一把密钥…',
  'providers.keyMenuRename': '改备注名…',
  'providers.keyMenuDelete': '删除…',
  'providers.keyReplaceFor': '给第 {ordinal} 条换一把密钥',
  'providers.keyReplacedFrom': '{preview} →',
  'providers.keyLabelFor': '改第 {ordinal} 条的备注名',
  'providers.keyDelete': '删除',
  'providers.keyDeleteAsk': '删除这个密钥?用量记录会保留。',
  'providers.keyDeleteFor': '删除第 {ordinal} 条',
  'providers.keyMoveUp': '上移',
  'providers.keyMoveDown': '下移',
  'providers.keyMoveUpFor': '把第 {ordinal} 条上移',
  'providers.keyMoveDownFor': '把第 {ordinal} 条下移',
  'providers.keyOAuthEntry': '订阅账号',
  'providers.poolFailed': '凭证没写上',
  'providers.rotation': '轮换策略',
  'providers.rotationSingle': '只用第一条',
  'providers.rotationFailover': '按序接力',
  'providers.rotationRoundRobin': '轮流使用',
  'providers.rotationSingleHint': '只用第一个密钥。',
  'providers.subFallbackApi': '订阅额度用完时切到 API 密钥',
  'providers.rotationFailoverHint': '按顺序使用,失效时自动换下一个。',
  'providers.rotationRoundRobinHint': '每次请求轮流使用。',
  'providers.rotationQuotaApi': '余额多的优先',
  'providers.rotationQuotaApiHint': '每次用余额最多的密钥。',
  'providers.rotationSingleSub': '只用第一个',
  'providers.rotationSingleSubHint': '只用第一个账号。',
  'providers.rotationFailoverSub': '用完换下一个',
  'providers.rotationFailoverSubHint': '按顺序使用,额度用完自动换下一个,恢复后换回。',
  'providers.rotationQuota': '余量多的优先',
  'providers.rotationQuotaHint': '每次用剩余额度最多的账号。',
  'providers.rotationUnknown': '{policy}(不可用)',
  'providers.rotationUnavailable': '这个策略暂不可用,先按顺序使用。',
  'providers.coolSoon': '即将恢复',
  'providers.coolMinutes': '剩 {count} 分钟',
  'providers.coolHours': '剩 {count} 小时',
  'providers.coolDays': '剩 {count} 天',
  'providers.cooling': '冷却中',

  /* 订阅模式 */
  'providers.subIntro': '用你的订阅额度跑模型,不另收 API 费。',
  'providers.subAccount': '账号',
  'providers.subSignIn': '登录',
  'providers.subCatalogLocked': '登录后显示模型列表。',
  /* 登录流三形。**画哪一形由后端这一次的答案定**(判据在 auth.ts 文件头)。 */
  'providers.subDeviceCode': '在授权页输入这串码',
  'providers.subDeviceUrl': '授权页',
  'providers.subWaiting': '等你在授权页确认,完成后这里自动更新。',
  'providers.subPasteHint': '授权完成后,把页面给的授权码贴到这里。',
  'providers.subCodeLabel': '授权码',
  'providers.subCodeSubmit': '提交',
  'providers.subBrowserWaiting': '已打开授权页,完成后这里自动更新。',
  'providers.subCancel': '取消登录',
  'providers.subFailed': '登录失败',
  'providers.subTimedOut': '登录已超时,请重新登录。',
  'providers.subOpen': '打开',
  'providers.subCopy': '复制',
  'providers.subCopied': '已复制',
  'providers.subOpenHint': '点「打开」去授权,完成后这里自动更新。',
  'providers.subDenied': '你在授权页拒绝了',
  'providers.subRetry': '重试',
  'providers.subReauth': '重新授权',
  'providers.subSignOut': '退出登录',
  'providers.subSignOutFor': '退出 {account}',
  'providers.signOutFailed': '退不出去',
  'providers.subTokenValid': '令牌有效',
  'providers.subTokenExpired': '登录已过期',
  'providers.subExpires': '有效期至 {time}',
  'providers.subPlan': '套餐 {plan}',
  'providers.subAccounts': '{count} 个账号',
  'providers.subAddAccount': '＋ 添加账号',
  /* 批 8:已登录屏每账号一行(`docs/design/subscription-accounts-2026-09.md` §8.3)。
   * 行名:有邮箱有套餐 =「邮箱 · 套餐」,只有邮箱 = 邮箱原文,没有邮箱 =「账号 N」。 */
  'providers.subAccountRow': '{email} · {plan}',
  'providers.subAccountNumbered': '账号 {n}',
  'providers.subAccountExpired': '登录已过期',
  'providers.subAccountReauth': '重新授权',
  'providers.subAccountSignOut': '退出',
  'providers.subAccountSignOutAsk': '退出这个账号?本空间将不再使用它。',
  'providers.subAccountMoveUp': '上移',
  'providers.subAccountMoveDown': '下移',
  'providers.subAccountMenuFor': '{account} 的更多动作',
  'modelServices.keyInUse': '正在用',
  'modelServices.keyDisabled': '已停用',
  'modelServices.keyDisable': '停用',
  'modelServices.keyEnable': '启用',
  'modelServices.keyCheckBalance': '查余额',
  'modelServices.keyFailInvalid': '钥匙无效',
  'modelServices.keyFailForbidden': '没有权限或已被封',
  'modelServices.keyFailQuota': '额度用完',
  'modelServices.keyFailRateLimited': '被限流',
  'modelServices.accountFailInvalid': '登录失效',
  'modelServices.keyFailedJustNow': '{reason} · 刚刚',
  'modelServices.keyFailedMinutes': '{reason} · {count} 分钟前',
  'modelServices.keyFailedHours': '{reason} · {count} 小时前',
  'modelServices.keyFailedDays': '{reason} · {count} 天前',
  'modelServices.accountRemove': '删除这个账号',
  'modelServices.accountRemoveAsk': '删除这个账号?这个工作区不再用它,要用得重新登录。',
  'modelServices.accountLogout': '退出登录',
  'modelServices.accountNeedsLogin': '要重新登录',
  'modelServices.accountRelogin': '重新登录',
  'modelServices.signInPasteHint': '浏览器没跳回来?把它地址栏里的地址贴到这里。',
  'modelServices.signInPastePlaceholder': '浏览器地址栏里的地址',
  'modelServices.factNeedsLogin': '要重新登录',
  'modelServices.factAllDisabled': '钥匙都停用了',
  'modelServices.balanceChecking': '正在查余额…',
  'modelServices.balanceAmount': '余额 {amount}',
  'modelServices.balanceShort': '{text}(不够用了)',
  'modelServices.balanceUnauthorized': '服务商不认这把钥匙',
  'modelServices.balanceTimeout': '查余额超时了',
  'modelServices.balanceNetwork': '连不上服务商',
  'modelServices.balanceHttp': '没查到余额(HTTP {status})',
  'modelServices.balanceMalformed': '服务商答的不是余额',
  'modelServices.balanceFailed': '没查到余额',
  'modelServices.balanceFailedWith': '没查到余额:{message}',
  'modelServices.colThinking': '思考',
  'modelServices.colNewSession': '新会话',
  'modelServices.thinkingFor': '{model} 的思考档',
  'modelServices.thinkingFallback': '缺省({level})',
  'modelServices.newSessionUses': '新会话默认',
  'modelServices.useForNewSessions': '新会话用它',
  'modelServices.useForNewSessionsFor': '新会话用 {model}',
  'modelServices.enableInSpace': '在这个工作区启用',
  'modelServices.enableInSpaceFor': '在这个工作区启用 {name}',
  'modelServices.baseUrl': '服务地址(选填)',
  'modelServices.baseUrlHint': '留空就用官方地址;用中转站时填它给的地址。',
  'modelServices.baseUrlSave': '保存服务地址',
  'modelServices.baseUrlInvalid': '要填 http:// 或 https:// 开头的网址。',
  'modelServices.baseUrlFailed': '服务地址没存上,再试一次。',
  'modelServices.endpointName': '名字',
  'modelServices.endpointBaseUrl': '地址',
  'modelServices.endpointBaseUrlHint': '填到 /v1 这一级,不带 /chat/completions。',
  'modelServices.endpointKey': '钥匙',
  'modelServices.endpointKeyHint': '型号用这把钥匙从这个地址自己拉回来。本机服务(Ollama 这类)不认钥匙,随便填一个也行。',
  'modelServices.endpointNameRequired': '名字必填',
  'modelServices.endpointBaseUrlRequired': '地址必填',
  'modelServices.endpointKeyRequired': '钥匙必填',
  'modelServices.endpointThinkingLabel': '思考怎么开',
  'modelServices.endpointThinkingHint': '选这个端点认的那一种写法,它的模型就能选思考档;不清楚就选「不用思考档」。',
  'modelServices.endpointThinking.none': '不用思考档',
  'modelServices.endpointThinking.reasoning_effort': 'OpenAI 式(reasoning_effort,分关、低、中、高)',
  'modelServices.endpointThinking.enable_thinking': '千问式(enable_thinking,只有开关)',
  'modelServices.endpointThinking.thinking_type': '智谱、Kimi、DeepSeek、豆包式(thinking.type,只有开关)',
  'modelServices.endpointThinking.chat_template_kwargs': '自己部署的 vLLM、SGLang(chat_template_kwargs,只有开关)',
  'modelServices.endpointAdd': '添加自定义端点',
  'modelServices.endpointAddRail': '＋ 自定义端点',
  'modelServices.endpointEdit': '编辑这个端点',
  'modelServices.endpointDeleteConfirm': '删除后,它的钥匙一起删掉。',
  'modelServices.listFromVendor': '型号是从 {name} 拉的,{time} 更新。',
  'modelServices.listRefreshing': '正在从 {name} 拉型号…',
  'modelServices.listNeedsKey': '加上钥匙后,型号会从 {name} 拉最新的。',
  'modelServices.listNeedsLogin': '登录后,型号会从 {name} 拉最新的。',
  'modelServices.listRejected': '{name} 没接受这把钥匙,型号没拉到。',
  'modelServices.listUnreachable': '连不上 {name},型号没拉到。',
  'modelServices.listFailed': '{name} 没给型号列表(HTTP {status})。',
  'modelServices.listEmpty': '{name} 给的型号里没有能对话的。',
  'modelServices.listUnsupported': '{name} 不提供型号列表,这里是内置的型号表。',
  'modelServices.listKeepLast': '先用上次拉到的。',
  'modelServices.listKeepBuiltin': '先用内置的型号表。',
  'modelServices.listWithFallback': '{reason}{fallback}',
  'modelServices.listRefresh': '刷新',
  'modelServices.listRefreshFor': '刷新 {name} 的型号',
  'modelServices.listRefreshPending': '正在刷新…',

  /* 订阅用量。**拿不到的读数如实缺席,不显示 0%** —— 0% 是「一点没用」,
   * 而缺席是「不知道」,这两件事在屏幕上长得像、在事实上差得远。 */
  'providers.usage': '订阅用量',
  'providers.usageRefresh': '刷新',
  'providers.usageLoading': '正在获取…',
  'providers.usageFailed': '获取失败',
  'providers.usagePlan': '套餐',
  'providers.usageCredits': 'Credits',
  'providers.usageUnlimited': 'Unlimited',
  'providers.usageNoCredits': '无额度',
  'providers.usageHasCredits': '可用',
  'providers.usageUnavailable': '服务商未提供',
  'providers.usageReset': '{time} 重置',
  'providers.usageFor': '订阅用量 · {account}',
  'providers.usageBalance': '余额',

  /* 本地模式 */
  'providers.localIntro': '使用本机安装的命令行工具,不需要密钥。',

  /* 自定义家 */
  'providers.customEdit': '编辑这一家',
  'providers.customAdd': '添加自定义服务商',
  'providers.customName': '名称 · 必填',
  'providers.customBaseUrl': 'Base URL · 必填',
  'providers.customBaseUrlHint': '端点地址,不带 /chat/completions',
  'providers.customKey': 'API 密钥 · 可空',
  'providers.customModel': '默认模型',
  'providers.customModelHint': '拉不到模型列表时可以手动添加。',
  'providers.customDialect': '接口类型',
  'providers.customAdvanced': '高级',
  'providers.customModelsUrl': '模型列表地址',
  'providers.customModelsUrlHint': '留空按接口地址 + /models',
  'providers.customHeaders': '自定义请求头',
  'providers.customHeaderName': '名称',
  'providers.customHeaderValue': '值',
  'providers.customHeaderInsertKey': '插入密钥',
  'providers.customHeaderHint': '值里的 {{apiKey}} 发送时替换成密钥',
  'providers.probeRun': '自动识别',
  'providers.probeHint': '会向这个地址发一条测试请求,并用已配置的模型分析响应。',
  'providers.probeResult': '识别为 {wire};{detail}模型列表 {count} 个。',
  'providers.probeReasoningAt': '思考内容在 {path};',
  'providers.probeApply': '应用',
  'providers.probeApplied': '已应用',
  'providers.probeFailed': '识别失败',
  'providers.customHeaderRemove': '删掉这一条请求头',
  'providers.dialect.custom-openai': 'OpenAI 兼容',
  'providers.dialect.custom-anthropic': 'Anthropic 兼容',
  'providers.dialect.openai': 'OpenAI Responses',
  'providers.dialect.claude': 'Anthropic',
  'providers.dialect.gemini': 'Gemini',
  'providers.dialect.openrouter': 'OpenRouter',
  'providers.dialect.zhipu': '智谱',
  'providers.dialect.qwen': '通义',
  'providers.dialect.deepseek': 'DeepSeek',
  'providers.dialect.kimi': 'Moonshot',
  'providers.dialect.grok': 'xAI',
  'providers.suggestFrom': '按 {provider} {model} 填',
  'providers.suggestApply': '应用',
  'providers.suggestAll': '{count} 个模型可按目录填参数',
  'providers.suggestApplyAll': '全部应用',
  'providers.suggestOutput': '输出 {n}',
  'providers.customSubmit': '添加',
  'providers.customSave': '保存',
  'providers.customDelete': '删除这一家…',
  /* 后果说全:模型勾选 + 这个空间里它那把钥匙。会话不动 —— 老会话还绑着它的话,
     发消息时会诚实地失败(与「配错家的模型选得中、发消息才失败」同一条口径)。 */
  'providers.customDeleteConfirm': '删除后,它的模型选择和密钥一起清除。',
  'providers.customDeleteMenu': '删除这一家…',
  'providers.rowMenu': '{name} 的动作',
  'providers.rowEnable': '启用这一家',
  'providers.rowDisable': '停用这一家',
  'providers.customDeleteKeyLeft': '这一家删掉了,但它的密钥没清干净',
  'providers.builtinNoDelete': '内置服务商不能删除,可以停用。',
  'providers.customNameRequired': '名称必填',
  'providers.customBaseUrlRequired': 'Base URL 必填',

  /* 模型目录 */
  'providers.catalog': '模型目录',
  'providers.catalogHint': '勾选的模型会出现在聊天里。',
  'providers.catalogFetched': '上次拉取 {time}',
  'providers.catalogNeverFetched': '还没拉过',
  'providers.catalogRefresh': '刷新目录',
  'providers.catalogSearch': '检索模型',
  'providers.catalogLoading': '正在拉目录…',
  'providers.catalogFailed': '目录拉不到',
  'providers.catalogEmpty': '还没有模型',
  'providers.catalogNoHit': '没有匹配的模型',
  /* 长目录滚过一屏之后出现的回顶钮(08-31:1000 型的后果)。 */
  'providers.catalogToTop': '回到顶部',
  /* 手填模型 ID:目录没有的型也能用。「手填」= 在 selectedModels 里、目录里没有,
   * 与 Vue 壳 model-list-entry.ts:18 的 isCustom 同一个判据。 */
  'providers.addModel': '＋ 添加模型',
  'providers.addModelPlaceholder': '模型 ID,例如 qwen3-max',
  'providers.addModelLabel': '手填模型 ID',
  'providers.addModelSubmit': '添加',
  'providers.addModelDuplicate': '{model} 已在列表里',
  'providers.manualModel': '手动添加',
  'providers.removeModel': '删除 {model}',
  /* 手填模型改 id(09-11 报障「手写的不能改模型 id」)。入口在覆盖浮层的头部:
   * 手填行的 id 那一行旁一颗笔,点下去换成一条行内输入条。目录里有的行不给改
   * —— 它的 id 是目录说的。重复那一句复用上面的 addModelDuplicate(同一件事)。 */
  'providers.renameModel': '改模型 ID',
  'providers.renameModelSave': '保存',
  'providers.renameModelEmpty': '模型 ID 不能为空',
  /* 厂牌折叠(OpenRouter 300+ 型):已选置顶 + 按 id 前缀分组 + 检索截断。 */
  'providers.groupPicked': '已选 · {count}',
  'providers.groupOther': '其他',
  'providers.groupCount': '{count} 型',
  'providers.groupVendors': '{count} 个厂牌',
  'providers.catalogTruncated': '还有 {count} 个,输入关键词筛选。',
  'providers.colModel': '模型',
  'providers.colCaps': '能力',
  'providers.colCtx': '上下文',
  'providers.colOut': '最大输出',
  'providers.colPrice': '单价 入/出',
  'providers.priceIncluded': '订阅内',
  /* 「不知道」的那一格画这个,不画 0、不画「免费」。 */
  'providers.unknownValue': '—',
  'providers.current': '当前模型',
  'providers.setCurrent': '设为当前',
  'providers.pickModel': '勾选 {model}',
  /* 能力:**全名**。从前这几格是「视 工 推 出 音」几个单字缩写,08-31 报障
   * 「谁都读不懂」—— 屏幕上改画图标,这几句成了图标的名字(悬停提示 +
   * aria-label 同一句,两路同源)。缩写连同它的图例句一起退役。
   * 09-10 加了第六格「文件输入」:它在引擎那侧是独立一格(收不收得下 PDF /
   * 附件),不是「图像输入」的搭头,所以名字也各说各的。
   * 这几句 09-10 起还有第二个读者 —— 覆盖浮层「能力」那五行的行名与
   * 那六句 Tooltip 里的 `{cap}`,所以它们必须能**当句子里的一个名词短语用**。 */
  'providers.capVision': '图像输入',
  'providers.capTools': '工具调用',
  'providers.capReasoning': '推理',
  'providers.capImageOut': '图像输出',
  'providers.capFileIn': '文件输入',
  'providers.capAudioIn': '音频输入',

  /* ── 逐型覆盖(09-09,设计正本 docs/model-override-proposal-2026-09-09.html)──
   * 后端早有这两格(contextLengthByModel / modelCapabilitiesByModel[m].tools),
   * 这一族是壳上那张嘴。**提示行与悬停一律整句成键,不拿翻译过的词去拼**:
   * 「目录:支持」在英文里是另一套语序与括号,拼装等于换一门语言就赌一次。 */
  'providers.configureModel': '配置 {model}',
  'providers.overrideContextLabel': '上下文窗口',
  'providers.reasoningConfigure': '自定义思考配置',
  'providers.reasoningHint': '设置这个模型的思考档位。',
  'providers.reasoningLevels': '可选等级与名称',
  'providers.reasoningLevelName': '{level}档的显示名称',
  'providers.reasoningDefault': '默认思考等级',
  'providers.reasoningToggleable': '此模型支持关闭思考',
  'providers.reasoningDefaultOn': '默认开启思考',
  'providers.reasoningMapping': '高级：请求参数映射',
  'providers.reasoningMappingHint': '按服务商默认,或自定义请求参数。',
  'providers.reasoningMappingMode': '参数映射方式',
  'providers.reasoningMappingInherit': '继承服务商配置',
  'providers.reasoningMappingNative': '使用内置适配',
  'providers.reasoningMappingCustom': '自定义映射',
  'providers.reasoningInvalid': '请填写有效的映射 JSON：effortPath 为字段路径，effortValues 的值为文字或数字。',
  'providers.reasoningSave': '保存思考配置',
  'providers.reasoningReset': '恢复默认思考配置',
  'composer.thinkAlwaysOn': '此模型始终开启思考',
  'providers.overrideContextUnit': 'token',
  'providers.overrideContextPlaceholderCatalog': '{n}(目录)',
  'providers.overrideContextPlaceholderDefault': '{n}(默认)',
  'providers.overrideContextHintCatalog': '目录给的是 {n}。',
  'providers.overrideContextHintDefault': '留空按 {n} 计算。',
  'providers.overrideContextHintCustom': '自定 {value}。清空回到目录 {fallback}。',
  'providers.overrideContextHintCustomDefault': '自定 {value}。清空回到默认 {fallback}。',
  /* 例子就写在句子里 —— 「格式不对」这种话谁都改不对自己那一行。 */
  'providers.overrideContextInvalid': '填正数,可带 K / M:200000、200K、1M',
  /* 最大输出。这一格的话与上一格不同,因为引擎的读法不同:目录有上限时它发的是
   * **那个上限的一半**(`resolveAgentLoopContextBudgetValues` 的 halfDefault),
   * 填了覆盖就直接当 max_tokens。那个「一半」必须说出来 —— 不说,「目录 16,384」
   * 会被读成「一次能吐 16,384」。
   * **目录没填这一型时只有一句**(09-09 裁定):**不带上限**,由服务商用它自己的
   * 默认值。从前这里说「兜底 4,096 的一半」,而那个 4096 是引擎编的:它同日连同
   * 产地一起删了;同日全局 `chat.maxTokens` 也整格退役(两个设置管一个值,只留
   * 按模型这一格),所以这一档从两句收回一句 —— 壳上再没有第二个数可说。
   * 这一族的数一律写全位不进位:四五位的数,8,192 与 8.2k 差的是真 token。 */
  'providers.overrideOutputLabel': '最大输出',
  'providers.overrideOutputPlaceholderCatalog': '{n}(目录 {catalog} 的一半)',
  'providers.overrideOutputPlaceholderNoCatalog': '由服务商决定',
  'providers.overrideOutputHintCatalog': '目录上限 {n};不填按它的一半发。',
  'providers.overrideOutputHintNoCatalog': '留空则不限制。',
  'providers.overrideOutputHintCustom': '自定 {value};不再对半砍,只受模型上限夹。',
  /* 能力五行(09-10。从前这里只有「工具调用」一格,连同它那五句随状态换的
   * 提示语一起退役:五格照抄就是二十五句,而那五句真正在说的「目录说了什么」
   * 现在由每一行右边的三态小字说,「关了会怎样」对五项是同一句 → 归组上的 hint)。
   * 第一格叫「跟目录」而不是「默认」:目录没填时它跟的是引擎按名字猜的那张
   * 规则表(`provider/provider-model-capability.ts`),而「跟目录」这三个字
   * 至少没有把「有个数在」这件事说死。 */
  'providers.overrideCapsLabel': '能力',
  'providers.overrideCapsHint': '覆盖模型列表里的能力标记。',
  'providers.overrideCapInherit': '跟目录',
  'providers.overrideCapOn': '开',
  'providers.overrideCapOff': '关',
  /* 目录事实三态。**整句成键**:它是行尾那一小格的全部文字,不是「目录:」加一个词。 */
  'providers.overrideCatalogYes': '目录:支持',
  'providers.overrideCatalogNo': '目录:不支持',
  'providers.overrideCatalogUnset': '目录:没填',
  'providers.overrideFoot': '窗口与能力即改即存',
  'providers.overrideReset': '恢复目录值',
  'providers.overrideContext': '自定 {value}(目录 {catalog})',
  'providers.overrideContextNoCatalog': '自定 {value}(目录没填,默认 {fallback})',
  'providers.overrideOutput': '自定 {value}(目录 {catalog})',
  'providers.overrideOutputNoCatalog': '自定 {value}(目录没填,不填则由服务商决定)',
  /* 行上那一枚被人说过话的能力图标,它的名字(= aria-label = Tooltip)。
   * 六句整话,只有能力名走 `{cap}` —— 括号里那半句在英文里是另一套语序,
   * 拿翻译过的词去拼等于换一门语言就赌一次;而能力名在两门语言里都只是
   * 句中的一个名词短语,它是这六句里唯一能安全变的那一格。 */
  'providers.overrideCapOnTipCatalogOn': '自定:支持{cap}(目录:支持)',
  'providers.overrideCapOnTipCatalogOff': '自定:支持{cap}(目录:不支持)',
  'providers.overrideCapOnTipUnknown': '自定:支持{cap}(目录没填)',
  'providers.overrideCapOffTipCatalogOn': '自定:关闭{cap}(目录:支持)',
  'providers.overrideCapOffTipCatalogOff': '自定:关闭{cap}(目录:不支持)',
  'providers.overrideCapOffTipUnknown': '自定:关闭{cap}(目录没填)',
  'providers.saveFailed': '设置没保存上',
  /** 批 6 提示行:切了家的那一轮,回答顶上那道折痕说的一句(§10 拍点 7)。 */
  'providers.routeFallbackApi': '订阅额度已用完,这一轮按 API 计费',

  /* ── 工作区切换器(08-31 v1) ─────────────────────────────────────────────
   * 面板标题不另起一个键:它就是 'item.workspace' 那三个字(与文件面复用
   * 'item.files' 同一条判例)。
   *
   * **工作区的名字不在这里** —— 那是用户自己起的名,是数据不是文案
   * (判据见本文件顶部:换一门语言它该不该跟着变?)。唯一的例外是
   * 'workspace.defaultName':它只在**读不到列表**时顶一下那条兜底记录,
   * 连得上的时候名字是后端给的真数据,根本不经过这一句。
   * ────────────────────────────────────────────────────────────────────── */
  'workspace.defaultName': '默认',
  'workspace.current': '当前',
  'workspace.overviewEntry': '工作区总览…',
  'workspace.create': '新建工作区',
  'workspace.createNamed': '新建「{name}」工作区…',
  'workspace.createLabel': '新工作区的名字',
  'workspace.createFailed': '工作区没建成',
  /* 建完播报一句:总览留在原地、新卡就位,读屏用户也该知道发生了什么(09-01 报障 ②)。 */
  'workspace.createdAnnounce': '已建好「{name}」并切了过去',
  'workspace.rename': '改名',
  'workspace.renameLabel': '工作区名字',
  'workspace.renameFailed': '名字没改上',
  'workspace.recolor': '换色',
  'workspace.recolorLabel': '挑一个色',
  'workspace.recolorFailed': '颜色没换上',
  'workspace.remove': '删除…',
  'workspace.removeTitle': '删除「{name}」?',
  'workspace.removeConsequence': '这个工作区自己那份设置与凭证会一起删掉。里面还有会话的话删不掉 —— 先把会话清空。',
  'workspace.removeNext': '继续',
  'workspace.removeConfirmTitle': '真的删掉「{name}」?',
  'workspace.removeFinal': '删除',
  'workspace.removeDefault': '默认工作区删不掉',
  'workspace.removeNotEmpty': '这个工作区里还有会话',
  'workspace.removeMissing': '这个工作区已经不在了',
  'workspace.removeFailed': '没删掉',
  'workspace.loadFailed': '工作区列表读不到',
  'workspace.factDefault': '默认工作区',
  'workspace.factCreated': '自建工作区',
  /* 切换换的是什么。09-01「真切换」批之后这句话从留账变成了说明,机制见
     workspace/store.ts 文件头(A 屏幕、B 引擎,接缝是建会话时写下的归属)。 */
  'workspace.scopeNote': '每个工作区各有一套会话、模型服务与凭证。切换只影响这台窗口,别的窗口照旧停在它自己那个。',
  /* 凭证的钥匙与锁定(第④步批 0,`docs/design/two-process-2026-10.md` §2.1)。文案逐字照派工单,不许改写。
   * 横幅 = 顶部那一排通知里一条不自动消失的;第二行按原因码选一句(`data/credentials-lock-source.ts`)。 */
  'credentials.lockedBanner': '凭证已锁定,需要登录的服务商暂时不能用。',
  'credentials.retry': '重试',
  'credentials.reasonTimeout': '钥匙串没有回应。',
  'credentials.reasonDenied': '钥匙串拒绝了访问。',
  'credentials.reasonKeyMissing': '找不到加密凭证用的密钥,可以导入之前导出的凭证,或重新登录。',
  'credentials.export': '导出凭证',
  'credentials.import': '导入凭证',
  'credentials.passphraseNote': '导出文件用这个口令加密,导入时要输入同一个口令。',
  'credentials.exportOmitsLogins': '订阅登录不在导出的文件里,换电脑后要重新登录。',
  'credentials.tierFile': '这台电脑上凭证密钥存在本地文件里。',
  'credentials.tierNone': '凭证没有加密。',
  'credentials.lockedTooltip': '凭证已锁定',
  /* 后端进程(第④步批 2b,`docs/design/two-process-2026-10.md` §2.3)。前八句逐字照派工单,不许改写;
   * `statusStarting` / `statusRunningNoUptime` / `restarting` / `restartFailed` / `notOwnedHint` / 两句读写失败是施工补的。 */
  'backend.keepRunning': '退出 onething 后让后端继续运行',
  'backend.keepRunningHint': '开着时,退出桌面后命令行和浏览器仍能连上。',
  'backend.statusRunning': '后端:运行中 · 端口 {port} · 已运行 {duration}',
  'backend.restart': '重启后端',
  'backend.reconnecting': '正在重新连接后端。',
  'backend.stoppedBanner': '后端已停止。',
  /* 没借那一台(10-24,活着服务这个数据目录的后端与桌面的版本对不上):说清哪一边旧、那台的进程号、先停掉它。 */
  'backend.incompatibleTitle': '后端版本对不上',
  'backend.incompatibleOlder': '一台旧版本的后端正占着这个数据目录(进程 {pid})。先停掉它,再点「重启」。',
  'backend.incompatibleNewer': '一台比桌面新的后端正占着这个数据目录(进程 {pid})。先停掉它或更新桌面,再点「重启」。',
  'backend.restartShort': '重启',
  'backend.viewLog': '查看日志',
  'backend.statusRunningNoUptime': '后端:运行中 · 端口 {port}',
  'backend.statusStarting': '后端:正在启动',
  'backend.restarting': '正在重启…',
  'backend.restartFailed': '后端没有重启成功。',
  'backend.notOwnedHint': '这台后端不是这个桌面启动的,要在启动它的地方重启。',
  'backend.keepRunningLoadFailed': '读不到这项设置。',
  'backend.keepRunningSaveFailed': '这项设置没存上。',
  /* 网关跟着后端运行(第④步批 4)。说明那一句逐字照派工单,不许改写。 */
  'gateway.title': '网关',
  'gateway.runsInBackend': '网关跟着后端运行:退出 onething 时如果没开「退出后让后端继续运行」,网关会一起断开。',
  'credentials.reasonKeychainFailed': '读取钥匙串时出错。',
  'credentials.reasonLegacySafeStorage': '原来的凭证还没迁移完,点「重试」再试一次。',
  'credentials.loading': '正在读取钥匙串。',
  'credentials.wrongPassphrase': '口令不对。',
  'credentials.exported': '凭证已导出。',
  'credentials.importedOne': '已导入 {n} 个凭证。',
  'credentials.importedMany': '已导入 {n} 个凭证。',
  'workspace.paletteLabel': '切换工作区',
  'workspace.paletteSearch': '找一个工作区…',
  'workspace.paletteHint': '切换工作区',
  'workspace.paletteNoHit': '没有匹配的工作区',
  'workspace.footMove': '↑↓ 选择',
  'workspace.footSwitch': '↵ 切换',
  'workspace.footClose': 'esc 关闭',
  /* 序号直达三条在设置页里的名字。KeymapCommand.labelKey 不带插值,所以三条各一句。 */
  'workspace.slot1': '切到第 1 个工作区',
  'workspace.slot2': '切到第 2 个工作区',
  'workspace.slot3': '切到第 3 个工作区',
  /* 六格色的名字。它们是**控件的无障碍名**(读屏软件念的那句),所以进字典;
   * 色值本身在 styles/palette.css,这里一个 # 都没有。 */
  'workspace.color.violet': '紫',
  'workspace.color.blue': '蓝',
  'workspace.color.green': '绿',
  'workspace.color.amber': '琥珀',
  'workspace.color.rose': '玫瑰',
  'workspace.color.teal': '青',

  /* ── 待办(todo-2026-09 / todo-editor-2026-09)──────────────────────── */
  'todo.docLabel': '待办文档',
  'todo.add': '添加一项',
  'todo.check': '标为完成',
  'todo.uncheck': '标为未完成',
  'todo.checked': '已完成',
  'todo.unchecked': '未完成',
  'todo.plan.drawerLabel': '这个会话的计划',
  'todo.plan.toggle': '展开计划',
  'todo.plan.progress': '计划 {done}/{total}',
  'todo.plan.allDone': '计划完成 {done}/{total}',
  'todo.plan.next': '下一步 {text}',
  'todo.plan.justDone': '刚完成 {text}',
  'todo.openSource': '打开源文件',
  'todo.lists': '我的清单',
  'todo.newList': '新建清单',
  'todo.newListTitle': '新清单',
  'todo.rename': '重命名',
  'todo.delete': '删除',
  'todo.deleteTitle': '删除清单',
  'todo.deleteConfirm': '删除「{title}」?它的文件会被删掉。',
  'todo.reveal': '在访达中显示',
  'todo.more': '更多',
  'todo.empty': '还没有清单',
  'todo.readFailed': '读不到这份清单',
  'todo.retry': '重试',
  'todo.revealMode': '编辑时显示记号',
  'todo.revealMode.element': '光标所在的元素',
  'todo.revealMode.block': '整项',
  'todo.revealMode.none': '不显示',
  'todo.search': '搜索清单和项',
  'todo.switchList': '切换清单(当前:{title})',
  'todo.recent': '最近',
  'todo.allLists': '全部清单',
  'todo.searchLists': '清单',
  'todo.searchItems': '项',
  'todo.noHit': '没有找到「{query}」',
  'todo.createNamed': '新建清单「{title}」',
  'todo.moreHits': '还有 {count} 条没列出,换个更具体的词',
  'todo.openCount': '{count} 项未完成',
  'todo.current': '当前',
  'todo.searchFailed': '搜不到项',
  'todo.doneCount': '已完成 {count} 项',
  'todo.remainingCount': '{count} 项未完成',
  'todo.foldSection': '折叠「{title}」',
  'todo.unfoldSection': '展开「{title}」',
  'todo.showDone': '显示已完成',

  /* ── 音乐面(音乐收尾 · 壳半边,2026-09-10)─────────────────────────────
   * 面里每一颗按钮走的都是 `resources.do`(与模型调的同一条),所以这里的话
   * 说的都是**做法自己的名字**,与自述 `music/music-resource-spec.ts` 上
   * 那十三条一一对得上。歌名 / 简报正文 / 后端原话是**事实**不是界面文案,
   * 不进字典 —— 它们由数据带过来,插在 {title} / {message} 那一格上。 */
  'music.player': '正在播放',
  'music.radio': '电台',
  'music.lyrics': '歌词',
  /* 音乐面 v7:歌条上那两颗「打开一块东西」的钮,以及歌词页页头那颗小碟。 */
  'music.playlist': '播放列表',
  'music.backToTurntable': '回到唱机',
  'music.prev': '上一首',
  'music.replay': '重新播放',
  'music.pause': '暂停',
  'music.resume': '播放',
  'music.next': '下一首',
  'music.skip': '跳过',
  'music.like': '收藏',
  'music.liked': '已收藏',
  'music.seekLabel': '播放进度',
  'music.volumeLabel': '音量',
  'music.untitled': '未知曲目',
  'music.playerIdle': '播放器未运行。',
  'music.intentPlaceholder': '想听什么？例如：下雨天，安静的中文民谣',
  'music.intentNow': '「{intent}」',
  'music.open': '开启电台',
  'music.retune': '切换',
  'music.retuneOpen': '切换…',
  'music.retuneHint': '切换后将重新生成播放列表，当前歌曲不受影响。',
  'music.preset.rain': '下雨天,安静点的',
  'music.preset.focus': '写代码,少点人声',
  'music.preset.friday': '周五晚上,放松一下',
  'music.preset.drive': '深夜开车回家',
  'music.radioResume': '继续播放',
  'music.radioLeft': '剩余 {count} 首',
  'music.radioStop': '关闭电台',
  'music.requestPlaceholder': '歌名 歌手',
  'music.request': '点歌',
  'music.programme': '即将播放',
  'music.programmeCount': '即将播放 · {count} 首',
  'music.programmeEmpty': '播放列表为空。',
  'music.upNext': '下一首：{title}',
  'music.starting': '正在切换：{title}',
  'music.programmeMore': '还有 {count} 首未显示',
  'music.armLabel': '唱臂',
  'music.rowMore': '更多操作',
  'music.rowPromote': '下一首播放',
  /* 09-18 列表换序:把手的名字 + 落定播报(`ui/list-reorder` 的两句话由消费方给)。
   * 位次对人说的是「第几首」,所以是 1 起,不是下标。 */
  'music.rowDrag': '拖动排序：第 {position} 首',
  'music.rowMoved': '已移至第 {position} 首，共 {total} 首',
  'music.rowUp': '上移',
  'music.rowDown': '下移',
  'music.rowRemove': '移除',
  'music.rowCopy': '复制歌名',
  /* ── 样例剩下的六条(2026-09-18,正本 §8)────────────────────────────────
   * 「正在播放」是播放列表里的**段头**,与歌条上那句「正在放」不是一句话:
   * 一个说的是列表里这一段是什么,一个说的是播放器此刻在干什么。 */
  'music.nowSection': '正在播放',
  'music.rowPlayNow': '立即播放{name}',
  /* 小话筒的名字:它不是钮,是一句「他会先说话」的记号,所以说得出口的是那件事本身。 */
  'music.rowSayMark': '主持人播报：{say}',
  'music.lyricSeek': '从此句播放：{line}',
  'music.lyricsEmpty': '暂无歌词',
  /* 音乐面 v8 · 唱针读歌词(RecordDeck / DeckRow,2026-09-18) */
  'music.deckStation': '黑豆电台',
  'music.deckOff': '未开启',
  'music.deckSide': '{side} 面 · {n} / {total}',
  'music.deckArmTip': '{side}{n} {name} · {time}',
  'music.deckIntro': '♪ 前奏',
  'music.deckInterlude': '♪ 间奏',
  'music.deckOutro': '♪ 尾奏',
  'music.deckOpen': '开启电台',
  'music.deckContinue': '继续播放',
  'music.petSend': '发送',
  'music.deckClose': '关闭电台',
  'music.deckTalk': '和黑豆聊天',
  'music.deckTalkOn': '和黑豆说点什么',
  'music.deckTalkOff': '想听什么？',
  /* 主持人抽屉(HostDrawer / host-status,2026-09-27;正本 docs/music-panel-2026-09.md §16) */
  'music.host.asleep': '睡着',
  'music.host.picking': '在挑歌',
  'music.host.playing': '在放',
  'music.host.error': '出错了',
  'music.host.awake': '醒着',
  'music.host.label': '主持人{name}',
  'music.host.log': '{name}的记录',
  'music.host.truncated': '更早的没有摆出来',
  'music.host.empty': '还没聊过。说一句，或者开台让他挑歌。',
  'music.host.setup': '先在「账号」里接入网易云。',
  'music.host.goAccount': '去账号',
  'music.host.failed': '没办成',
  'music.deckFlipAfter': '下一面',
  'music.deckHistory': '播放历史',
  'music.deckLoved': '♥ 已收藏',
  'music.deckSkipped': '已跳过',
  'music.lyricsLoading': '正在加载歌词',
  'music.lyricsFailed': '歌词加载失败',
  'music.deckInvite': '想听什么？',
  'music.deckStarting': '即将播放：{name}',
  /* 四枚心情色块。块上印的是那两个字,按下去发出去的是整句意图(`music.preset.*`)。 */
  'music.mood.rain': '下雨',
  'music.mood.focus': '专注',
  'music.mood.friday': '周五',
  'music.mood.drive': '开车',
  'music.backendNotReady': '音乐服务未就绪，请完成安装并登录。',

  /* ── 跟主持人说话(2026-09-18,正本 §7.2)。说给人听的话:屏上不出现「会话」
   * 「资源」这类实现的名字。{name} 是当前那只宠物的名字 —— 主持人就是它。 */
  'music.talk.placeholder': '和{name}说点什么',
  'music.talk.send': '发送给{name}',
  'music.talk.host': '主持人',
  'music.talk.mood': '换个心情',
  'music.talk.request': '点一首歌',
  'music.talk.what': '现在播放的是什么',
  'music.backendError': '音乐服务出错：{message}',
  'music.playerDisagrees': '操作未生效，已恢复为当前播放状态。',

  /* ── 接入向导(2026-09-18,正本 §6)───────────────────────────────────────
   * 这几句是**说给人听的**,不是实现的名字:屏上不出现「provider」「setupStage」
   * 「资源」这类词。工具的名字(ncm-cli / mpv)是事实不是文案,由后端自述带过来,
   * 不进字典;安装输出、后端的错话同理。 */
  'music.setup.title': '登录网易云音乐',
  'music.setup.envHint': '需要安装以下组件。',
  'music.setup.recheck': '重新检查',
  'music.setup.probing': '检查中…',
  'music.setup.install': '安装',
  'music.setup.installing': '安装中…',
  'music.setup.retry': '重试',
  'music.setup.installed': '已安装 {version}',
  'music.setup.installedPlain': '已安装',
  'music.setup.output': '{tool} 安装日志',
  'music.setup.credentialsHint': '请在网易云音乐开放平台获取 App ID 和私钥。',
  'music.setup.appId': 'App ID',
  'music.setup.privateKey': '私钥',
  'music.setup.revealKey': '显示私钥',
  'music.setup.hideKey': '隐藏私钥',
  'music.setup.save': '保存',
  'music.setup.loginHint': '使用网易云音乐账号登录。',
  'music.setup.loginStart': '开始登录',
  'music.setup.loginStarting': '正在获取二维码…',
  'music.setup.loginRetry': '重试',
  'music.setup.loginFailed': '登录失败，请重试。',
  'music.setup.qrLabel': '登录二维码',
  'music.setup.scanHint': '请使用网易云音乐 App 扫码登录，或在浏览器中打开链接。',
  'music.setup.openInBrowser': '在浏览器中打开',
  'music.setup.copyLink': '复制链接',

  /* 账号菜单(§6.4)。「出声方式」那两句照样例的原话。 */
  'music.account.menu': '账号',
  'music.account.playHere': '本机播放',
  'music.account.playInApp': '网易云音乐 App',
  'music.account.logout': '退出登录',
  'music.account.logoutConfirmTitle': '退出登录？',
  'music.account.logoutConfirmBody': '退出后电台将停止播放，再次使用需要重新扫码登录。',

  /* 音乐面 v9「成熟的音乐 App」(2026-09-25;正本 apps/desktop-react/docs/music-panel-2026-09.md §10)。 */
  'music.navLabel': '音乐导航',
  'music.section.now': '正在播放',
  'music.section.radio': '电台',
  'music.section.search': '搜索',
  'music.section.account': '账号',
  'music.login': '登录',
  'music.nowIdle': '未在播放',
  'music.status.connecting': '正在连接',
  'music.status.unreachable': '无法连接音乐服务',
  'music.status.unreachableHint': '请确认 onething 正在运行，然后重试。',
  'music.status.retry': '重试',
  'music.status.setupEnv': '未完成安装',
  'music.status.setupEnvHint': '需要先安装 ncm-cli 和 mpv。',
  'music.status.setupCredentials': '未配置凭据',
  'music.status.setupCredentialsHint': '请填写网易云开放平台的 App ID 和私钥。',
  'music.status.setupLogin': '未登录',
  'music.status.setupLoginHint': '登录网易云音乐后即可播放。',
  'music.status.goSetup': '去设置',
  'music.status.goLogin': '去登录',
  'music.status.loginWaiting': '等待扫码',
  'music.status.loginWaitingHint': '请使用网易云音乐 App 扫描二维码。',
  'music.status.error': '出错了',
  'music.status.errorHint': '请重试。如果问题仍然存在，请检查登录状态。',
  'music.status.opening': '正在开启电台',
  'music.status.openingHint': '第一首歌大约 1 分钟后开始播放。',
  'music.status.starting': '正在切歌',
  'music.status.playing': '正在播放',
  'music.status.refilling': '正在准备歌曲',
  'music.status.refillingHint': '准备好后将自动继续播放。',
  'music.status.paused': '已暂停',
  'music.status.resumable': '已暂停',
  'music.status.resumableHint': '点击播放，从上次的位置继续。',
  'music.status.stationIdle': '已停止',
  'music.status.stationIdleHint': '点击播放继续收听。',
  'music.status.stationEmpty': '没有可放的歌',
  'music.status.stationEmptyHint': '主持人现在没在编排。到「电台」换个方向，他会重新选歌。',
  'music.status.off': '电台未开启',
  'music.status.offHint': '在「电台」中选择一种心情即可开始。',
  'music.status.goRadio': '开启电台',
  'music.gate.title': '登录后即可使用',
  'music.gate.body': '使用「{section}」需要先登录网易云音乐。',
  'music.gate.step': '当前进度：第 {n}/{total} 步，{title}',
  'music.onboard.title': '登录网易云音乐',
  'music.onboard.lead': '完成以下 3 步即可开始收听。',
  'music.onboard.envTitle': '安装组件',
  'music.onboard.envBody': '安装 ncm-cli 和 mpv。',
  'music.onboard.credentialsTitle': '填写凭据',
  'music.onboard.credentialsBody': '填写网易云开放平台的 App ID 和私钥，仅保存在本机。',
  'music.onboard.loginTitle': '扫码登录',
  'music.onboard.loginBody': '使用网易云音乐 App 扫码登录。',
  'music.onboard.stepDone': '已完成',
  'music.onboard.stepCurrent': '进行中',
  'music.onboard.stepTodo': '未开始',
  'music.station.on': '已开启 · 剩余 {count} 首',
  'music.station.moodsTitle': '选择心情',
  'music.station.moodsHintOff': '点击即可开启电台。',
  'music.station.moodsHintOn': '点击即可切换，当前歌曲不受影响。',
  'music.station.openTitle': '自定义',
  'music.station.openHint': '描述你想听的音乐，例如场景、语言或节奏。',
  'music.station.retuneTitle': '自定义',
  'music.station.opening': '正在开启…',
  'music.station.requestHint': '输入歌名和歌手，将在下一首播放。',
  'music.station.talkTitle': '和主持人聊天',
  'music.station.talkHint': '主持人会回复你，也可能根据你的要求调整歌单。',
  'music.station.talkWaiting': '等待回复…',
  'music.search.placeholder': '搜索歌曲或歌手',
  'music.search.submit': '搜索',
  'music.search.searching': '搜索中…',
  'music.search.hintOff': '电台未开启时，点击「播放」将从这首歌开始电台。',
  'music.search.empty': '未找到「{query}」相关的歌曲。',
  'music.search.results': '「{query}」的搜索结果',
  'music.search.blocked': '暂无版权',
  'music.search.request': '下一首播放',
  'music.search.openWith': '播放',
  'music.search.requestOne': '下一首播放 {name}',
  'music.search.openWithOne': '播放 {name}',
  'music.search.openIntent': '先放「{song}」,然后接着放风格相似的歌',
  'music.search.pickFailed': '「{name}」添加失败：{message}',
  'music.search.capped': '仅显示前 {count} 条结果。',
  'music.account.open': '账号设置',
  'music.account.title': '网易云音乐',
  'music.account.signedIn': '已登录',
  'music.account.listen': '开始收听',
  'music.account.playerTitle': '播放方式',
  'music.account.playerHint': '选择在本机播放，或使用网易云音乐 App 播放。',

  /* 终端(T1,方案 `apps/desktop-react/docs/terminal-browser-2026-09.md` §2.1)。
   * 瓦名复用 `item.terminal`(i18n 纪律:同一句话只有一个键)。 */
  'terminal.attaching': '正在接上…',
  'terminal.detached': '已断开。',
  'terminal.reconnect': '重新连接',
  'terminal.exited': '进程已退出({code})',
  'terminal.dead': '已结束。',
  'terminal.openAnother': '再开一个',
  'terminal.new': '新建终端',
  'terminal.newInDir': '在目录…新建',
  'terminal.aliveSection': '开着的终端',
  'terminal.agentSection': 'Agent',
  'terminal.openedBy': '{agent} 开的 · {title}',
  /* 键盘礼让那五行共用的一句(判词在 `content/terminal/key-courtesy.ts`)。 */
  'terminal.keyToPty': '交给终端',
  /* 终端内查找(T2)。`terminal.find` 同时是 ⌘F 那条局部键在设置页键位表上的名字
   * ——**不复用** `viewer.findLabel`(那一句写死了「文件」,这里找的是一块屏幕)。 */
  'terminal.find': '在这块屏幕里查找',
  'terminal.findPlaceholder': '查找',
  'terminal.findPrev': '上一处',
  'terminal.findNext': '下一处',
  'terminal.findClose': '收起查找',

  /* ── 快捷键表合一(K0,2026-09-12)──────────────────────────────────────
   * 从前每块面自报键位,「查找」在查看器 / 终端 / 浏览器各是一行;K0 起它们答
   * 的是**同一条命令**,所以命令自己要有一句**通名** —— 三块面各自的说法
   * (`viewer.findLabel` / `terminal.find` / `browser.find`)一句没少,挂在
   * `FOCUS_SCOPES[*].answers` 上。 */
  'keymap.find': '查找',
  'keymap.findSessions': '搜索会话',
  'keymap.sectionApp': '全局',
  'keymap.sectionScoped': '跟随焦点',
  'keymap.scopedNote2': '这些键只在对应的那块面在活动路径上时才响;没人答就放行,不再兜底成别的事',
  'keymap.answerer': '{scope}·{action}',
  'keymap.sharedChord': '与「{name}」共用这个键(不同时在场)',
  'keymap.conflictApp': '与「{name}」冲突:同一个键上只能有一条全局命令',
  'keymap.conflictOverlap': '与「{name}」冲突:在「{scope}」里两者都可能答',

  /* ── 标签族(K2,方案 docs/keymap-responder-2026-09.md §3 / §5 K2)──────── */
  'keymap.tabNew': '新标签(同类再开一格)',
  'keymap.contentNew': '新建这一种内容',
  'keymap.tabReopen': '重开刚关掉的标签',
  'keymap.tabNext': '下一个标签',
  'keymap.tabPrev': '上一个标签',
  'keymap.tabSelect1': '切到第 1 格标签',
  'keymap.tabSelect2': '切到第 2 格标签',
  'keymap.tabSelect3': '切到第 3 格标签',
  'keymap.tabSelect4': '切到第 4 格标签',
  'keymap.tabSelect5': '切到第 5 格标签',
  'keymap.tabSelect6': '切到第 6 格标签',
  'keymap.tabSelect7': '切到第 7 格标签',
  'keymap.tabSelect8': '切到第 8 格标签',
  'keymap.tabSelect9': '切到最后一格标签',
  /** 会话总览 / composer 对「新建这一种内容」的说法(它们是「焦点在会话里」的两种形)。 */
  'keymap.contentNewSession': '新建会话',

  /* ── 内容族(K3,方案 docs/keymap-responder-2026-09.md §3 / §5 K3)────────
   * 这六条是**命令自己那一句通名**;每块面自己的说法挂在 `answers` 上
   * (浏览器的后退 / 前进 / 刷新复用地址栏那三颗钮的名字,不另起键)。 */
  'keymap.navBack': '后退',
  'keymap.navForward': '前进',
  'keymap.viewReload': '重载这块内容',
  'keymap.zoomIn': '放大',
  'keymap.zoomOut': '缩小',
  'keymap.zoomReset': '实际大小',
  /* ── 键位组与导入 / 导出(K5,方案 docs/keymap-responder-2026-09.md §5 K5)── */
  'keymap.profileLabel': '键位组',
  'keymap.profileDefault': '默认',
  'keymap.profileNote':
    '有效键三层:你逐格改的 ▷ 当前键位组 ▷ 出厂表。换组不动你自己改过的那几格;组里没说的那条落回出厂键',
  'keymap.fromProfile': '来自「{name}」组',
  'keymap.import': '导入',
  'keymap.export': '导出',
  'keymap.myProfile': '我的键位',
  'keymap.importDone': '已导入「{name}」:{count} 条生效',
  'keymap.importUnknown': '这台壳没有这些命令,已跳过:{list}',
  'keymap.importBadChord': '这些键读不出来,已跳过:{list}',
  'keymap.importWhen': '这些行的 when 条件被忽略,已当成无条件绑定:{list}',
  'keymap.importFailRead': '这份文件读不出来',
  'keymap.importFailJson': '这份文件不是合法的 JSON',
  'keymap.importFailShape': '这既不是一份键位组文件,也不是 VS Code 的 keybindings.json',
  'keymap.exportDone': '已导出「{name}」',
  'keymap.exportFail': '导出没成',
  'keymap.removeKey': '删掉「{name}」的 {combo}',

  /* 应用菜单栏上的四节(K4)。分节判据是纯函数 `keymap/menu-projection.menuFamilyOf`。 */
  'menu.sectionGlobal': '命令',
  'menu.sectionTab': '标签',
  'menu.sectionContent': '内容',
  'menu.sectionFace': '面板',

  /* ── 宠物(src/pets,正本 docs/design/pet-system-2026-09.md)──────────────────
   * 嘀咕台词按通用反应分组,台词表在 `pets/builtin/<id>.ts`。标点保留全角:
   * 开口逐字出时在中文标点处停顿(pets/bubble.ts)。 */
  'pet.heidou.name': '黑豆',
  'pet.heidou.poked1': '喵？在听呢。',
  'pet.heidou.poked2': '别闹，快到副歌了。',
  'pet.heidou.poked3': '尾巴不是开关。',
  'pet.heidou.poked4': '再戳我就跑调了。',
  'pet.heidou.waiting1': '还放吗？',
  'pet.heidou.waiting2': '我等你。',
  'pet.heidou.busy1': '别催，在翻。',
  'pet.heidou.busy2': '这摞里好像有你喜欢的。',
  'pet.heidou.sleepy1': '……再睡五分钟……',
  'pet.heidou.sleepy2': '呼……',
  'pet.heidou.dizzy1': '头好晕……',
  'pet.heidou.annoyed1': '再戳我就放《两只老虎》。',
  'pet.heidou.stroked1': '呼噜……再来一下也行。',
  'pet.heidou.strokedAsleep1': '呼噜……（没醒）',
  'pet.heidou.woke1': '嗯？我没睡！',
  'pet.heidou.liked1': '记住了，你好这口。',
  'pet.heidou.blurb': '住在唱机上的黑猫，眼睛是两张小唱片。',
  'pet.alu.name': '阿绿',
  'pet.alu.blurb': '话不多，爱学你说话的绿鹦鹉。',
  'pet.alu.poked1': '别拽我尾巴。',
  'pet.alu.poked2': '学你：嘿！',
  'pet.alu.waiting1': '放不放？',
  'pet.alu.busy1': '在叼了在叼了。',
  'pet.alu.sleepy1': '……咕。',
  'pet.alu.dizzy1': '羽毛乱了……',
  'pet.alu.annoyed1': '再戳我就学你说话。',
  'pet.alu.stroked1': '咕咕……舒服。',
  'pet.alu.strokedAsleep1': '咕……',
  'pet.alu.woke1': '我醒着我醒着！',
  'pet.alu.liked1': '记住了记住了。',

  /* 设置「宠物」页(P5 §12.4,文案逐字定) */
  'settings.pagePet': '宠物',
  'pet.settings.intro': '住在应用里陪你的那只小家伙。',
  'pet.settings.who': '谁陪你',
  'pet.settings.chattiness': '多久开口一次',
  'pet.settings.quiet': '安静',
  'pet.settings.balanced': '适中',
  'pet.settings.chatty': '话多',
  'pet.settings.quietHint': '只在电台换歌时说话。',
  'pet.settings.balancedHint': '偶尔聊两句。',
  'pet.settings.chattyHint': '有什么说什么。',
  'pet.settings.preview': '让它说句话',
  'pet.settings.previewBusy': '它正在说话。',
  'pet.settings.none': '这台设备上没有宠物。',
  'pet.settings.adoptFailed': '没换成，再点一次试试。',
  'pet.settings.chattinessSaveFailed': '开口频率没存上',

  /* ── 设置「笔记」页(P4;文案由用户 2026-09-18 逐字定,别改）────────────── */
  'settings.pageNotes': '笔记',
  'settings.notesObsidian': 'Obsidian',
  'settings.notesFolders': '其他笔记目录',
  'notes.loading': '正在读取…',
  'notes.loadFailed': '读不到笔记库。',
  'notes.retry': '重试',
  'notes.saveFailed': '这个设置没保存上',
  'notes.stateRunning': 'Obsidian 正在运行。',
  'notes.stateNotRunning': 'Obsidian 没有运行。库按上次读到的设置显示;新建笔记时会启动它。',
  'notes.stateCliNotRegistered': 'Obsidian 的命令行界面没有开启。请在 Obsidian 的「设置 → 通用」里开启后回来。',
  'notes.stateNotInstalled': '没有找到 Obsidian。',
  'notes.useObsidianVaults': '使用 Obsidian 的库',
  'notes.vaultEnabled': '启用',
  'notes.vaultSkills': '技能来源',
  'notes.vaultSkillsHint': '把这个库里的技能目录当作可用技能加载',
  'notes.vaultPrimary': '主库',
  'notes.vaultPrimaryHint': '今天的日记和新建的笔记落在这里',
  'notes.vaultNotOpen': '未在 Obsidian 中打开',
  'notes.vaultsEmpty': 'Obsidian 里还没有库。',
  'notes.foldersHint': '不是 Obsidian 库的普通文件夹。它们同样会被检索和读取。',
  'notes.foldersEmpty': '还没有添加目录。',
  'notes.folderAdd': '添加目录…',
  'notes.folderRemove': '移除',
  'notes.folderMissing': '这个目录不存在',
  'notes.folderIsVault': '这是一个 Obsidian 库,已在上面列出',
  'notes.dailyFormat': '日记文件名格式',
  'notes.dailyFormatHint': '只对上面的目录生效,例如 YYYY-MM-DD',

  /*
   * ── 设置页「Agent」一页 + 模型选择器 acp 行(ACP A1-b)────────────────────
   * 一页说的是「本机哪些 agent 命令行可用、开没开、怎么起它」;登录归各家 CLI 自己。
   */
  'settings.pageAgents': 'Agent',
  'settings.pageConnectors': '连接器',
  'settings.pageExtensions': '扩展',
  'settings.sectionConnectors': '连接器(MCP)',
  'connectors.intro': '连接器是 AI 能调用的外部工具服务(MCP)。装在这台电脑上的已知服务(例如 Codex 的电脑操控)会自动出现在这里。',
  'connectors.loading': '正在读取…',
  'connectors.loadFailed': '读不到连接器列表',
  'connectors.retry': '重试',
  'connectors.empty': '还没有连接器。',
  'connectors.add': '添加连接器',
  'connectors.edit': '编辑',
  'connectors.remove': '删除',
  'connectors.removeConfirmTitle': '删除「{name}」?',
  'connectors.removeConfirmBody': '它的工具会从 AI 的工具面上消失;登录过的凭证也会忘掉。',
  'connectors.enable': '启用「{name}」',
  'connectors.reconnect': '重新连接',
  'connectors.login': '登录',
  'connectors.logout': '登出',
  'connectors.loginHint': '这台服务要先登录;点「登录」会在系统浏览器里打开授权页。',
  'connectors.loginUrlNote': '打开这个地址完成登录:{url}',
  'connectors.statusConnected': '已连接',
  'connectors.statusConnecting': '连接中',
  'connectors.statusDisconnected': '未连接',
  'connectors.statusError': '连接失败',
  'connectors.statusDisabled': '已停用',
  'connectors.tools': '{count} 只工具',
  'connectors.transportStdio': '本地命令',
  'connectors.transportHttp': 'HTTP',
  'connectors.transportSse': 'SSE',
  'connectors.dialogAddTitle': '添加连接器',
  'connectors.dialogEditTitle': '编辑连接器',
  'connectors.name': '名称',
  'connectors.transport': '接法',
  'connectors.commandLine': '命令行',
  'connectors.commandLineHint': '整行照写,例如 npx -y some-mcp@latest --flag',
  'connectors.keepHint': '已设置;留空保持原样',
  'connectors.cwd': '工作目录',
  'connectors.cwdHint': '可不填',
  'connectors.env': '环境变量',
  'connectors.envHint': 'KEY=VALUE,多条用分号分隔;可不填',
  'connectors.url': '地址',
  'connectors.save': '保存',
  'connectors.saving': '保存中…',
  'connectors.saveFailed': '保存失败',
  'connectors.connectFailed': '连不上',
  'connectors.removeFailed': '删除失败',
  'connectors.nameRequired': '名称不能为空',
  'connectors.commandRequired': '命令行不能为空',
  'connectors.urlRequired': '地址不能为空',
  'connectors.urlInvalid': '地址要以 http:// 或 https:// 开头',
  'connectors.introPlain': '连接器是 AI 能调用的外部工具服务(MCP)。',
  'connectors.removeConfirmBodyPlain': '它的工具会从 AI 能用的工具里消失。',
  'connectors.askFirst': '调用前先问我',
  'connectors.askFirstOf': '「{name}」调用前先问我',
  'connectors.manageNote': '连接器的添加、删除、开关和调用前问不问,都在「连接器」那一页。',
  'connectors.manage': '去连接器页',
  /* ── 设置页「扩展」(S4-c)───────────────────────────────────────────── */
  'extensions.intro': 'onething 的各项功能。点一行看它能设什么;带开关的可以在这里直接关掉。',
  'extensions.loading': '正在读取…',
  'extensions.loadFailed': '读不到扩展列表',
  'extensions.settingsLoadFailed': '读不到这只扩展的设置',
  'extensions.retry': '重试',
  'extensions.empty': '没有装着的功能扩展。',
  'extensions.openOf': '打开「{name}」',
  'extensions.toggleOf': '启用「{name}」',
  'extensions.pausedUntil': '最近连续出错,先停到 {time},之后自动再试',
  'extensions.pausedRetrying': '最近连续出错,正在重新试',
  'extensions.stopped': '连续出错,已停用',
  'extensions.unavailable': '这台电脑上现在用不了',
  'extensions.notRunning': '没在运行',
  'extensions.lastReason': '最近一次:{reason}',
  'extensions.reenable': '重新启用',
  'extensions.reenabling': '启用中…',
  'extensions.reenableFailed': '没能重新启用',
  'extensions.saveFailed': '没能保存',
  'extensions.saving': '保存中…',
  'extensions.settingsTitle': '设置',
  'extensions.scopeGlobal': '所有工作区共用。',
  'extensions.scopeSpace': '只对当前工作区。',
  'extensions.nothingToSet': '没有要你设的。',
  'extensions.tierUser': '你装的',
  'extensions.tierDev': '开发中的',
  'extensions.integerBetween': '填 {min} 到 {max} 之间的整数',
  'extensions.numberBetween': '填 {min} 到 {max} 之间的数',
  'extensions.integerOnly': '填一个整数',
  'extensions.numberOnly': '填一个数',
  /* 内置扩展的名字、一句说明与用法(键里是扩展 id;界面查得到就用这里的,查不到用扩展清单里的名字)。 */
  'extension.agent.name': '对话规则',
  'extension.agent.summary': '按会话的种类给 AI 定规矩、挑它能用的工具。',
  'extension.workspace.name': '工作环境',
  'extension.workspace.summary': '每一轮告诉 AI 它在哪个目录、今天几号、动手前要不要先问你。',
  'extension.history-compact.name': '上下文压缩',
  'extension.history-compact.summary': '对话太长时把早先的部分缩成摘要,接着聊。',
  'extension.threads.name': '项目线程',
  'extension.threads.summary': '项目里开线程分头干活,在看板上看进度。',
  'extension.project-instructions.name': '项目说明',
  'extension.project-instructions.summary': '目录里有 AGENTS.md 或 CLAUDE.md 时,每次都带给 AI。',
  'extension.auto-title.name': '自动标题',
  'extension.auto-title.summary': '第一轮聊完后,给还没有标题的会话起一个短标题。',
  'extension.translate.name': '自动翻译',
  'extension.translate.summary': '每次回答完,再译一份成你设的语言;每轮多请一次模型。',
  'extension.tool-review.name': '工具前审查',
  'extension.tool-review.summary': 'AI 跑命令、写文件之前,先让另一次 AI 复核一遍;复核说危险就不跑。',
  'extension.cost.name': '花费',
  'extension.cost.summary': '记下每次对话花了多少钱。',
  'extension.mcp.name': '连接器',
  'extension.mcp.summary': '接上外部的工具服务,AI 能用它们的工具。',
  'extension.proxy.name': '网络代理',
  'extension.proxy.summary': '让 onething 连网时走你设的代理。',
  'extension.proxy.panelNote': '代理的开关和地址在「网络代理」那一页。',
  'extension.proxy.panelAction': '去网络代理页',
  'extension.terminal.name': '终端',
  'extension.terminal.summary': '你自己用的终端窗口。',
  'extension.git.name': 'Git 改动',
  'extension.git.summary': '在改动面板里看这个目录改了哪些文件。',
  'extension.pinyin.name': '拼音查找',
  'extension.pinyin.summary': '列表里可以打拼音或首字母找中文标题。',
  'extension.wechat.name': '微信',
  'extension.wechat.summary': '在微信里和 onething 对话。',
  'extension.wechat.usage': '登录要在命令行里做:运行 onething-next wechat login,再用手机微信扫码。',
  'extension.timer.name': '定时器',
  'extension.timer.summary': '到点自动跑你设好的流程。',
  'extension.timer.usage': '从命令行使用,这里没有要设的。',
  'extension.translate-review.name': '翻译审校',
  'extension.translate-review.summary': '先翻译、你确认之后再审校一遍的固定流程。',
  'extension.translate-review.usage': '从命令行使用,这里没有要设的。',
  'extension.model-compare.name': '分叉对比',
  'extension.model-compare.summary': '同一个问题让几个模型各答一遍,再写一段对比。',
  'extension.model-compare.usage': '从命令行使用,这里没有要设的。',
  /* 扩展设置里画得出来的那几格(键是「节 id.设置键」;没有一句名字的格是技术参数,不画)。 */
  'extensionSetting.auto-title.maxChars': '标题最长几个字',
  'extensionSetting.translate.target': '译成',
  'extensionSetting.translate.target.hint': '写语言名就行,比如「英文」「日文」。',
  'extensionSetting.threads.wakeLeadOnBlocked': '线程卡住时叫项目主聊天看一眼',
  'extensionSetting.threads.wakeLeadOnBlocked.hint': '缺省不叫;看板上照样会亮起来。',
  'agents.railTitle': 'Agent',
  'agents.railCount': '{count} 个已安装',
  'agents.search': '搜索 Agent',
  'agents.railExpand': '展开列表',
  'agents.railCollapse': '收起列表',
  'agents.railEmpty': '没有匹配的 Agent',
  'agents.groupBuiltin': '内置',
  'agents.groupRegistry': '注册表',
  'agents.groupUser': '自定义',
  'agents.experimental': '实验',
  'agents.loading': '正在读取…',
  'agents.loadFailed': '读不到 Agent 列表。',
  'agents.retry': '重试',
  'agents.emptyTitle': '还没有找到任何 Agent。',
  'agents.emptyHint': '先装一个能在 onething 里对话的命令行工具,比如 Claude Code 或 Gemini CLI,再点「重新探测」。',
  'agents.pickOne': '在左边选一个 Agent。',
  'agents.detect': '重新探测',
  'agents.detecting': '正在探测…',
  'agents.refreshRegistry': '刷新注册表',
  'agents.refreshing': '正在刷新…',
  'agents.checkedAt': '上次探测 {time}',
  'agents.actionFailed': '没有完成:{error}',
  'agents.labelInstall': '安装',
  'agents.labelProcess': '运行',
  'agents.installed': '已安装',
  'agents.installedVersion': '已安装 {version}',
  'agents.belowMin': '版本过低 {version}',
  'agents.notInstalled': '未安装',
  'agents.pathTip': '装在 {path}',
  'agents.install': '装上',
  'agents.installing': '正在打开终端…',
  'agents.installNote': '会在终端里运行 {command}。装好后点「重新探测」。',
  'agents.installHint': '装法:{hint}',
  'agents.processIdle': '空闲',
  'agents.processConnecting': '正在启动',
  'agents.processRunning': '正在运行(进程 {pid})',
  'agents.processRunningNoPid': '正在运行',
  'agents.processError': '出错了:{error}',
  'agents.processGaveUp': '连不上,已停止重试',
  'agents.gaveUpLast': '最后一次的原话:{error}',
  'agents.reconnect': '重新连接',
  'agents.reconnecting': '正在连接…',
  'agents.reconnectFailed': '没有连上:{error}',
  'agents.enable': '启用',
  'agents.enableHint': '关掉后就不会再启动它。',
  'agents.sectionLogin': '登录',
  'agents.labelLogin': '状态',
  'agents.loginUnknown': '连上之后才知道',
  'agents.loginNotNeeded': '不需要登录',
  'agents.loginOk': '已登录',
  'agents.loginRequired': '未登录',
  'agents.loginRequiredSaid': '未登录({said})',
  'agents.login': '去登录',
  'agents.loginMenu': '选一种登录方式',
  'agents.loggingIn': '正在登录…',
  'agents.loginInTerminal': '在打开的终端里走完登录,这里会自己更新。',
  'agents.loginDone': '登录好了。',
  'agents.loginErrUnavailable': '这里没法登录它,换桌面版试试。',
  'agents.loginErrNoTerminal': '这台机器上没有可用的终端。',
  'agents.loginErrUnknownAgent': '找不到这个 Agent,点「重新探测」再试。',
  'agents.loginErrUnknownMethod': '它不再提供这种登录方式,点「重新探测」再试。',
  'agents.loginErrFailed': '没有登录上。',
  'agents.sectionPermission': '权限',
  'agents.unattended': '没人回应时自动允许',
  'agents.unattendedHint': '打开后,没人在场时它要做的事(包括运行命令)都会直接放行,不再等你同意。',
  'agents.viewGrants': '查看已授权',
  'agents.disabled': '已停用',
  'agents.advanced': '高级',
  'agents.advancedHint': '怎么启动它。一般不用改。',
  'agents.command': '命令',
  'agents.args': '参数',
  'agents.argsHint': '用空格分开',
  'agents.env': '环境变量',
  'agents.envKey': '名称',
  'agents.envValue': '值',
  'agents.envAdd': '添加一行',
  'agents.envRemove': '删掉这一行',
  'agents.envSecret': '这一格看起来是密钥,它会原样存在设置里。',
  'agents.timeouts': '等多久(秒)',
  'agents.promptTimeout': '一次回复',
  'agents.idleTimeout': '闲置后关掉',
  'agents.connectTimeout': '启动',
  'agents.timeoutDefault': '默认',
  'agents.configPaths': '它自己的设置',
  'agents.configPathsHint': '这些文件归它自己管,onething 不会去改。',
  'agents.save': '保存',
  'agents.saving': '正在保存…',
  'agents.revert': '还原',
  'agents.commandRequired': '要填命令',
  'agents.addCustom': '添加自定义 Agent',
  'agents.addHint': '填上启动它的命令。它得能在 onething 里对话(支持 ACP)。',
  'agents.name': '名字',
  'agents.namePlaceholder': '不填就用命令当名字',
  'agents.add': '添加',
  'agents.adding': '正在添加…',
  'agents.cancel': '取消',
  'agents.duplicate': '复制为自定义',
  'agents.duplicateName': '新的名字',
  'agents.duplicateDefault': '{name} 副本',
  'agents.duplicateConfirm': '复制',
  'agents.remove': '删除',
  'agents.removeConfirmTitle': '删除「{name}」?',
  'agents.removeConfirmBody': '只删掉这一条设置,不会卸载它。',
  'agents.saveFailed': '没有存上',
  'agents.removeFailed': '没有删掉',
  'agents.pickerMissing': '还没装。装法在设置的「Agent」页里。',
  'agents.pickerMissingNpm': '还没装。在终端里运行 {command} 就能装上。',
  'agents.pickerMissingHint': '还没装。装法:{hint}',
  'agents.pickerGroup': 'Agent',
  'agents.statusMissing': '未安装',
  'agents.statusReady': '就绪',
  'agents.statusRunning': '运行中',

} as const
