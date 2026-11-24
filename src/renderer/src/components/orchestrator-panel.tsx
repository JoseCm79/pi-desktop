import { useEffect, useState } from 'react'
import { clsx } from 'clsx'
import type { OrchestratorAction } from '../../../shared/ipc-contracts'
import { parseCloopStatus, parseHerdrTabs, type CloopFigure, type HerdTab } from './orchestrator-figures'
import { poseLabel, TaskFigure } from './task-figure'

const ACTIONS: { id: OrchestratorAction; label: string }[] = [
  { id: 'cloop-status', label: 'Estado de cloop' },
  { id: 'cloop-tabs', label: 'Pestañas cloop' },
  { id: 'cloop-open', label: 'Abrir dashboard' },
  { id: 'cloop-stop', label: 'Parar cloop' },
  { id: 'herdr-tabs', label: 'Pestañas de Herdr' },
]

export function OrchestratorPanel(): React.JSX.Element {
  const [output, setOutput] = useState('Elige una acción. Se ejecuta en el proyecto abierto.')
  const [busy, setBusy] = useState<OrchestratorAction | null>(null)
  const [phase, setPhase] = useState<string | null>(null)
  const [tasks, setTasks] = useState<CloopFigure[]>([])
  const [tabs, setTabs] = useState<HerdTab[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [emptyNote, setEmptyNote] = useState('Leyendo el run de cloop…')

  const run = async (action: OrchestratorAction): Promise<string> => {
    setBusy(action)
    try {
      const result = await window.piDesktop.orchestrator.run(action)
      setOutput(result.output)
      return result.output
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setOutput(message)
      return message
    } finally {
      setBusy(null)
    }
  }

  const applyStatus = (text: string): void => {
    const parsed = parseCloopStatus(text)
    setPhase(parsed.phase)
    setTasks(parsed.tasks)
    setSelectedId((current) => current && parsed.tasks.some((task) => task.id === current) ? current : parsed.tasks[0]?.id ?? null)
    setEmptyNote(parsed.tasks.length ? '' : text)
  }

  const loadHerd = async (): Promise<void> => {
    const statusText = await run('cloop-status')
    applyStatus(statusText)
    const tabText = await run('herdr-tabs')
    setTabs(parseHerdrTabs(tabText))
  }

  useEffect(() => {
    void loadHerd()
  }, [])

  const selected = tasks.find((task) => task.id === selectedId) ?? null

  return (
    <section className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden p-4">
      <header>
        <h1 className="text-base font-semibold text-primary">Cloop y Herdr</h1>
        <p className="text-xs text-muted">Cada task es un muñeco. La pose es el estado.</p>
      </header>
      <div className="flex flex-wrap gap-2">
        {ACTIONS.map((action) => (
          <button
            key={action.id}
            type="button"
            disabled={busy !== null}
            onClick={() => void run(action.id).then((text) => {
              if (action.id === 'cloop-status') applyStatus(text)
              if (action.id === 'herdr-tabs') setTabs(parseHerdrTabs(text))
              if (action.id === 'cloop-tabs') {
                const parsed = parseHerdrTabs(text)
                if (parsed.length > 0) setTabs(parsed)
              }
            })}
            className="rounded-md border border-border bg-surface px-3 py-1.5 text-xs text-primary hover:bg-surface-hover disabled:opacity-50"
          >
            {busy === action.id ? 'Ejecutando…' : action.label}
          </button>
        ))}
      </div>

      <div className="rounded-xl border border-border bg-surface px-3 pt-3">
        <div className="mb-1 flex items-baseline justify-between gap-3">
          <strong className="text-sm text-primary">Cloop</strong>
          <span className="font-jetbrains text-[11px] text-dim">{phase ? `fase ${phase}` : 'sin fase'}</span>
        </div>
        {tasks.length === 0 ? (
          <p className="px-1 pb-3 text-sm text-muted">{emptyNote}</p>
        ) : (
          <>
            <div className="flex flex-wrap items-end justify-start gap-1 border-b border-border">
              {tasks.map((task) => (
                <button
                  key={task.id}
                  type="button"
                  aria-pressed={task.id === selectedId}
                  onClick={() => setSelectedId(task.id)}
                  className={clsx(
                    'w-[104px] rounded-lg px-1 pt-1 text-center',
                    task.id === selectedId && 'bg-highlight',
                  )}
                >
                  <span className="flex h-[84px] items-end justify-center">
                    <TaskFigure pose={task.pose} />
                  </span>
                  <span className={clsx(
                    'mt-1 block truncate text-[13px]',
                    task.pose === 'work' && 'text-accent-fg',
                    task.pose === 'done' && 'text-success',
                    task.pose === 'block' && 'text-warning',
                    task.pose === 'wait' && 'text-secondary',
                  )}>{task.id}</span>
                  <span className="mb-2 block text-[11px] text-dim">{poseLabel(task.pose)}</span>
                </button>
              ))}
            </div>
            {selected && (
              <p className="px-1 py-3 text-sm text-secondary">
                <span className="text-accent-fg">{selected.agent}</span>
                {' · '}
                {poseLabel(selected.pose)}
                {' · '}
                {selected.step}
                {selected.difficulty ? ` · ${selected.difficulty}` : ''}
              </p>
            )}
          </>
        )}
      </div>

      <div>
        <h2 className="mb-2 text-sm font-medium text-primary">Herdr</h2>
        {tabs.length === 0 ? (
          <p className="text-sm text-muted">No hay pestañas cloop en Herdr.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2 xl:grid-cols-4">
            {tabs.map((tab) => (
              <article
                key={tab.id}
                className={clsx(
                  'rounded-xl border bg-card px-2 pb-2 pt-2 text-center',
                  tab.focused ? 'border-accent-fg' : 'border-border',
                )}
              >
                <p className="font-jetbrains text-[11px] text-dim">cloop · {tab.label}</p>
                <div className="flex justify-center">
                  <TaskFigure pose={tab.pose} />
                </div>
                <p className="text-[13px] text-secondary">{poseLabel(tab.pose)}</p>
              </article>
            ))}
          </div>
        )}
      </div>

      <pre className="min-h-0 flex-1 overflow-auto rounded-md border border-border bg-app p-3 font-jetbrains text-[13px] leading-relaxed whitespace-pre-wrap text-secondary">
        {output}
      </pre>
    </section>
  )
}
