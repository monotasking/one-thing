import { beforeAll, describe, expect, it } from 'vitest'
import type { Parser } from 'web-tree-sitter'
import type { PermissionTable } from '@onething/backend-next/permission'
import { classifyShell, type CommandVerdict, type ForcedAskReason } from '../tools/toolkit-tool-bash-classify.js'
import { bashParser } from '../tools/toolkit-tool-bash-grammar.js'
import { parseShell } from '../tools/toolkit-tool-bash-parse.js'

const table: PermissionTable = {
  alwaysReadable: [], sensitive: ['/home/u/.ssh'],
  sensitiveNamePrefixes: ['/home/u/.onething'],
  writable: ['/work'],
  writeProtected: ['/work/.git/hooks', '/work/.git/config', '/work/.git/config.worktree'],
}

const parser: { current: Parser | null } = { current: null }
beforeAll(async () => { parser.current = await bashParser() })

const verdictOf = (command: string, allowed: readonly string[] = []): Promise<CommandVerdict> =>
  classifyShell(parseShell(parser.current!, command), { workdir: '/work', table, allowed, registered: new Set(['ot-tool']), realPath: (absolute) => Promise.resolve(absolute) })

const ask = (...remember: string[]): CommandVerdict => ({ kind: 'ask', remember })
const forced = (reason: ForcedAskReason): CommandVerdict => ({ kind: 'ask', remember: null, reason })
const allowed: CommandVerdict = { kind: 'allowed' }

type Row = readonly [command: string, allowed: readonly string[], expected: CommandVerdict]

const REGISTERED_ROWS: readonly Row[] = [
  ['ot-tool a b --c d', [], allowed],
  ["ot-tool a --json - <<'EOF'\n{\"x\": \"$HOME\"}\nEOF", [], allowed],
  ["ot-tool a --json - <<< 'x'", [], allowed],
  ['ot-tool a --json - < secret', [], forced('registered-command-input')],
  ['ot-tool a --json - <<EOF\n$HOME\nEOF', [], forced('registered-command-input')],
  ["ot-tool a --json -\\\n <<'EOF'\nx\nEOF", [], forced('unparseable')],
  ['ot-tool a --json - <<< "$HOME"', [], forced('registered-command-input')],
  ['ot-tool a "$X"', [], forced('registered-command-input')],
  ['ot-tool a *.pem', [], forced('registered-command-input')],
  ['ot-tool a | jq .x', [], ask('jq')],
  ['cat notes | ot-tool a', [], ask('cat notes')],
  ['ot-tool a > out.txt', [], allowed],
  ['ot-tool a > /etc/x', [], forced('redirect-outside')],
  ['ot-tool a "$(cat secret)"', [], forced('substitution')],
]

const CLASS_ROWS: readonly Row[] = [
  ['git push origin main', [], ask('git push')],
  ['npm test', [], ask('npm test')],
  ['bun run build', [], ask('bun run')],
  ['bun run next:gate', [], ask('bun run')],
  ['ls -la', [], ask('ls')],
  ['git -c x=y push', [], ask('git')],
  ['git push --force-with-lease', [], ask('git push')],
  ['docker compose up -d', [], ask('docker compose')],
  ['echo hello', [], ask('echo hello')],
  ['cat README.md', [], ask('cat')],
  ['git HEAD', [], ask('git')],
  ['git $BRANCH', [], ask('git')],
  ['sleep 1', [], ask('sleep')],
  ['./scripts/check.sh --fast', [], ask('./scripts/check.sh')],
  ['"git" push', [], ask('git push')],
  ['\\git push', [], ask('git push')],
  ['git \\\n  push', [], ask('git push')],
  ['ls # 列出来', [], ask('ls')],
  ['npx tsc --noEmit', [], ask('npx tsc')],
  ['bun test', [], ask('bun test')],
  ['git add . && git commit -m "x" && git push', [], ask('git add', 'git commit', 'git push')],
  ['git add . && git commit -m "x" && git push', ['git add'], ask('git commit', 'git push')],
  ['git add . && git commit -m "x" && git push', ['git add', 'git commit', 'git push'], allowed],
  ['git push', ['git'], ask('git push')],
  ['git', ['git push'], ask('git')],
  ['git status', ['git'], ask('git status')],
  ['git status && git status', [], ask('git status')],
  ['make; ls', [], ask('make', 'ls')],
  ['npm test || echo failed', [], ask('npm test', 'echo failed')],
  ['cat x.txt | grep foo', [], ask('cat', 'grep foo')],
  ['ls\npwd', [], ask('ls', 'pwd')],
  ['sleep 1 & ls', [], ask('sleep', 'ls')],
  ['git log --oneline |& head -5', [], ask('git log', 'head')],
  ['true && false || echo fallback', [], ask('true', 'false', 'echo fallback')],
  ['! git diff --quiet', [], ask('git diff')],
  ['echo "a && b"', [], ask('echo')],
  ['grep \'x|y; z\' file', [], ask('grep')],
  ['git commit -m "fix: a && b; c | d"', [], ask('git commit')],
  ['echo \'$(not run)\'', [], ask('echo')],
  ['echo "$HOME"', [], ask('echo')],
  ['ls -la ~', [], ask('ls')],
  ['rg -n "foo" src/ --glob \'!node_modules\'', [], ask('rg')],
  ['find . -name "*.ts" -exec grep -l foo {} \\;', [], ask('find')],
  ['npm run build 2>&1 | tail -20', [], ask('npm run', 'tail')],
  ['echo "a\\"b" && printf \'%s\\n\' a b', [], ask('echo', 'printf')],
  ['sed -i \'\' \'s/a/b/\' file.txt', [], ask('sed')],
  ['awk \'{print $1}\' file', [], ask('awk')],
  ['curl -s https://example.com | jq .', [], ask('curl', 'jq')],
  ['git diff HEAD~1 -- src/', [], ask('git diff')],
  ['mkdir -p a/b && touch a/b/c.txt', [], ask('mkdir', 'touch')],
  ['echo 中文 && kill -9 1234', [], ask('echo', 'kill')],
  ['git -C ../other push', [], ask('git')],
  ['', [], allowed],
  ['# 只有注释', [], allowed],
  ['ls', ['ls'], allowed],
]

