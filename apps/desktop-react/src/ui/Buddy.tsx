import { useEffect, useRef } from 'react'
import { currentMotionTier } from '../components/motion'
import { buddyPose, isResting, RESTING_EYES, type BuddyMood } from './buddy-pose'
import s from './Buddy.module.css'

export function Buddy({ mood = 'look', still = false }: { mood?: BuddyMood; still?: boolean }) {
  const bodyRef = useRef<SVGGElement>(null)
  const ringRef = useRef<SVGPathElement>(null)
  const leftRef = useRef<SVGEllipseElement>(null)
  const rightRef = useRef<SVGEllipseElement>(null)

  useEffect(() => {
    if (still || isResting(mood) || currentMotionTier() === 'none') return
    let frame = 0
    const step = (now: number) => {
      const pose = buddyPose(now / 1000, mood)
      bodyRef.current?.setAttribute('transform', `translate(0 ${(-pose.lift).toFixed(2)})`)
      ringRef.current?.setAttribute('d', pose.ring)
      for (const [eye, x] of [[leftRef.current, pose.eyes[0]], [rightRef.current, pose.eyes[1]]] as const) {
        eye?.setAttribute('cx', x.toFixed(2))
        eye?.setAttribute('cy', pose.eyeY.toFixed(2))
        eye?.setAttribute('ry', pose.eyeHeight.toFixed(2))
      }
      frame = requestAnimationFrame(step)
    }
    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [mood, still])

  const rest = buddyPose(0, mood)
  return (
    <svg className={s.buddy} viewBox="0 0 64 64" aria-hidden="true" data-buddy={mood}>
      <g key={mood} ref={bodyRef} className={s.body}>
        <path ref={ringRef} className={s.ring} d={rest.ring} />
        {isResting(mood) ? (
          <path className={s.eyes} d={RESTING_EYES[mood]} />
        ) : (
          <>
            <ellipse ref={leftRef} cx={rest.eyes[0]} cy={rest.eyeY} rx="3.6" ry={rest.eyeHeight} />
            <ellipse ref={rightRef} cx={rest.eyes[1]} cy={rest.eyeY} rx="3.6" ry={rest.eyeHeight} />
          </>
        )}
      </g>
    </svg>
  )
}
