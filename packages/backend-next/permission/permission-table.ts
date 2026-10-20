import path from 'node:path'

export interface PermissionMachine {
  readonly home: string
  readonly platform: NodeJS.Platform
  readonly storePath: string
  readonly tmpdir: string
}

export interface PermissionTableInput extends PermissionMachine {
  readonly sessionId: string
  readonly workdir: string | null
  readonly worktreeGitDirs: readonly string[]
}

export interface PermissionTable {
  readonly sensitive: readonly string[]
  readonly sensitiveNamePrefixes: readonly string[]
  readonly writable: readonly string[]
}

export const SESSION_TEMP_ROOT_NAME = 'onething-sandbox'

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

const TOOL_CACHES_IN_HOME: readonly string[] = ['.npm', '.bun/install/cache', '.cache', 'Library/Caches', '.cargo/registry', 'go/pkg/mod']

export function permissionTable(input: PermissionTableInput): PermissionTable {
  const inHome = (relative: string): string => path.join(input.home, relative)
  return {
    sensitive: [...SENSITIVE_IN_HOME, ...(SENSITIVE_IN_HOME_BY_PLATFORM[input.platform] ?? [])].map(inHome).concat(input.storePath),
    sensitiveNamePrefixes: [inHome(STORE_NAME_PREFIX_IN_HOME)],
    writable: [
      ...(input.workdir === null ? [] : [input.workdir]),
      sessionTempDir(input.tmpdir, input.sessionId),
      ...TOOL_CACHES_IN_HOME.map(inHome),
      ...input.worktreeGitDirs,
    ],
  }
}

export function sessionTempDir(tmpdir: string, sessionId: string): string {
  return path.join(tmpdir, SESSION_TEMP_ROOT_NAME, sessionId)
}

export function canRead(table: PermissionTable, realPath: string): boolean {
  return !table.sensitive.some((region) => isWithin(realPath, region)) && !table.sensitiveNamePrefixes.some((prefix) => realPath.startsWith(prefix))
}

export function canWrite(table: PermissionTable, realPath: string): boolean {
  return canRead(table, realPath) && table.writable.some((region) => isWithin(realPath, region))
}

function isWithin(file: string, region: string): boolean {
  const relative = path.relative(region, file)
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}
