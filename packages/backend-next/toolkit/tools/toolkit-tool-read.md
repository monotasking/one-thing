# description

读一个文本文件,按行分页:offset 是起始行(从 1 数),limit 是最多几行;每行前面带行号,结尾一行说明读到哪了、怎么继续。

# usage

path 相对工作目录,或写绝对路径;没有工作目录的会话只收绝对路径。
按行分页:offset 从 1 数,limit 缺省 {{defaultLimit}} 行;一页另有 {{pageKb}}KB 上限,先到哪个停在哪。
每行前面是行号加一个 tab,不是文件内容。
末尾一行说到没到文件末尾,没到就写着下一页的 offset。
超过 {{maxLineChars}} 字符的行截断并注明总长;目录答「用 bash 的 ls」,二进制文件只答大小。

# param path

相对工作目录的路径,或绝对路径

# param offset

从第几行开始读,从 1 数,缺省 1

# param limit

最多读几行,缺省 {{defaultLimit}}

# result directory

{{path}} 是目录,用 bash 的 ls 看它

# result binary

{{path}} 是二进制文件({{bytes}} 字节),read 只读文本

# result removed

{{path}} 是以前一次工具调用的完整输出,已经清理掉了;还需要就重跑一次

# result empty

{{path}} 是空文件

# result beyond

{{path}} 只有 {{lines}} 行,offset={{offset}} 超出了

# result end

[第 {{from}}–{{to}} 行,到文件末尾]

# result more

[第 {{from}}–{{to}} 行,后面还有;用 offset={{next}} 继续]

# result line-truncated

…[此行截断,共 {{chars}} 字符]
