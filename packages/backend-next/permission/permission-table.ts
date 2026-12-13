import path from 'node:path'

export interface PermissionMachine {
  readonly home: string
  readonly platform: NodeJS.Platform
  readonly storePath: string
}

export interface PermissionTableInput extends PermissionMachine {
  readonly workdir: string | null
  readonly alwaysReadable: readonly string[]
  readonly workdirHasGitDir: boolean
  readonly worktreeGitDirs: readonly string[]
}

export interface PermissionTable {
  readonly alwaysReadable: readonly string[]
  readonly sensitive: readonly string[]
  readonly sensitiveNamePrefixes: readonly string[]
  readonly writable: readonly string[]
  readonly writeProtected: readonly string[]
}

const SENSITIVE_IN_HOME: readonly string[] = [
  '.ssh', '.gnupg', '.aws', '.azure', '.config/gcloud', '.kube', '.docker/config.json', '.netrc', '.git-credentials',
]

const SENSITIVE_IN_HOME_BY_PLATFORM: Readonly<Partial<Record<NodeJS.Platform, readonly string[]>>> = {
  darwin: [
    'Library/Keychains',
    'Library/Application Support/Google/Chrome',
    'Library/Application Support/Microsoft Edge',
    'Library/Application Support/Arc',
    'Library/Application Support/Firefox',
    'Library/Safari',
    'Library/Containers/com.apple.Safari',
    'Library/Cookies',
    'Library/Messages',
    'Library/Mail',
  ],
  linux: ['.config/google-chrome', '.config/chromium', '.config/microsoft-edge', '.mozilla', '.local/share/keyrings'],
}

const STORE_NAME_PREFIX_IN_HOME = '.onething'

const WRITE_PROTECTED_IN_GIT_DIR: readonly string[] = ['hooks', 'config', 'config.worktree']

export function permissionTable(input: PermissionTableInput): PermissionTable {
  const inHome = (relative: string): string => path.join(input.home, relative)
  const gitDirs = [...(input.workdir === null || !input.workdirHasGitDir ? [] : [path.join(input.workdir, '.git')]), ...input.worktreeGitDirs]
  return {
    alwaysReadable: input.alwaysReadable,
    sensitive: [...SENSITIVE_IN_HOME, ...(SENSITIVE_IN_HOME_BY_PLATFORM[input.platform] ?? [])].map(inHome).concat(input.storePath),
    sensitiveNamePrefixes: [inHome(STORE_NAME_PREFIX_IN_HOME)],
    writable: input.workdir === null ? [] : [input.workdir],
    writeProtected: gitDirs.flatMap((dir) => WRITE_PROTECTED_IN_GIT_DIR.map((name) => path.join(dir, name))),
  }
}

export function canRead(table: PermissionTable, realPath: string): boolean {
  return table.alwaysReadable.some((region) => isWithin(realPath, region)) || !isSensitive(table, realPath)
}

function isSensitive(table: PermissionTable, realPath: string): boolean {
  return table.sensitive.some((region) => isWithin(realPath, region)) || table.sensitiveNamePrefixes.some((prefix) => realPath.startsWith(prefix))
}

export function canWrite(table: PermissionTable, realPath: string): boolean {
  return !isSensitive(table, realPath) && table.writable.some((region) => isWithin(realPath, region)) && !table.writeProtected.some((region) => isWithin(realPath, region))
}

export function isWithin(file: string, region: string): boolean {
  const relative = path.relative(region, file)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}
