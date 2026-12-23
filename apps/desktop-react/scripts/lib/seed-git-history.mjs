import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'

const PEOPLE = [['林一', 'lin@example.test'], ['Morgan Lee', 'morgan@example.test'], ['周二', 'zhou@example.test']]
const MINUTE = 60
const quiet = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

export function git(cwd, args, options = {}) {
  const done = spawnSync('git', args, { cwd, encoding: 'utf8', input: options.input, env: { ...process.env, ...quiet, ...options.env } })
  if (done.status !== 0) throw new Error(`git ${args[0]}: ${done.stderr}`)
  return done.stdout.trim()
}

function oldHistory(count, start) {
  const data = (text) => `data ${Buffer.byteLength(text)}\n${text}\n`
  const lines = []
  for (let n = 1; n <= count; n += 1) {
    const [name, email] = PEOPLE[n % PEOPLE.length]
    const who = `${name} <${email}> ${start + n * MINUTE} +0800`
    lines.push(`commit refs/heads/main\nauthor ${who}\ncommitter ${who}\n${data(`整理:第 ${n} 次小改`)}M 100644 inline src/log/entry-${n % 40}.txt\n${data(`line ${n}\n`)}`)
  }
  return `${lines.join('\n')}\ndone\n`
}

export function seedGitHistory(repo, { older = 1500, worktree } = {}) {
  const now = Math.floor(Date.now() / 1000)
  let at = now - 60 * 60 * 24 * 3
  const commit = (person, message, files) => {
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(path.dirname(path.join(repo, file)), { recursive: true })
      writeFileSync(path.join(repo, file), text)
    }
    at += 60 * 60 * 3
    const [name, email] = PEOPLE[person]
    const env = { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email, GIT_AUTHOR_DATE: `${at} +0800`, GIT_COMMITTER_DATE: `${at} +0800` }
    git(repo, ['add', '-A'])
    git(repo, ['commit', '-q', '-m', message], { env })
  }
  const merge = (name, message) => {
    at += 60 * 60
    const env = { GIT_AUTHOR_NAME: '林一', GIT_AUTHOR_EMAIL: 'lin@example.test', GIT_COMMITTER_NAME: '林一', GIT_COMMITTER_EMAIL: 'lin@example.test', GIT_AUTHOR_DATE: `${at} +0800`, GIT_COMMITTER_DATE: `${at} +0800` }
    git(repo, ['merge', '-q', '--no-ff', '-m', message, name], { env })
  }
  git(repo, ['init', '-q', '-b', 'main'])
  git(repo, ['fast-import', '--quiet', '--done'], { input: oldHistory(older, now - 60 * 60 * 24 * 40) })
  git(repo, ['reset', '-q', '--hard'])
  commit(0, '新增:登录页', { 'src/pages/login.ts': 'export const title = "登录"\nexport const retries = 3\n', 'README.md': '# 示例\n' })
  git(repo, ['switch', '-q', '-c', 'feature/search'])
  commit(1, '新增:按标题搜索会话', { 'src/search/query.ts': 'export function query(text: string) {\n  return text.trim()\n}\n' })
  git(repo, ['switch', '-q', 'main'])
  commit(2, '修正:登录失败时没有提示', { 'src/pages/login.ts': 'export const title = "登录"\nexport const retries = 5\nexport const failed = "密码不对"\n' })
  git(repo, ['switch', '-q', 'feature/search'])
  commit(1, '搜索结果按时间排序,同一时间的按标题排;标题很长很长的时候这一行要能截断而不是把作者和时间挤出去', { 'src/search/sort.ts': 'export const order = "time"\n' })
  git(repo, ['switch', '-q', 'main'])
  merge('feature/search', '合并 feature/search')
  git(repo, ['tag', 'v1.0.0'])
  git(repo, ['switch', '-q', '-c', 'feature/themes'])
  commit(2, '新增:深色主题\n\n颜色从系统设置里读。\n- 背景\n- 文字', { 'src/theme/dark.ts': 'export const face = "dark"\n', 'src/theme/deep/ink.ts': 'export const ink = 1\n' })
  git(repo, ['switch', '-q', '-c', 'fix/menu', 'main'])
  commit(1, '修正:菜单盖住按钮', { 'src/menu.ts': 'export const above = true\n' })
  git(repo, ['switch', '-q', 'main'])
  commit(0, '改行为:重试次数改成 8', { 'src/pages/login.ts': 'export const title = "登录"\nexport const retries = 8\nexport const failed = "密码不对"\n' })
  if (worktree) git(repo, ['worktree', 'add', '-q', worktree, 'fix/menu'])
  writeFileSync(path.join(repo, 'README.md'), '# 示例\n\n正在写的一段。\n')
  return { head: git(repo, ['rev-parse', 'HEAD']), themes: git(repo, ['rev-parse', 'feature/themes']) }
}
