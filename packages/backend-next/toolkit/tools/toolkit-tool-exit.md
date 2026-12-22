# description

线程收场:这件活办成了(ok true)或办不下去了(ok false)。summary 写结果或卡住的原因,第一行要能单独读懂,项目和用户在线程列表里看到的就是它。只有线程有;有人再对你说话,你会接着跑。

# usage

要让项目知道细节,先 write #项目 写清楚,再 exit。
exit 之后这一轮就到此为止,不要再调工具。

# param ok

办成了写 true,办不下去写 false

# param summary

结果或原因,第一行要能单独读懂

# result ok

已记成办成;这一轮到此为止

# result failed

已记成办不下去;这一轮到此为止
