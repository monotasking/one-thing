/**
 * 内置扩展名册:一行一只。随产品发布的扩展都在这里登记,装载来源决定它们是 `builtin` 档(清单不能自报)。
 * 同一阶段上多只扩展的先后由各自清单的 `stages` 声明,名册序只是没声明时的缺省。
 *
 * 加一只扩展 = 建 `extensions/<id>/<id>-extension.ts` + 这里一行(`extension:drill` 断言别处零改动)。
 * S0-2 有了 `ExtensionDefinition` 类型后数组元素类型改成它;今天名册为空。
 */

export const BUILTIN_EXTENSIONS = [
] as const
