#!/usr/bin/env node
/**
 * 编 onething 自带的电脑操控驱动 `onething-computer`(Swift,源码在 packages/backend-next/extensions/computer/native),
 * 放到 backend-next.cjs 旁边。驱动运行时按 `import.meta.url` 往自己旁边找它;`dist-electron/**` 整个解包在 asar 外,
 * electron-builder 会用 onething 的证书签它,系统权限就记在 onething 名下。
 *
 * 不是 macOS、或机器上没有 Swift(没装 Xcode 命令行工具)时跳过并说一句,桌面照样构建:驱动检测时答「这个版本没带」,
 * auto 退到下一家。先试双架构(arm64 + x86_64,要完整的 Xcode),不行再编本机架构。
 * `ONETHING_SKIP_COMPUTER_HELPER=1` 时不编。
 */
import { spawnSync } from 'node:child_process'
import { chmod, copyFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const COMPUTER_HELPER_NAME = 'onething-computer'
export const COMPUTER_HELPER_PACKAGE = 'packages/backend-next/extensions/computer/native'

const UNIVERSAL = ['--arch', 'arm64', '--arch', 'x86_64']

function swift(args, cwd) {
  return spawnSync('swift', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

/** 编一次;成功答产物所在目录。 */
function compile(packageDir, archArgs) {
  const built = swift(['build', '-c', 'release', ...archArgs, '--package-path', packageDir], packageDir)
  if (built.status !== 0) return { ok: false, output: `${built.stdout ?? ''}${built.stderr ?? ''}`.trim() }
  const bin = swift(['build', '-c', 'release', ...archArgs, '--package-path', packageDir, '--show-bin-path'], packageDir)
  if (bin.status !== 0) return { ok: false, output: `${bin.stdout ?? ''}${bin.stderr ?? ''}`.trim() }
  return { ok: true, binDir: bin.stdout.trim().split('\n').at(-1) }
}

export async function buildComputerHelper({ outdir, repoRoot, env = process.env, platform = process.platform, log = console }) {
  if (platform !== 'darwin') return { built: false, reason: 'not-macos' }
  if (env.ONETHING_SKIP_COMPUTER_HELPER === '1') return { built: false, reason: 'skipped' }
  const version = swift(['--version'])
  if (version.error !== undefined || version.status !== 0) {
    log.warn(`[computer-helper] 没找到 swift(装 Xcode 命令行工具:xcode-select --install),这一次不带 onething 自带的电脑操控驱动`)
    return { built: false, reason: 'no-swift' }
  }
  const packageDir = path.join(repoRoot, COMPUTER_HELPER_PACKAGE)
  let result = compile(packageDir, UNIVERSAL)
  let arch = 'universal'
  if (!result.ok) {
    log.warn('[computer-helper] 双架构编译不成(多半只有命令行工具、没有完整的 Xcode),改编本机架构')
    result = compile(packageDir, [])
    arch = process.arch
  }
  if (!result.ok) {
    log.warn(`[computer-helper] 编译失败,这一次不带 onething 自带的电脑操控驱动:\n${result.output.slice(-2000)}`)
    return { built: false, reason: 'compile-failed' }
  }
  await mkdir(outdir, { recursive: true })
  const target = path.join(outdir, COMPUTER_HELPER_NAME)
  await copyFile(path.join(result.binDir, COMPUTER_HELPER_NAME), target)
  await chmod(target, 0o755)
  log.log(`[computer-helper] ${COMPUTER_HELPER_NAME}(${arch})→ ${path.relative(repoRoot, target)}`)
  return { built: true, path: target, arch, binDir: result.binDir }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  const outdirFlag = process.argv.find((arg) => arg.startsWith('--outdir='))
  const outdir = outdirFlag ? path.resolve(outdirFlag.slice('--outdir='.length)) : path.join(appRoot, 'dist-electron')
  const result = await buildComputerHelper({ outdir, repoRoot: path.resolve(appRoot, '..', '..') })
  if (!result.built && result.reason === 'compile-failed') process.exit(1)
}
