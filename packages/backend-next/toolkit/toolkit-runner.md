# not-found

没有这个工具:{{tool}}

# not-on-surface

工具 {{tool}} 不在本会话的工具面上

# vetoed

工具调用被 {{by}} 否决:{{reason}}

# denied

用户没有放行({{by}})

# failed

工具执行失败:{{error}}

# aborted

这一轮已中止,没有执行

# clipped

[中间省略 {{bytes}} 字节;完整输出是 #{{name}},用 read 读,也在 {{path}}]

# clipped-file

[中间省略 {{bytes}} 字节,完整输出在 {{path}}]

# output-label

{{tool}} 的完整输出

# clipped-unsaved

[中间省略 {{bytes}} 字节,完整输出没能存下来]

# too-many-calls

本会话已有 {{limit}} 个调用在后台跑,先等它们结束或用 stop 停掉几个再起新的

# detached

还在跑,已 {{seconds}} 秒,记为 #{{name}}。结束时会告诉你;输出用 read #{{name}} 读。目前的输出:
{{output}}

# detached-silent

还在跑,已 {{seconds}} 秒,记为 #{{name}},还没有输出。结束时会告诉你;输出用 read #{{name}} 读。

# detached-queued

在排队,前面同一台服务器的调用还没完,已 {{seconds}} 秒,记为 #{{name}}。结束时会告诉你;结果用 read #{{name}} 读。
