# description
读本项目一个线程的原文:第一行是它在看板上的那一行状态,下面是用户的话、助手的文字、每次工具调用一行加结果的前 200 字,每轮以「[时间] 消息 id」起头。给 fromMessageId 就从那条消息所在的轮起往后读(含它)最多 lastTurns 轮,不给就读最近 lastTurns 轮;lastTurns 缺省 {{defaultTurns}},最多 {{maxTurns}}。一次最多约 {{budgetKb}}KB,读不完时末尾写着从哪条消息起用 thread_read 接着读。

# param thread
线程的短号(T3)或会话 id

# param fromMessageId
从这条消息所在的轮起往后读(含它);消息 id 来自上一次 thread_read 每轮开头的「[时间] 消息 id」

# param lastTurns
读几轮,缺省 {{defaultTurns}}
