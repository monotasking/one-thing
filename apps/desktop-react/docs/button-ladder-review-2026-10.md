# 按钮强调梯子:逐处归档建议(2026-10-29,待用户点头)

按钮现在有五档:主按钮 primary、次要 secondary(浅灰实底)、描边 outline(缺省,就是从前那种带边框的)、幽灵 ghost(平时没有框,悬停才出底)、危险 danger。
全仓 226 处按钮(`Button` 与 `AsyncButton`),今天是 38 处主按钮、7 处危险、178 处描边、3 处由变量决定。下面是逐处的建议,点头之后照改。

## 判据

1. **主按钮**:一块面最多一颗,留给「完成这一屏的那一下」(保存、发送、确定、允许一次)。现有 38 处不动。
2. **描边**(缺省):退出类(取消、关闭、不保存),以及一块面或一个区块里**只出现一次**的动作(重试、重启后端、释放缓存、检测、安装、导入 / 导出、登录)。
3. **次要**:「添加 / 新建」—— 往一张列表里加东西的入口。它比描边更像一个入口,又不抢主按钮。
4. **幽灵**:列表里**每一行都会重复出现**的行尾动作、面板头上的小工具(刷新、全部已读)、「恢复默认」、返回和跳转一类像链接的按钮、卡片里的行内动作(明细、打开终端)。
   一屏上重复十次的描边框,正是截图里「满屏描边」的来源。
5. **危险**:见最后一节,要你定。

## 建议改成幽灵(49 处)

| 位置 | 文案 | 归类 |
| --- | --- | --- |
| `workspace/components/WorkspaceOverview.tsx:256 / 265 / 279` | 改名 / 换色 / 删除工作区 | 每张工作区卡片上都有 |
| `content/settings/TimerPanel.tsx:120 / 121` | 编辑 / 删除 | 每条定时一行 |
| `content/settings/AgentRulesPanel.tsx:78 / 82 / 164 / 166` | 打开文件夹 / 重新加载 / 查看 / 编辑 | 区块头的小工具,与每个规则文件一行 |
| `content/settings/AgentsSettings.tsx:296 / 429 / 473 / 662` | 刷新清单 / 移除 / 重新连接 / 查看授权 | 每个 agent 一行,或区块头的小工具 |
| `content/settings/ExtensionsPage.tsx:319` | ‹ 扩展 | 返回 |
| `content/settings/PermissionGrants.tsx:204 / 258 / 294` | 撤销 / 不再允许 / 再问一次 | 每条授权一行 |
| `content/settings/ConnectorsSettings.tsx:222 / 237 / 247` | 重新连接 / 登录 / 登出 | 每个连接器一行 |
| `content/settings/WechatPanel.tsx:194` | 移除联系人 | 每个联系人一行 |
| `content/KeymapSettings.tsx:323`、`content/settings/AppearancePage.tsx:193`、`content/settings/ToolCallPanel.tsx:393` | 恢复默认 | 低频,不该和正经动作一样重 |
| `content/settings/extension-panels.tsx:51 / 63` | 去设置 / 打开任务 | 跳转 |
| `providers/components/ModelCatalog.tsx:273` | 刷新目录 | 面板头小工具 |
| `providers/components/ModelCatalogRow.tsx:394` | 设为当前 | 每个模型一行 |
| `providers/components/ServiceModelList.tsx:87 / 143` | 刷新 / 用于新会话 | 头上小工具 / 每行 |
| `providers/components/CredentialPool.tsx:613` | 删除 | 每把钥匙一行 |
| `providers/components/CustomProviderDialog.tsx:468` | 插入密钥 | 每个请求头一行的行内小动作 |
| `providers/components/ProviderDetail.tsx:96` | 编辑这一家 | 详情头上的小工具 |
| `providers/components/UsageCard.tsx:50` | 刷新用量 | 卡片角上 |
| `providers/components/AuthFlowScreen.tsx:225 / 249` | 复制链接 / 复制代码 | 行内复制 |
| `composer/components/MeterCard.tsx:475` | 明细 | 卡片里的行内动作 |
| `content/NotificationsPanel.tsx:179 / 182 / 185` | 全部复制 / 全部已读 / 清空 | 面板头小工具 |
| `content/todo/plan-strip.tsx:128` | 打开文件 | 行内跳转 |
| `content/tools/ToolStepFoot.tsx:94` | 打开终端 | 工具卡脚上的行内动作 |
| `content/FileDetailPopover.tsx:198` | 在文件管理器中显示 | 弹层里的旁支动作(主按钮是「打开查看」) |
| `tasks/TaskDetailView.tsx:49 / 214` | ‹ 任务 / 打开会话 | 返回 / 跳转 |
| `tasks/TasksPanel.tsx:237` | 任务 | 跳转 |
| `tasks/TimersSection.tsx:36` | 去设置 | 跳转 |
| `expose/components/ProjectDrawer.tsx:287 / 303` | 标记完成 / 重新打开 | 每条线程上都有 |

