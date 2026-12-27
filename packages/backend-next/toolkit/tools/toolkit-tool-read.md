# description

读一个文本文件、图片或 PDF。文本按行分页:offset 是起始行(从 1 数),limit 是最多几行;每行前面带行号,结尾一行说明读到哪了、怎么继续。path 也可以写 #号:#0 是你的对话,#1 这些是工具结果里给的号。

# usage

path 相对工作目录,或写绝对路径;没有工作目录的会话缺省只能读 #号。
按行分页:offset 从 1 数,limit 缺省 {{defaultLimit}} 行;一页另有 {{pageKb}}KB 上限,先到哪个停在哪。
每行前面是行号加一个 tab,不是文件内容。
末尾一行说到没到文件末尾,没到就写着下一页的 offset。
超过 {{maxLineChars}} 字符的行截断并注明总长;目录答「用 bash 的 ls」,其他二进制文件只答大小。
图片(PNG、JPEG、GIF、WebP)和 PDF 整份给你看,offset 和 limit 不管它们;当前模型看不了时只有一句说明。
读 #号:#0 按条(用户一句话,或你的一步),#1 这些按行;不写 offset 从上次读到的地方接着读,写 offset 只看不动位置,负数是最后几条。文件真叫 #1 就写 ./#1。

# param path

相对工作目录的路径,或绝对路径;或者 #号(#0、#1……)

# param offset

从第几行开始读,从 1 数,缺省 1;读 #号 时不写就从上次读到的地方接着读,负数是最后几条

# param limit

最多读几行(读 #0 时是几条),缺省 {{defaultLimit}}

# result directory

{{path}} 是目录,用 bash 的 ls 看它

# result binary

{{path}} 是二进制文件({{bytes}} 字节),read 只读文本、图片(PNG、JPEG、GIF、WebP)和 PDF

# result image

图片 {{path}}({{mime}},{{width}}×{{height}},{{size}})

# result image-too-large

{{path}} 太大了({{size}}{{sides}}),图片最多 {{limit}}、单边 {{side}} 像素;先用 bash 缩小另存一份再读(macOS:sips -Z 2000 原图 --out 新图)

# result image-broken

{{path}} 不是完整的图片,没有给你看

# result pdf

PDF {{path}}({{pages}} 页,{{size}})

# result pdf-too-large

{{path}} 太大了({{size}}{{length}}),PDF 最多 {{limit}}、{{pages}} 页;先用 bash 拆成几份再读,或者抽出文字

# result pdf-unreadable

{{path}} 没有给你看:这份 PDF 不完整,或者加了密码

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

# result handle-unknown

没有 #{{name}}:打开表里没有这个号

# result handle-gone

{{title}} 的内容已经清理掉了;还需要就重跑一次

# result handle-skipped

[前面的已经清理,从第 {{first}} {{unit}}开始]

# result handle-nothing

[{{title}}:没有新内容,共到第 {{last}} {{unit}}{{state}}]

# result handle-end

[{{title}}:第 {{from}}–{{to}} {{unit}},到末尾{{state}}]

# result handle-more

[{{title}}:第 {{from}}–{{to}} {{unit}},后面还有到第 {{last}} {{unit}};再读一次(不写 offset)接着往下{{state}}]

# result handle-more-offset

[{{title}}:第 {{from}}–{{to}} {{unit}},后面还有到第 {{last}} {{unit}};用 offset={{next}} 继续{{state}}]

# result state-running

,还在跑

# result state-exited

,已退出(退出码 {{code}})

# result state-gone

,它已经不在跑了(结束后被清掉,或后端重启过)
