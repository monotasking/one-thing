# description
按范围读本项目主聊天或一个线程的原文:用户的话、助手的文字、每次工具调用一行「[调用 工具 参数]」加工具结果的前 200 字,附件只写「[附件 名字]」。thread 不给就是主聊天;给 fromMessageId 就从那条消息所在的轮起往后读(含它)最多 lastTurns 轮,不给就读最近 lastTurns 轮;lastTurns 缺省 {{defaultTurns}},最多 {{maxTurns}}。正在跑的这一轮不算。每轮以「[时间] 消息 id」起头;一次最多约 {{budgetKb}}KB,读不完时末尾写着从哪条消息起接着读。

# usage
只能在 project 会话里用;只读本项目的主聊天与它的线程,别的会话读不到。
主聊天滚出上下文的轮只剩目录里的一行,要细节就用它:目录行末尾 # 后面就是那一轮的消息 id,直接当 fromMessageId。
末尾写着「从消息 X 起用 history_read 继续」时,照那一句再调一次。

# param thread
要读的线程:短号(T3)或会话 id;不给就读主聊天

# param fromMessageId
从这条消息所在的轮起往后读(含它);消息 id 来自目录行末尾的 #<id>,或 thread_read / 上一次 history_read 每轮开头的「[时间] 消息 id」

# param lastTurns
读几轮,缺省 {{defaultTurns}},最多 {{maxTurns}}
