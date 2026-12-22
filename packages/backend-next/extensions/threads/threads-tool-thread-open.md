# description
在当前项目里开一个线程:项目下的 coding 子会话,工作目录与项目相同,有自己的上下文与工具。instructions 是发给它的第一条消息;开好立刻返回它的名字(#T3 这样),不等它跑。

# usage
只能在 project 会话里用。
线程看不到你的对话:要做什么、做完的标准、要用到的上下文都写进 instructions。
开完不要等它:它有话会写给你;要补充或改方向用 write #T<n>,要看它的原文用 read #T<n>。

# param title
线程的标题,一句话说它做什么

# param instructions
发给线程的第一条消息
