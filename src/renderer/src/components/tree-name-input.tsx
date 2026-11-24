import { useEffect, useRef, useState } from 'react'

export type TreeNameInputProps = {
  initial: string
  selectEnd: number
  label: string
  onCommit: (value: string) => void
  onCancel: () => void
}

/** Inline rename field for a file-tree row (Enter confirms, Escape cancels). */
export function TreeNameInput({ initial, selectEnd, label, onCommit, onCancel }: TreeNameInputProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [value, setValue] = useState(initial)

  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    input.setSelectionRange(0, selectEnd)
  }, [initial, selectEnd])

  return (
    <input
      ref={inputRef}
      type="text"
      value={value}
      aria-label={label}
      className="min-w-0 flex-1 rounded border border-accent bg-surface px-1 py-0 text-xs text-primary outline-none"
      onChange={(event) => setValue(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          onCommit(value.trim())
        } else if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          onCancel()
        }
      }}
    />
  )
}