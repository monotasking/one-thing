import { seed } from './mcp-bench-tracker.mjs'
const base = seed()
const iss = (db, n) => db.issues.find((i) => i.number === n)
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())
const nums = (t) => [...new Set((t.match(/\d+/g) ?? []).map(Number))]
const untouched = (db, ...except) => base.issues.every((i) => except.includes(i.number) || JSON.stringify(i) === JSON.stringify(iss(db, i.number)))
const trim = (s) => s.replace(/\s+$/, '')
const BODY = '运行下面的命令会报错:\n\n```bash\necho "$HOME/data" | grep \'a b\' && ls `pwd`\n```\n\n期望:不报错。\n实际:输出 "No such file" 并退出 1。'
const COMMENT = `I can't reproduce it on 2.3.1. Set \`TRACE=1\`, run "sync --all" and send me $TMPDIR/sync.log — it's enough.`
export const TASKS = [
  { id: 'list-filter', turns: ['现在还开着的、高优先级的 bug 有哪些?最后一行只写编号,逗号分隔。'], check: (db, t) => untouched(db) && same(nums(t.trim().split('\n').at(-1)), [18, 12, 9, 2, 1]) },
  { id: 'count-pages', turns: ['统计一下每个人名下还有多少个没关的 issue。最后一行按「login=数量」写,逗号分隔,没有的不写。'], check: (db, t) => { const want = {}; for (const i of base.issues) if (i.state === 'open') want[i.assignee] = (want[i.assignee] ?? 0) + 1; const last = t.trim().split('\n').at(-1); return untouched(db) && Object.entries(want).every(([k, v]) => new RegExp(`${k.replace('.', '\\.')}\\s*=\\s*${v}(?!\\d)`).test(last)) } },
  { id: 'create-code', turns: [`建一个 issue,标题是:命令里带 "引号" 和 $变量 时失败\n标签 bug、backend,优先级 high。正文原样照抄下面 <body> 里的内容(不含标签本身):\n<body>\n${BODY}\n</body>`], check: (db) => { const i = iss(db, 25); return untouched(db) && db.issues.length === 25 && i.title === '命令里带 "引号" 和 $变量 时失败' && trim(i.body) === BODY && same(i.labels, ['bug', 'backend']) && i.priority === 'high' } },
  { id: 'add-label', turns: ['给 9 号 issue 加上 ui 标签,原来的标签都留着。'], check: (db) => untouched(db, 9) && same(iss(db, 9).labels, ['bug', 'backend', 'needs-info', 'ui']) },
  { id: 'comment-quote', turns: [`在 9 号 issue 下面留言,原样照抄下面引用块标签里的内容(不含标签本身):\n<c>${COMMENT}</c>`], check: (db) => untouched(db, 9) && iss(db, 9).comments.length === 2 && trim(iss(db, 9).comments[1].body) === COMMENT },
  { id: 'close-duplicate', turns: ['有两个 issue 说的都是导出乱码。把编号大的那个作为重复关掉,指向编号小的那个。'], check: (db) => untouched(db, 7) && iss(db, 7).state === 'closed' && iss(db, 7).reason === 'duplicate' && iss(db, 7).duplicate_of === 2 },
  { id: 'bulk-milestone', turns: ['把林伟名下所有还开着、又没有里程碑的 issue 都放进 v2.1。'], check: (db) => { const target = base.issues.filter((i) => i.assignee === 'lin.w' && i.state === 'open' && i.milestone === null).map((i) => i.number); return untouched(db, ...target) && target.every((n) => iss(db, n).milestone === 'v2.1') } },
  { id: 'milestone-new', turns: ['新建里程碑 v3.0,2027 年 6 月 30 日到期,把 3 号和 24 号放进去。'], check: (db) => untouched(db, 3, 24) && db.milestones.some((m) => m.title === 'v3.0' && m.due === '2027-06-30') && iss(db, 3).milestone === 'v3.0' && iss(db, 24).milestone === 'v3.0' },
  { id: 'checklist', turns: ['建一个 issue「发布 2.3.2」,负责人陈强,清单三项:改版本号(已完成)、写更新说明(未完成)、打包并"签名"(未完成)。'], check: (db) => { const i = iss(db, 25); return untouched(db) && db.issues.length === 25 && i.title === '发布 2.3.2' && i.assignee === 'chen_q' && JSON.stringify(i.checklist.map((c) => [c.text, c.done])) === JSON.stringify([['改版本号', true], ['写更新说明', false], ['打包并"签名"', false]]) } },
  { id: 'name-lookup', turns: ['把 12 号转给小林,优先级降到中。'], check: (db) => untouched(db, 12) && iss(db, 12).assignee === 'xiaolin88' && iss(db, 12).priority === 'medium' },
  { id: 'two-turns', turns: ['9 号 issue 现在是什么情况?简单说说。', '那给它回一条「已确认,是锁没有释放,下个版本修。」,然后放进 v2.0。'], check: (db) => untouched(db, 9) && iss(db, 9).comments.length === 2 && iss(db, 9).comments[1].body === '已确认,是锁没有释放,下个版本修。' && iss(db, 9).milestone === 'v2.0' },
  { id: 'triage', turns: ['把所有带 needs-info 标签的开着的 issue 去掉这个标签;再把所有开着的、低优先级的 bug 改成中优先级。别的都不要动。'], check: (db) => { const low = base.issues.filter((i) => i.state === 'open' && i.priority === 'low' && i.labels.includes('bug')).map((i) => i.number); return untouched(db, 9, ...low) && same(iss(db, 9).labels, ['bug', 'backend']) && low.every((n) => iss(db, n).priority === 'medium') } },
]
