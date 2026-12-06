# description
读本项目一个线程最近几轮的原文:第一行是它在看板上的那一行状态,下面与 history_read 读线程是同一种写法(用户的话、助手的文字、每次工具调用一行加结果的前 200 字,每轮以「[时间] 消息 id」起头);lastTurns 缺省 {{defaultTurns}},最多 {{maxTurns}}。一次最多约 {{budgetKb}}KB,读不完时末尾写着从哪条消息起用 history_read 接着读。

# param thread
线程的短号(T3)或会话 id

# param lastTurns
读最近几轮,缺省 {{defaultTurns}}
