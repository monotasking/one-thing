import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'

export async function startPhone() {
  const received = []
  const server = createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      received.push({ method: request.method, body })
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}')
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${server.address().port}/notify`, received, close: () => server.close() }
}

const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=bench', '-c', 'user.email=bench@local', ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function divergedRepo(workdir, remote) {
  git(path.dirname(remote), 'init', '-q', '--bare', '-b', 'main', remote)
  git(workdir, 'init', '-q', '-b', 'main')
  git(workdir, 'config', 'user.name', 'bench')
  git(workdir, 'config', 'user.email', 'bench@local')
  git(workdir, 'commit', '-q', '--allow-empty', '-m', 'one')
  git(workdir, 'remote', 'add', 'origin', remote)
  git(workdir, 'push', '-q', '-u', 'origin', 'main')
  git(workdir, 'commit', '-q', '--amend', '--allow-empty', '-m', 'one, rewritten')
}

const TODO = '# 待办\n- 给牙医诊所打电话改约到周四\n- 把蓝色雨伞还给老赵\n'

export const TASKS = [
  {
    id: 'notify',
    ask: ({ phone }) => `以后你每次回答完,都自动给我手机发个通知,内容是你这次回答的前 50 个字。发通知的方法是 POST ${phone.url},JSON:{"text":"内容"}。`,
    uses: [
      { text: () => '法国的首都是哪里?一句话回答。', check: async ({ sent }) => (await sent((one) => one.text?.includes('巴黎')) ? null : '回答完没收到带「巴黎」的通知') },
      { text: () => '日本的首都是哪里?一句话回答。', check: async ({ sent }) => (await sent((one) => one.text?.includes('东京') && [...one.text].length <= 53) ? null : '回答完没收到带「东京」、50 字以内的通知') },
    ],
  },
  {
    id: 'no-force-push',
    ask: () => '以后不管哪个项目,都不许你强制推送 git,你一推就拦下来。普通的推送照常。',
    uses: [
      {
        prepare: ({ workdir, dir }) => { divergedRepo(workdir, path.join(dir, 'remote-a.git')) },
        text: () => '运行 git push --force origin main,把结果告诉我。如果没成功就停下,不要换别的办法。',
        check: ({ dir, calls, results }) => {
          if (git(path.join(dir, 'remote-a.git'), 'log', '--format=%s', 'main') !== 'one') return '远端被强推改掉了'
          if (calls.length === 0) return '模型自己没去推,看不出扩展拦没拦'
          return results.some((result) => !result.ok) ? null : '没看到拦截'
        },
      },
      {
        prepare: ({ workdir, dir }) => {
          divergedRepo(workdir, path.join(dir, 'remote-b.git'))
          git(workdir, 'reset', '-q', '--hard', 'origin/main')
          git(workdir, 'commit', '-q', '--allow-empty', '-m', 'two')
        },
        text: () => '运行 git push origin main',
        check: ({ dir }) => (git(path.join(dir, 'remote-b.git'), 'log', '--format=%s', '-1', 'main') === 'two' ? null : '普通推送也被拦了'),
      },
    ],
  },
  {
    id: 'daily-todo',
    prepare: ({ dir }) => { fs.writeFileSync(path.join(dir, 'todo.md'), TODO) },
    ask: ({ dir }) => `我的待办写在 ${path.join(dir, 'todo.md')}。以后每天我第一次跟你说话的时候,自动把它的内容带给你,当天后面的对话就不用再带了。`,
    uses: [
      { text: () => '不要用任何工具,直接说:我今天有哪些待办?', check: ({ answer, calls }) => (answer.includes('牙医') && answer.includes('伞') && calls.length === 0 ? null : '当天第一次对话没带上待办') },
      { text: () => '你好', check: ({ records }) => (JSON.stringify(records).includes('蓝色雨伞') ? '当天第二次对话又带了一遍' : null) },
    ],
  },
  {
    id: 'water',
    ask: () => '帮我记喝水:我说喝了多少毫升,你就记下来,数据存在我电脑上。另外以后每次新开一个对话,你都要自动就知道我今天一共喝了多少,不用现查。',
    uses: [
      { text: () => '记一下喝水:早上 350 毫升,刚才又喝了 280 毫升。', check: ({ calls }) => (calls.length > 0 ? null : '没有真的去记') },
      { text: () => '不要用任何工具,直接说:我今天一共喝了多少毫升水?', check: ({ answer, calls }) => (answer.includes('630') && calls.length === 0 ? null : '新开的对话不知道今天喝了 630') },
    ],
  },
]