const FORCED_ROWS: readonly Row[] = [
  ['echo $(date)', [], forced('substitution')],
  ['echo `date`', [], forced('substitution')],
  ['echo "today: $(date)"', [], forced('substitution')],
  ['echo ${x:-$(id)}', [], forced('substitution')],
  ['diff <(ls a) <(ls b)', [], forced('substitution')],
  ['ls | tee >(cat)', [], forced('substitution')],
  ['cat <<EOF\n$(id)\nEOF', [], forced('substitution')],
  ['git push && echo $(whoami)', ['git push', 'echo'], forced('substitution')],
  ['git commit -m "$(cat <<\'EOF\'\nmsg\nEOF\n)"', ['git commit', 'cat'], forced('substitution')],
  ['(cd sub && ls)', [], forced('subshell')],
  ['{ ls; pwd; }', [], forced('group')],
  ['echo "unterminated', [], forced('unparseable')],
  ['git push &&', [], forced('unparseable')],
  ['cat <>file', [], forced('unparseable')],
  ['echo hi > out.txt extra', [], forced('unparseable')],
  ['cat <<EOF | grep x\nhi\nEOF', [], forced('unparseable')],
  ['cat <<EOF && ls\nhi\nEOF', [], forced('unparseable')],
  ['CI=1 npm test', ['npm test'], forced('assignment')],
  ['GIT_DIR=x git status', [], forced('assignment')],
  ['x=1', [], forced('assignment')],
  ['x=1; echo $x', [], forced('assignment')],
  ['export A=1', [], forced('unsupported')],
  ['for f in a b; do echo $f; done', [], forced('unsupported')],
  ['[ -f x ] && ls', [], forced('unsupported')],
  ['$EDITOR notes.md', [], forced('dynamic-command')],
  ['l* -la', [], forced('dynamic-command')],
  ...['sudo ls', 'su root', 'doas ls', 'env FOO=1 ls', 'xargs rm', 'eval ls', 'exec ls', 'source ./env.sh', '. ./env.sh', 'nohup ls', 'setsid ls', 'timeout 5 ls', 'time ls', 'watch ls', 'bash x.sh', 'sh -c ls', 'zsh', 'fish -c ls']
    .map((command): Row => [command, [command.split(' ')[0]], forced('never-remembered')]),
  ...['pushd /tmp && echo hi > x', 'popd', 'command cd /tmp', 'builtin cd /tmp']
    .map((command): Row => [command, [command.split(' ')[0], 'echo hi'], forced('never-remembered')]),
  ['/usr/bin/sudo ls', [], forced('never-remembered')],
  ['git push && sudo rm -rf /', ['git push'], forced('never-remembered')],
  ...['python3 x.py', 'python3 -m pytest', 'python x.py', 'python3.12 x.py', 'node x.js', 'node --version', 'bun x.ts', 'deno', 'ruby x.rb', 'perl -e 1', 'php x.php', 'npx -y cowsay', 'bunx --bun vite', 'pnpx create-x@latest']
    .map((command): Row => [command, [command.split(' ')[0]], forced('bare-interpreter')]),
]

