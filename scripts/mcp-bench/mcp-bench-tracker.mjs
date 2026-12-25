import fs from 'node:fs'
const S = (description, extra = {}) => ({ type: 'string', description, ...extra })
const N = (description) => ({ type: 'integer', description })
const L = (description) => ({ type: 'array', items: { type: 'string' }, description })
const CHECK = { type: 'array', description: 'Checklist items', items: { type: 'object', properties: { text: { type: 'string' }, done: { type: 'boolean' } }, required: ['text', 'done'] } }
const PRI = S('Priority', { enum: ['low', 'medium', 'high'] })
const op = (name, description, properties = {}, required = []) => ({ name, description, inputSchema: { type: 'object', properties, required, additionalProperties: false } })
export const OPS = [
  op('issue_list', 'List issues, newest first, 10 per page. Returns next_cursor when there are more.', { state: S('Filter by state', { enum: ['open', 'closed'] }), label: S('Only issues with this label'), assignee: S('Only issues assigned to this user login'), priority: PRI, milestone: S('Milestone title, or "none" for issues without one'), cursor: S('next_cursor from the previous page') }),
  op('issue_get', 'Get one issue with its body, checklist and comments.', { number: N('Issue number') }, ['number']),
  op('issue_search', 'Full-text search in issue titles and bodies. Returns number, title and state.', { query: S('Text to search for') }, ['query']),
  op('issue_create', 'Create an issue.', { title: S('Title'), body: S('Body in Markdown'), labels: L('Existing label names'), assignee: S('User login'), priority: PRI, milestone: S('Existing milestone title'), checklist: CHECK }, ['title']),
  op('issue_update', 'Update fields of an issue. Only the given fields change. labels replaces the whole list.', { number: N('Issue number'), title: S('Title'), body: S('Body in Markdown'), labels: L('The complete new label list'), assignee: S('User login'), priority: PRI, milestone: S('Existing milestone title, or "none" to clear'), checklist: CHECK }, ['number']),
  op('issue_close', 'Close an issue.', { number: N('Issue number'), reason: S('Why it is closed', { enum: ['completed', 'duplicate', 'not_planned'] }), duplicate_of: N('Required when reason is duplicate') }, ['number', 'reason']),
  op('issue_reopen', 'Reopen a closed issue.', { number: N('Issue number') }, ['number']),
  op('comment_add', 'Add a comment to an issue.', { number: N('Issue number'), body: S('Comment in Markdown') }, ['number', 'body']),
  op('comment_delete', 'Delete a comment.', { number: N('Issue number'), comment_id: N('Comment id') }, ['number', 'comment_id']),
  op('label_list', 'List all labels.'),
  op('label_create', 'Create a label.', { name: S('Label name'), color: S('Hex color without #') }, ['name']),
  op('milestone_list', 'List all milestones with due dates.'),
  op('milestone_create', 'Create a milestone.', { title: S('Title'), due: S('Due date, YYYY-MM-DD') }, ['title', 'due']),
  op('milestone_update', 'Change the due date of a milestone.', { title: S('Title'), due: S('Due date, YYYY-MM-DD') }, ['title', 'due']),
  op('user_list', 'List users: login and display name.'),
  op('activity_list', 'Recent changes in the tracker.', { limit: N('How many, default 20') }),
]
export function seed() {
  const users = [['lin.w', '林伟'], ['xiaolin88', '小林'], ['zhao', '赵敏'], ['chen_q', '陈强']].map(([login, name]) => ({ login, name }))
  const labels = ['bug', 'feature', 'docs', 'ui', 'backend', 'needs-info'].map((name) => ({ name, color: 'cccccc' }))
  const rows = [
    ['登录页在暗色模式下看不清', 'bug,ui', 'zhao', 'high'], ['导出 CSV 中文乱码', 'bug,backend', 'lin.w', 'high'], ['支持批量归档', 'feature', 'chen_q', 'low'],
    ['文档缺少安装步骤', 'docs', 'zhao', 'low'], ['搜索结果翻页后重复', 'bug,backend', 'lin.w', 'medium'], ['侧栏图标没有对齐', 'bug,ui', 'zhao', 'low'],
    ['导出文件打开是乱码', 'bug', 'chen_q', 'medium'], ['增加快捷键面板', 'feature,ui', 'lin.w', 'medium'], ['同步任务偶尔卡住', 'bug,backend,needs-info', 'lin.w', 'high'],
    ['通知声音太大', 'bug', 'chen_q', 'low'], ['支持自定义主题', 'feature,ui', 'zhao', 'medium'], ['附件上传超过 20MB 失败', 'bug,backend', 'chen_q', 'high'],
    ['设置页文案有错字', 'docs,ui', 'zhao', 'low'], ['首次启动等待过长', 'bug', 'lin.w', 'medium'], ['移动端手势冲突', 'bug,ui', 'zhao', 'medium'],
    ['支持导入旧数据', 'feature,backend', 'lin.w', 'high'], ['日志文件无限增长', 'bug,backend', 'chen_q', 'medium'], ['拖拽排序后顺序丢失', 'bug,ui', 'zhao', 'high'],
    ['增加英文界面', 'feature', 'chen_q', 'medium'], ['升级后窗口位置丢失', 'bug', 'lin.w', 'low'], ['补充接口文档', 'docs,backend', 'chen_q', 'medium'],
    ['定时任务不准时', 'bug,backend', 'lin.w', 'medium'], ['表格复制丢失格式', 'bug,ui', 'zhao', 'low'], ['支持多窗口', 'feature,ui', 'chen_q', 'high'],
  ]
  const issues = rows.map(([title, l, assignee, priority], i) => ({ number: i + 1, title, body: `${title}。复现步骤见附件。`, state: [4, 6, 10, 13, 20].includes(i + 1) ? 'closed' : 'open', reason: null, duplicate_of: null, labels: l.split(','), assignee, priority, milestone: [2, 5, 16].includes(i + 1) ? 'v2.0' : null, checklist: [], comments: [] }))
  issues[8].comments.push({ id: 1, author: 'lin.w', body: '重启后恢复,原因可能是锁没有释放。' })
  return { users, labels, milestones: [{ title: 'v2.0', due: '2027-01-31' }, { title: 'v2.1', due: '2027-03-31' }], issues, activity: [], nextComment: 2 }
}
class Bad extends Error {}
function check(schema, value, at) {
  if (schema.type === 'integer' && !Number.isInteger(value)) throw new Bad(`${at} must be an integer`)
  if (schema.type === 'string' && typeof value !== 'string') throw new Bad(`${at} must be a string`)
  if (schema.type === 'boolean' && typeof value !== 'boolean') throw new Bad(`${at} must be true or false`)
  if (schema.enum && !schema.enum.includes(value)) throw new Bad(`${at} must be one of ${schema.enum.join(', ')}`)
  if (schema.type === 'array') { if (!Array.isArray(value)) throw new Bad(`${at} must be an array`); value.forEach((v, i) => check(schema.items, v, `${at}[${i}]`)) }
  if (schema.type === 'object') {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Bad(`${at} must be an object`)
    for (const k of schema.required ?? []) if (value[k] === undefined) throw new Bad(`missing ${k}`)
    for (const [k, v] of Object.entries(value)) { if (!schema.properties[k]) throw new Bad(`unknown parameter ${k}`); check(schema.properties[k], v, k) }
  }
}
export function run(file, name, args) {
  const o = OPS.find((x) => x.name === name)
  if (!o) return { ok: false, text: `unknown operation ${name}` }
  const db = JSON.parse(fs.readFileSync(file, 'utf8'))
  try {
    check(o.inputSchema, args, 'arguments')
    const out = apply(db, name, args)
    const tmp = `${file}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify(db)); fs.renameSync(tmp, file)
    return { ok: true, text: JSON.stringify(out, null, 1) }
  } catch (err) { if (err instanceof Bad) return { ok: false, text: err.message }; throw err }
}
const brief = ({ number, title, state, labels, assignee, priority, milestone }) => ({ number, title, state, labels, assignee, priority, milestone })
function apply(db, name, a) {
  const issue = () => db.issues.find((i) => i.number === a.number) ?? (() => { throw new Bad(`issue ${a.number} not found`) })()
  const refs = () => {
    if (a.assignee !== undefined && !db.users.some((u) => u.login === a.assignee)) throw new Bad(`no user with login "${a.assignee}"; see user_list`)
    for (const l of a.labels ?? []) if (!db.labels.some((x) => x.name === l)) throw new Bad(`label "${l}" does not exist; see label_list`)
    if (a.milestone !== undefined && a.milestone !== 'none' && !db.milestones.some((m) => m.title === a.milestone)) throw new Bad(`milestone "${a.milestone}" does not exist; see milestone_list`)
  }
  const date = () => { if (!/^\d{4}-\d\d-\d\d$/.test(a.due)) throw new Bad('due must be YYYY-MM-DD') }
  const log = (r) => { db.activity.unshift({ op: name, number: a.number ?? r?.number ?? null }); return r }
  switch (name) {
    case 'issue_list': {
      const all = db.issues.filter((i) => (!a.state || i.state === a.state) && (!a.label || i.labels.includes(a.label)) && (!a.assignee || i.assignee === a.assignee) && (!a.priority || i.priority === a.priority) && (!a.milestone || (a.milestone === 'none' ? i.milestone === null : i.milestone === a.milestone))).sort((x, y) => y.number - x.number)
      const from = a.cursor ? Number(a.cursor) : 0
      return { issues: all.slice(from, from + 10).map(brief), ...(from + 10 < all.length ? { next_cursor: String(from + 10) } : {}) }
    }
    case 'issue_get': return issue()
    case 'issue_search': return db.issues.filter((i) => `${i.title} ${i.body}`.includes(a.query)).map(({ number, title, state }) => ({ number, title, state }))
    case 'issue_create': { refs(); const i = { number: db.issues.length + 1, title: a.title, body: a.body ?? '', state: 'open', reason: null, duplicate_of: null, labels: a.labels ?? [], assignee: a.assignee ?? null, priority: a.priority ?? 'medium', milestone: a.milestone === 'none' ? null : a.milestone ?? null, checklist: a.checklist ?? [], comments: [] }; db.issues.push(i); return log(brief(i)) }
    case 'issue_update': { refs(); const i = issue(); for (const k of ['title', 'body', 'labels', 'assignee', 'priority', 'checklist']) if (a[k] !== undefined) i[k] = a[k]; if (a.milestone !== undefined) i.milestone = a.milestone === 'none' ? null : a.milestone; return log(brief(i)) }
    case 'issue_close': { const i = issue(); if (a.reason === 'duplicate' && a.duplicate_of === undefined) throw new Bad('duplicate_of is required when reason is duplicate'); i.state = 'closed'; i.reason = a.reason; i.duplicate_of = a.duplicate_of ?? null; return log(brief(i)) }
    case 'issue_reopen': { const i = issue(); i.state = 'open'; i.reason = null; return log(brief(i)) }
    case 'comment_add': { const c = { id: db.nextComment++, author: 'me', body: a.body }; issue().comments.push(c); return log({ comment_id: c.id }) }
    case 'comment_delete': { const i = issue(); if (!i.comments.some((c) => c.id === a.comment_id)) throw new Bad('comment not found'); i.comments = i.comments.filter((c) => c.id !== a.comment_id); return log({ deleted: true }) }
    case 'label_list': return db.labels
    case 'label_create': { if (db.labels.some((l) => l.name === a.name)) throw new Bad('label already exists'); db.labels.push({ name: a.name, color: a.color ?? 'cccccc' }); return log({ name: a.name }) }
    case 'milestone_list': return db.milestones
    case 'milestone_create': { date(); if (db.milestones.some((m) => m.title === a.title)) throw new Bad('milestone already exists'); db.milestones.push({ title: a.title, due: a.due }); return log({ title: a.title }) }
    case 'milestone_update': { date(); const m = db.milestones.find((x) => x.title === a.title); if (!m) throw new Bad('milestone not found'); m.due = a.due; return log(m) }
    case 'user_list': return db.users
    case 'activity_list': return db.activity.slice(0, a.limit ?? 20)
  }
}
