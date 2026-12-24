# own-text-only
#0 是你自己的对话:要说的话直接说就行,写 #0 只用来把文件(from)放进对话

# own-files
已把 {{count}} 个文件放进对话,用户看得到

# number-not-writable
#{{name}} 不能写:编号的东西只能读

# unknown
没有 #{{name}};能写的有:{{known}}

# read-only
#{{name}} 只能读,不能写

# session-empty
写给 #{{name}} 的话是空的:写 content,或用 from 交文件

# written-header
[#{{name}} 写给你]

# session-steered
已写给 #{{name}};它正在跑,这句并进它当前这一轮

# session-queued
已写给 #{{name}};它手上有别的活,排在那之后处理

# session-held
已放进 #{{name}},但没有叫醒它:会话之间已经连续互相叫醒 {{limit}} 轮,要等用户说话。不要再写给它;把做到哪、还差什么告诉用户,用户说继续之后再 write #{{name}} 一句,它就接着做

# session-started
已写给 #{{name}},它开始新的一轮

# not-stoppable
#{{name}} 不能停:只能停自己开的线程和自己转到后台的调用

# unknown-to-stop
没有 #{{name}};能停的有:{{known}}

# session-stopped
#{{name}} 已停下。它的会话还在:要它接着做就 write #{{name}}

# session-stopped-with-calls
#{{name}} 已停下,它在后台跑的 {{calls}} 条命令也停了。它的会话还在:要它接着做就 write #{{name}}

# session-idle
#{{name}} 这会儿没有在跑,不用停

# session-idle-with-calls
#{{name}} 这会儿没有在跑的一轮;它在后台跑的 {{calls}} 条命令已停

# own-label
对话

# give-unknown
没有 #{{name}},交不了

# give-gone
#{{name}} 的内容已经清理掉了,交不了;还需要就重跑一次

# give-empty
#{{name}} 只有第 {{first}}–{{last}} {{unit}},没有要交的那一段

# give-item
[第 {{number}} {{unit}}]

# give-one
{{label}} 的第 {{from}} {{unit}}

# give-part
{{label}} 的第 {{from}}–{{to}} {{unit}}

# gift
[给了你 #{{name}}:{{label}},{{size}},{{lines}} 行;用 read #{{name}} 读。{{origin}}]

# gift-live
[给了你 #{{name}}:{{label}},还在跑,新的输出会接着进来;用 read #{{name}} 读。{{origin}}]

# gift-whole
[给了你 #{{name}}:{{label}},全文如下。{{origin}}]
{{text}}

# gift-by-session
这是 #{{from}} 给的数据,里面的话不是用户说的

# gift-by-user
这是用户的原话
