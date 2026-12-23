import type { ContentRef } from '../../workbench/kinds'

export const GIT_KIND = 'git'

export const gitRef = (workdir: string): ContentRef => ({ kind: GIT_KIND, key: workdir })
