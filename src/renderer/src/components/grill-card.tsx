import React, { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { clsx } from 'clsx'
import type { GrillTurn } from '../../../shared/grill-turn'

export type GrillWrittenArtifacts = {
  specPath: string
  verifierPath: string
}

export function GrillBar({
  ideaOpen,
  idea,
  busy,
  onToggle,
  onIdeaChange,
  onSubmitIdea,
}: {
  ideaOpen: boolean
  idea: string
  busy: boolean
  onToggle: () => void
  onIdeaChange: (value: string) => void
  onSubmitIdea: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div className="mb-2 space-y-2">
      <button
        type="button"
        onClick={onToggle}
        disabled={busy}
        className="rounded-md border border-border-strong px-3 py-1.5 text-xs font-medium text-secondary hover:border-border-strong-hover hover:text-primary disabled:opacity-50"
      >
        {t('grill.ask')}
      </button>
      {ideaOpen ? (
        <div className="rounded-lg border border-border-strong bg-surface/80 p-3">
          <textarea
            value={idea}
            onChange={(event) => onIdeaChange(event.target.value)}
            placeholder={t('grill.idea')}
            rows={3}
            className="w-full resize-none rounded-md border border-border bg-card px-3 py-2 text-sm text-primary placeholder:text-dim focus:border-focus focus:outline-none"
          />
          <button
            type="button"
            disabled={busy || !idea.trim()}
            onClick={onSubmitIdea}
            className="mt-2 rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover disabled:opacity-50"
          >
            {t('grill.ask')}
          </button>
        </div>
      ) : null}
    </div>
  )
}

export function GrillCard({
  turn,
  busy,
  onSelectOption,
  onConfirm: _onConfirm,
  onAnother,
}: {
  turn: GrillTurn
  busy: boolean
  onSelectOption: (optionId: string) => void
  onConfirm: () => void
  onAnother: () => void
}): React.JSX.Element {
  void _onConfirm
  const { t } = useTranslation()
  const [written, setWritten] = useState<GrillWrittenArtifacts | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [confirmError, setConfirmError] = useState<string | null>(null)

  const writeGrillArtifacts = useCallback(async () => {
    setConfirming(true)
    setConfirmError(null)
    try {
      const result = (await window.piDesktop.grill.confirm()) as GrillWrittenArtifacts
      if (
        !result ||
        typeof result !== 'object' ||
        typeof result.specPath !== 'string' ||
        typeof result.verifierPath !== 'string'
      ) {
        throw new Error(t('grill.invalid'))
      }
      setWritten({ specPath: result.specPath, verifierPath: result.verifierPath })
    } catch (error) {
      const message = error instanceof Error ? error.message : t('grill.invalid')
      setConfirmError(message)
    } finally {
      setConfirming(false)
    }
  }, [t])

  const confirmBusy = busy || confirming

  if (turn.type === 'confirm') {
    if (written) {
      return (
        <motionCard>
          <header className="text-xs font-medium uppercase tracking-wide text-muted">{t('grill.confirm')}</header>
          <ul className="mt-3 space-y-1 font-mono text-xs text-primary">
            <li>{written.specPath}</li>
            <li>{written.verifierPath}</li>
          </ul>
          <p className="mt-3 text-xs text-dim">Cloop no se ha iniciado.</p>
        </motionCard>
      )
    }
    return (
      <motionCard>
        <header className="text-xs font-medium uppercase tracking-wide text-muted">{t('grill.ask')}</header>
        <p className="mt-3 whitespace-pre-wrap text-sm text-primary">{turn.summary}</p>
        {confirmError ? <p className="mt-2 text-xs text-red-400">{confirmError}</p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          <GrillActionButton onClick={() => void writeGrillArtifacts()} disabled={confirmBusy} primary>
            {t('grill.confirm')}
          </GrillActionButton>
          <GrillActionButton onClick={onAnother} disabled={confirmBusy}>
            {t('grill.another')}
          </GrillActionButton>
        </div>
      </motionCard>
    )
  }

  return (
    <motionCard>
      {turn.section ? <div className="text-xs font-medium uppercase tracking-wide text-muted">{turn.section}</div> : null}
      <h3 className="mt-1 text-sm font-semibold text-primary">{turn.question}</h3>
      {turn.context ? <p className="mt-2 text-xs text-dim">{turn.context}</p> : null}
      <div className="mt-4 flex flex-col gap-2">
        {turn.options.map((option) => (
          <button
            key={option.id}
            type="button"
            disabled={busy}
            onClick={() => onSelectOption(option.id)}
            className={clsx(
              'flex items-center justify-between gap-2 rounded-md border border-border-strong px-3 py-2 text-left text-sm text-primary transition-colors',
              'hover:border-accent hover:bg-elevated disabled:opacity-50',
            )}
          >
            <span>{option.label}</span>
            {option.recommended ? (
              <span className="shrink-0 text-xs font-medium text-accent">{t('grill.recommended')}</span>
            ) : null}
          </button>
        ))}
      </div>
    </motionCard>
  )
}

function motionCard({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div className="my-3 rounded-lg border border-border-strong bg-surface/70 p-4 shadow-sm shadow-black/10">{children}</div>
  )
}

function GrillActionButton({
  children,
  onClick,
  disabled,
  primary,
}: {
  children: React.ReactNode
  onClick: () => void
  disabled?: boolean
  primary?: boolean
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={clsx(
        'rounded-md border px-3 py-1.5 text-xs font-medium disabled:opacity-50',
        primary
          ? 'border-accent bg-accent text-white hover:bg-accent-hover'
          : 'border-border-strong text-secondary hover:border-border-strong-hover hover:text-primary',
      )}
    >
      {children}
    </button>
  )
}