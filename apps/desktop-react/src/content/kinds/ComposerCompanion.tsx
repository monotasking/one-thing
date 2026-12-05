import s from './ComposerCompanion.module.css'

/**
 * **空会话舞台上那只角色**(输入框居中时,它抱着输入框的上沿)。
 *
 * ── 它是什么 ────────────────────────────────────────────────────────────
 * 应用标志(`resources/onething.png` / `public/favicon.svg`:一块深色圆角方 +
 * 一团奶油色的豆)被画成了一个会扶着输入框的角色。手按在输入框上沿,身体和头
 * 在它上方;`--kf-companion-bob` 让它只是轻轻点一下头,手不动 —— 所以它读起来
 * 像「扶着」而不是「飘着」。
 *
 * ── 为什么它是装饰件,不是宠物 ──────────────────────────────────────────
 * 宠物(`src/pets`)有台词、姿势、手势与自己的数据源;这一只**什么都不说、
 * 什么都不接**:`aria-hidden`,指针穿透。它只在「这条会话还没有消息」时出现,
 * 消息一出现就随输入框一起退场(显隐由 `.composerDock[data-composer-empty]`
 * 那一格属性驱动,见 `ChatLeaf.module.css`)。所以没有第二套空态判据长在这里。
 *
 * ── 三张状态表 ──────────────────────────────────────────────────────────
 * ① 生命周期:纯渲染,一个 hook 都没有;无订阅 / 无计时器 / 无副作用。
 * ② UI 生命状态:没有 loading / error / empty —— 它出现的那一格本身就是 empty。
 * ③ UI 交互状态:**没有**。整件 `pointer-events: none`,焦点永远落不到它上面;
 *    唯一的「动」是循环点头,动效档 none 与系统 reduced-motion 下都停住。
 * ──────────────────────────────────────────────────────────────────────
 */
export function ComposerCompanion() {
  return (
    <div className={s.layer} aria-hidden="true" data-composer-companion="" data-testid="composer-companion">
      <svg className={s.art} viewBox="0 0 180 170" focusable="false" aria-hidden="true">
        {/* 两只手按在输入框上沿:它们**不在**点头的那一组里。 */}
        <g className={s.arms}>
          <path className={s.arm} d="M46 104 C39 120 39 142 47 156" />
          <path className={s.arm} d="M134 104 C141 120 141 142 133 156" />
          <circle className={s.hand} cx="47" cy="157" r="11" />
          <circle className={s.hand} cx="133" cy="157" r="11" />
        </g>

        {/* 身体与头:标志那块圆角方 + 标志里那团豆。这一组才点头。 */}
        <g className={s.head} data-companion-head="">
          <rect className={s.body} x="26" y="8" width="128" height="108" rx="36" />
          <path
            className={s.face}
            d="M50 62 C50 40 63 27 90 27 C117 27 130 40 130 62 C130 84 117 96 90 96 C63 96 50 84 50 62 Z"
          />
          <ellipse className={s.eye} cx="76" cy="60" rx="4.6" ry="6.2" />
          <ellipse className={s.eye} cx="104" cy="60" rx="4.6" ry="6.2" />
          <path className={s.mouth} d="M82 74 Q90 81 98 74" />
          <ellipse className={s.blush} cx="62" cy="72" rx="6.5" ry="3.2" />
          <ellipse className={s.blush} cx="118" cy="72" rx="6.5" ry="3.2" />
          {/* 标志色只在领子这一格:它说的是「这是我们家的角色」,不是第二套主题色。 */}
          <rect className={s.collar} x="76" y="98" width="28" height="9" rx="4.5" />
        </g>
      </svg>
    </div>
  )
}
