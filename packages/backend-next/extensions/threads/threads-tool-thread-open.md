# description
在当前项目里开一个线程:项目下的 coding 子会话,工作目录与项目相同,有自己的上下文与工具。instructions 是发给它的第一条消息;开好立刻返回短号与会话 id,不等它跑。它在后台自己干活,状态出现在每轮环境块的 threads 看板里。

# usage
只能在 project 会话里用。
线程看不到主聊天:要做什么、做完的标准、要用到的上下文都写进 instructions。
开完不要等它:结果从看板与 thread_read 来;要补充或改方向用 thread_send。

# param title
线程的标题,一句话说它做什么

# param instructions
发给线程的第一条消息
