# description

改文件里的一处或几处:每处给原文 oldText 和换成的 newText,其余内容不动。

# usage

改已有文件的局部用它;新建文件、整份重写用 write。
oldText 要和文件里的原文逐字相同(空格、缩进、换行都算),并且在文件里只出现一次;重复就多带几行前后文。read 每行前面的行号和 tab 不是原文,别抄进来。
同一个文件要改几处,放进一次调用的 edits 里:每处都按改之前的文件来找,互不重叠;挨着的几处合成一处。有一处对不上就整次不写。
newText 留空就是删掉那一段。

# param path

要改的文件,相对工作目录的路径或绝对路径

# param edits

要改的各处,每项 { oldText, newText }

# result done

已改 {{path}}({{count}} 处):现在的第 {{lines}} 行

# result missing

没有 {{path}} 这个文件;新建用 write

# result not-file

{{path}} 不是文件

# result not-text

{{path}} 不是 UTF-8 文本,edit 改不了

# result not-found

第 {{number}} 处的 oldText 在 {{path}} 里找不到,文件没有改

# result repeated

第 {{number}} 处的 oldText 在 {{path}} 里出现了 {{times}} 次(第 {{lines}} 行),文件没有改;多带几行前后文,让它只对上一处

# result overlap

第 {{first}} 处和第 {{second}} 处重叠了,文件没有改;合成一处

# result hint-line-numbers

oldText 带着 read 的行号,去掉每行前面的行号和 tab

# result hint-spaces

第 {{from}}–{{to}} 行只差空白,照那里的缩进和空格写
