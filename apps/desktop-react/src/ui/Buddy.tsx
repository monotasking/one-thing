import { useEffect, useRef } from 'react'
import { currentMotionTier } from '../components/motion'
import { buddyPose, type BuddyMood } from './buddy-pose'
import s from './Buddy.module.css'

export function Buddy({ mood = 'look', still = false }: { mood?: BuddyMood; still?: boolean }) {
  const ringRef = useRef<SVGPathElement>(null)
  const leftRef = useRef<SVGEllipseElement>(null)
  const rightRef = useRef<SVGEllipseElement>(null)

  useEffect(() => {
    if (still || currentMotionTier() === 'none') return
    let frame = 0
    const step = (now: number) => {
      const pose = buddyPose(now / 1000, mood)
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
      <path ref={ringRef} d={rest.ring} />
      <ellipse ref={leftRef} cx={rest.eyes[0]} cy={rest.eyeY} rx="3.6" ry={rest.eyeHeight} />
      <ellipse ref={rightRef} cx={rest.eyes[1]} cy={rest.eyeY} rx="3.6" ry={rest.eyeHeight} />
    </svg>
  )
}
