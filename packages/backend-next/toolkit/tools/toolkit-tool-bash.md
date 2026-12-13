# description

在工作目录里跑一条 bash 命令。

# usage

- 每次都是新的 bash,从工作目录起跑,没有输入;调用之间 cd 和变量不保留。
- 输出太长时只给头尾,完整输出存成文件,结果里给路径。
- 超时缺省 {{defaultTimeout}} 秒,可传 timeout(秒,最多 {{maxTimeout}})。
- 不会自己结束的命令传 background: true,马上返回编号、进程号和输出文件;命令结束时它起的其他进程会被清掉。

# result log continued

[前一段输出在 {{path}},再往前的没有留下]