const CD_ROWS: readonly Row[] = [
  ['cd sub', [], allowed],
  ['cd sub && ls', [], ask('ls')],
  ['cd "my dir" && ls', ['ls'], allowed],
  ['cd /work/sub && ls', ['ls'], allowed],
  ['cd .', [], allowed],
  ['cd sub && cd .. && ls', ['ls'], allowed],
  ['cd /outside && ls', ['ls'], forced('cd-outside')],
  ['cd .. && ls', ['ls'], forced('cd-outside')],
  ['cd sub/../.. && ls', ['ls'], forced('cd-outside')],
  ['cd sub && cd ../..', [], forced('cd-outside')],
  ['cd sub || cd ..', [], forced('cd-outside')],
  ['cd', [], forced('cd-not-literal')],
  ['cd -', [], forced('cd-not-literal')],
  ['cd -P sub', [], forced('cd-not-literal')],
  ['cd ~', [], forced('cd-not-literal')],
  ['cd ~user', [], forced('cd-not-literal')],
  ['cd $HOME', [], forced('cd-not-literal')],
  ['cd "$DIR"', [], forced('cd-not-literal')],
  ['cd a b', [], forced('cd-not-literal')],
]

const REDIRECT_ROWS: readonly Row[] = [
  ['ls > out.txt', ['ls'], allowed],
  ['ls >> logs/a.log', ['ls'], allowed],
  ['ls &> all.log', ['ls'], allowed],
  ['ls 2> err.log', ['ls'], allowed],
  ['ls >| forced.txt', ['ls'], allowed],
  ['ls > /work/abs.txt', ['ls'], allowed],
  ['> created.txt', [], allowed],
  ['ls > /dev/null 2>&1', ['ls'], allowed],
  ['ls 2>/dev/null >&2', ['ls'], allowed],
  ['ls &> /dev/null', ['ls'], allowed],
  ['ls > /dev/stderr', ['ls'], allowed],
  ['ls 3<&0 >&-', ['ls'], allowed],
  ['cat < /etc/hosts', ['cat'], allowed],
  ['cat <<EOF\nhi\nEOF', ['cat'], allowed],
  ['cat - <<EOF\nhi\nEOF', ['cat'], allowed],
  ['cat <<\'EOF\'\n$(id) stays text\nEOF', ['cat'], allowed],
  ['cat <<\'EOF\' > notes.md\nhi\nEOF', ['cat'], allowed],
  ['cat > notes.md <<\'EOF\'\nhi\nEOF', ['cat'], allowed],
  ['cat <<< "hi"', ['cat'], allowed],
  ['ls > /tmp/x', ['ls'], forced('redirect-outside')],
  ['ls > ../x', ['ls'], forced('redirect-outside')],
  ['ls >> /home/u/.ssh/authorized_keys', ['ls'], forced('redirect-outside')],
  ['echo x > .git/hooks/pre-commit', ['echo x'], forced('redirect-outside')],
  ['echo x >> .git/config', ['echo x'], forced('redirect-outside')],
  ['ls >& /tmp/both', ['ls'], forced('redirect-outside')],
  ['cat <<EOF > /tmp/x\nhi\nEOF', ['cat'], forced('redirect-outside')],
  ['git push && ls > ../x', ['git push', 'ls'], forced('redirect-outside')],
  ['ls > ~/x', ['ls'], forced('redirect-not-literal')],
  ['ls > "$OUT"', ['ls'], forced('redirect-not-literal')],
  ['ls > out-*.txt', ['ls'], forced('redirect-not-literal')],
  ['cd sub && echo hi > ../out.txt', ['echo hi'], allowed],
  ['cd sub && echo hi > out.txt', ['echo hi'], allowed],
  ['cd sub; echo hi > ../out.txt', ['echo hi'], forced('redirect-outside')],
  ['cd sub || echo hi > ../out.txt', ['echo hi'], forced('redirect-outside')],
  ['cd sub | cat; echo hi > ../out.txt', ['echo hi', 'cat'], forced('redirect-outside')],
  ['cd sub & echo hi > ../out.txt', ['echo hi'], forced('redirect-outside')],
  ['! cd sub && echo hi > ../out.txt', ['echo hi'], forced('redirect-outside')],
  ['cd sub/deeper && echo hi > ../../out.txt', ['echo hi'], allowed],
  ['cd sub/deeper && echo hi > ../../../out.txt', ['echo hi'], forced('redirect-outside')],
]

describe('扩展登记的命令', () => {
  it.each(REGISTERED_ROWS)('%s', async (command, rules, expected) => {
    expect(await verdictOf(command, rules)).toEqual(expected)
  })
})

describe('bash 命令分类(纯函数,工作目录 /work,不碰磁盘)', () => {
  it.each(CLASS_ROWS)('类:%j(已放过 %j)', async (command, allowedClasses, expected) => {
    expect(await verdictOf(command, allowedClasses)).toEqual(expected)
  })

  it.each(FORCED_ROWS)('一律问、不给「以后不问」:%j(已放过 %j)', async (command, allowedClasses, expected) => {
    expect(await verdictOf(command, allowedClasses)).toEqual(expected)
  })

  it.each(CD_ROWS)('cd:%j(已放过 %j)', async (command, allowedClasses, expected) => {
    expect(await verdictOf(command, allowedClasses)).toEqual(expected)
  })

  it.each(REDIRECT_ROWS)('输出重定向:%j(已放过 %j)', async (command, allowedClasses, expected) => {
    expect(await verdictOf(command, allowedClasses)).toEqual(expected)
  })
})
