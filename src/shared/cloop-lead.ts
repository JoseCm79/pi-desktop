/** A leading `cloop` command: an idea to grill, or a bare command with nothing after it. */
export type CloopLead = { idea: string } | { error: 'empty' }

/**
 * `cloop` only counts at the start of the text.
 * `cloop arregla el login` is an idea. `cloop` alone is empty. `luego cloop` is not a command.
 */
export function parseCloopLead(text: string): CloopLead | null {
  const trimmed = text.trim()
  if (!trimmed.startsWith('cloop')) return null
  const rest = trimmed.slice('cloop'.length)
  if (rest.length > 0 && !/^\s/.test(rest)) return null
  const idea = rest.trim()
  if (!idea) return { error: 'empty' }
  return { idea }
}
