import type { IconPack } from '../icon-pack'
import { FILE_TYPE_ICON_SLOTS } from './file-types'
import { LANGUAGE_ICON_SLOTS } from './languages'

/**
 * 壳自带的默认包,三张表拼起来:
 *
 *  · **官方语言 logo** —— Devicon(`languages.ts`),`file.brand.<brand>`;
 *  · **常见文件类型** —— Material Icon Theme(`file-types.ts`),`file.ext.<ext>`
 *    与 `file.name.<name>`,xlsx / docx / pdf / 图片 / 视频 / 压缩包各认各的脸;
 *  · **目录与链接 / 兜底** —— `lucide-react`(本文件不覆盖,`FileGlyphMark` 落回
 *    `data/file-icons.ts` 交出来的那一枚)。
 *
 * 它仍然以「一个包」的身份存在,是为了给 `icons.active` 一个缺省 id(`builtin`),
 * 也让设置里的 `icons.pack` 有一个可回退的值。第三方包可以只覆盖其中几个槽位,
 * 缺的照旧落回这里、再落回 lucide。
 */
export const ONETHING_ICON_PACK: IconPack = {
  id: 'builtin',
  name: 'Onething',
  slots: {
    ...FILE_TYPE_ICON_SLOTS,
    ...LANGUAGE_ICON_SLOTS,
  },
}
