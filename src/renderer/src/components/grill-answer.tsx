import React, { useEffect, useState } from 'react'
import { Bot } from 'lucide-react'
import { clsx } from 'clsx'
import type { GrillDeskForm } from '../../../shared/ipc-contracts'
import { grillFormShouldShow } from '../../../shared/grill-desk-state'
import { useAppStore } from '../store'

/** Grill interview as a normal assistant message. Choices stay local until Enviar. */
export function GrillFormMessage(): React.JSX.Element | null {
  const grillDeskContent = useAppStore((state) => state.grillDeskContent)
  const sessionLoading = useAppStore((state) => state.sessionLoading)
  const [form, setForm] = useState<GrillDeskForm | null>(null)
  const [choices, setChoices] = useState<Record<string, string>>({})
  const [dismissedIds, setDismissedIds] = useState<string[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!grillDeskContent) {
      setForm(null)
      return
    }
    const idea = grillDeskContent
    let cancelled = false
    const load = () => {
      void window.piDesktop.grill
        .form(idea)
        .then((next) => {
          if (cancelled) return
          setForm(next)
          setChoices((current) => {
            const seeded = { ...current }
            for (const question of next?.questions ?? []) {
              if (question.selectedValue && seeded[question.id] == null) seeded[question.id] = question.selectedValue
            }
            return seeded
          })
        })
        .catch(() => {
          if (!cancelled) setForm(null)
        })
    }
    load()
    const timer = window.setInterval(load, 2000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [grillDeskContent, sessionLoading])

  const openQuestions = (form?.questions ?? []).filter(
    (question) => question.status === 'current' || question.status === 'pending',
  )
  const openIds = openQuestions.map((question) => question.id)

  useEffect(() => {
    setDismissedIds(null)
  }, [form?.content])

  if (!form || !grillFormShouldShow(openIds, dismissedIds)) return null

  const complete = openQuestions.every((question) => choices[question.id])

  return (
    <GrillShell>
      <form
        className="space-y-6"
        onSubmit={(event) => {
          event.preventDefault()
          if (!complete || busy) return
          setBusy(true)
          setError(null)
          void window.piDesktop.grill
            .submit({
              content: form.content,
              answers: openQuestions.map((question) => ({
                questionId: question.id,
                optionValue: choices[question.id]!,
              })),
            })
            .then(() => setDismissedIds(openQuestions.map((question) => question.id)))
            .catch((err: unknown) => {
              setError(err instanceof Error ? err.message : 'No se pudieron enviar las respuestas.')
            })
            .finally(() => setBusy(false))
        }}
      >
        {openQuestions.map((question) => {
          return (
          <fieldset key={question.id} className="min-w-0">
            <p className="text-xs uppercase tracking-wide text-accent">{question.section}</p>
            <legend className="mt-2 text-[22px] font-semibold leading-snug text-primary">{question.question}</legend>
            {question.context ? <p className="mt-3 text-[15px] leading-relaxed text-secondary">{question.context}</p> : null}
            <div className="mt-4 space-y-3">
              {question.options.map((option) => {
                const selected = choices[question.id] === option.value
                return (
                  <label
                    key={option.value}
                    className={clsx(
                      'flex items-start gap-3 rounded-[10px] border bg-card px-3 py-3 text-sm',
                      'cursor-pointer',
                      selected ? 'border-accent' : 'border-border-strong',
                    )}
                  >
                    <input
                      type="radio"
                      className="mt-1 h-[18px] w-[18px] shrink-0 accent-accent"
                      name={question.id}
                      value={option.value}
                      checked={selected}
                      onChange={() => {
                        setError(null)
                        setChoices((current) => ({ ...current, [question.id]: option.value }))
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block font-semibold text-primary">
                        {option.label}
                        {option.recommended ? <span className="font-medium text-warning"> · recomendada</span> : null}
                      </span>
                      {option.description ? <span className="mt-1 block text-secondary">{option.description}</span> : null}
                    </span>
                  </label>
                )
              })}
            </div>
          </fieldset>
          )
        })}
        {error ? <p className="text-sm text-error">{error}</p> : null}
        {openQuestions.length > 0 ? (
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-accent px-4 py-3 text-[15px] font-semibold text-[#1c1f24] disabled:opacity-40"
            onClick={() => {
              if (!complete) setError('Elige una opción.')
            }}
          >
            {busy ? 'Enviando…' : 'Enviar respuestas'}
          </button>
        </div>
        ) : null}
      </form>
    </GrillShell>
  )
}

function GrillShell({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="mb-2 max-h-[40vh] overflow-y-auto rounded-xl border border-border-strong bg-chat-column px-3 py-3">
      <div className="mb-2 flex items-center gap-2 text-sm text-dim">
        <Bot size={14} className="text-muted" />
        Grill
      </div>
      {children}
    </div>
  )
}
