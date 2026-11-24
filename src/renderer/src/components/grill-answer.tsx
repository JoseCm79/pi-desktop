import React, { useEffect } from 'react'
import { useAppStore } from '../store'

export function GrillAnswer(): React.JSX.Element | null {
  const content = useAppStore((state) => state.grillDeskContent)
  const question = useAppStore((state) => state.grillDeskQuestion)
  const refresh = useAppStore((state) => state.refreshGrillDeskQuestion)
  const answer = useAppStore((state) => state.answerGrillDeskOption)

  useEffect(() => {
    if (!content) return
    void refresh()
    const timer = setInterval(() => {
      void refresh()
    }, 2000)
    return () => clearInterval(timer)
  }, [content, refresh])

  if (!content || !question || question.options.length === 0) return null

  return (
    <div className="mb-3 rounded-md border border-border-strong bg-card px-4 py-3 shadow-lg shadow-black/20">
      <p className="text-xs font-medium uppercase tracking-wide text-secondary">{question.section}</p>
      <p className="mt-1 text-sm font-medium text-primary">{question.question}</p>
      {question.context ? <p className="mt-2 text-sm text-secondary">{question.context}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {question.options.map((option) => (
          <button
            key={option.value}
            type="button"
            className="rounded-md border border-border-strong bg-elevated px-3 py-1.5 text-sm text-primary transition-colors hover:bg-accent/20"
            onClick={() => {
              void answer(option.value)
            }}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}