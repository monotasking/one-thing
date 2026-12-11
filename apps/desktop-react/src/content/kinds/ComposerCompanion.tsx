import s from './ComposerCompanion.module.css'

export function ComposerCompanion() {
  return (
    <div className={s.layer} aria-hidden="true" data-composer-companion="" data-testid="composer-companion">
      <svg className={s.art} viewBox="0 0 180 170" focusable="false" aria-hidden="true">
        
        <g className={s.arms}>
          <path className={s.arm} d="M46 104 C39 120 39 142 47 156" />
          <path className={s.arm} d="M134 104 C141 120 141 142 133 156" />
          <circle className={s.hand} cx="47" cy="157" r="11" />
          <circle className={s.hand} cx="133" cy="157" r="11" />
        </g>

        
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
          
          <rect className={s.collar} x="76" y="98" width="28" height="9" rx="4.5" />
        </g>
      </svg>
    </div>
  )
}
