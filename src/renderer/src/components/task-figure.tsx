import { clsx } from 'clsx'
import type { TaskPose } from './orchestrator-figures'

const POSE_LABEL = {
  wait: 'en cola',
  work: 'trabajando',
  done: 'listo',
  block: 'bloqueado',
} as const satisfies Record<TaskPose, string>

export function poseLabel(pose: TaskPose): string {
  return POSE_LABEL[pose]
}

function arms(pose: TaskPose): React.JSX.Element {
  if (pose === 'work') return <path d="M16 34 v16 M32 32 l8 -12" fill="none" />
  if (pose === 'done') return <path d="M16 36 l-8 8 M32 36 l8 8" fill="none" />
  if (pose === 'block') return <path d="M18 38 l12 8 M30 38 l-12 8" fill="none" />
  return <path d="M16 34 v16 M32 34 v16" fill="none" />
}

export function TaskFigure({ pose }: { pose: TaskPose }): React.JSX.Element {
  return (
    <svg
      viewBox="0 0 48 78"
      aria-hidden="true"
      fill="var(--color-card)"
      stroke="currentColor"
      strokeWidth="2.4"
      strokeLinecap="round"
      className={clsx(
        'h-[78px] w-12 overflow-visible',
        pose === 'work' && 'task-bob text-accent-fg',
        pose === 'done' && 'text-success',
        pose === 'block' && 'text-warning',
        pose === 'wait' && 'text-faint opacity-60',
      )}
    >
      <circle cx="24" cy="12" r="7" />
      <rect x="16" y="24" width="16" height="22" rx="6" />
      {arms(pose)}
      <path d="M20 46 v18 M28 46 v18" fill="none" />
    </svg>
  )
}