## 建议改成次要(10 处):添加 / 新建

| 位置 | 文案 |
| --- | --- |
| `content/settings/AgentsSettings.tsx:796` | 添加一行 |
| `content/settings/TimerPanel.tsx:96` | 添加定时 |
| `content/settings/NotesSettings.tsx:324` | 添加目录… |
| `content/settings/ConnectorsSettings.tsx:106` | 添加连接器 |
| `content/settings/BrowserSettings.tsx:242` | 添加浏览器配置 |
| `providers/components/ModelCatalog.tsx:281` | 添加模型 |
| `providers/components/OAuthCard.tsx:190` | ＋ 添加账号 |
| `workspace/components/WorkspaceOverview.tsx:338` | 新建工作区 |
| `content/todo/TodoPanel.tsx:96` | 新建清单 |
| `tasks/TasksPanel.tsx:103` | 新建任务 |

## 也许该升成主按钮(3 处,可选)

表单里的「保存」今天是描边,和旁边的「取消」一样重,一眼分不出哪个是提交:

- `content/settings/ConnectorsSettings.tsx:299`(连接器编辑表单的保存)
- `providers/components/ModeCard.tsx:348`(保存)
- `providers/components/ReasoningProfileEditor.tsx:153`(保存思考配置)

## 保持描边(其余 116 处)

`providers/components/ProviderSettingsPanel.tsx:343` 原列在幽灵里,核对后是「读取失败 · 重试」那一颗,按判据 2 留在描边。

主要是三类:取消 / 关闭 / 不保存(对话框和表单底部,与主按钮成对);出错时的「重试」;一块面里只出现一次的动作(重启后端、释放缓存、检测 agent、安装、导入 / 导出、登录微信、钉到边……)。

## 这一轮不动

- **音乐面**(28 处):它有自己的一套视觉,等单独打磨那一块时一起看。
- **权限卡**(10 处):是前几天刚比稿定下的样子;「拒绝」和「允许」的轻重要放在那张卡的整体设计里看。
- **图标钮**、Quick Look 的前后翻页、行内的确认 / 取消小方钮:它们本来就没有边框。
- 宠物台的几颗胶囊按钮。

## 危险按钮(7 处):要你定

| 位置 | 文案 |
| --- | --- |
| `composer/components/AskForm.tsx:126` | 拒绝回答 |
| `content/permission/PermissionCard.tsx:219` | 拒绝 |
| `content/permission/WebPermissionCard.tsx:113` | 拒绝 |
| `content/settings/BrowserSettings.tsx:265` | 删除这个配置(确认) |
| `content/settings/ConnectorsSettings.tsx:120` | 删除(确认) |
| `content/settings/SearchSettings.tsx:294` | 删除语义模型 |
| `content/music/AccountSection.tsx:141` | 退出登录(确认) |

vega 的危险按钮是**浅红底配红字**(危险色 10% 的底,悬停 20%)。这和我们壳的一条老规矩冲突:`apps/desktop-react/CLAUDE.md` 验收五轴第一条
「状态色只上图标 / 点,永不换底」,`Button` 头上也写着「永不实底红」。两条路:

- **甲 守住老规矩**:危险按钮去掉边框,平时是红字,悬停才出一层很浅的红底(和幽灵同一个形,只是字是红的)。
- **乙 照 vega**:平时就是浅红底配红字;同时把 CLAUDE.md 那条规矩改成「危险按钮例外」。
