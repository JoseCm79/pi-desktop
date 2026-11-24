export type TaskPose = 'wait' | 'work' | 'done' | 'block'

export interface CloopFigure {
  id: string
  difficulty: string
  score: string
  step: string
  status: string
  agent: string
  pose: TaskPose
}

export interface HerdTab {
  id: string
  label: string
  status: string
  pose: TaskPose
  focused: boolean
}

const WORK = new Set(['running', 'working', 'active', 'busy'])
const DONE = new Set(['done', 'ok', 'complete', 'completed', 'success'])
const WAIT = new Set(['idle', 'queued', 'pending', 'waiting', 'ready'])
const BLOCK = new Set(['blocked', 'failed', 'error', 'escalated', 'stopped'])

export function poseForStatus(status: string): TaskPose {
  const key = status.trim().toLowerCase()
  if (WORK.has(key)) return 'work'
  if (DONE.has(key)) return 'done'
  if (BLOCK.has(key)) return 'block'
  if (WAIT.has(key)) return 'wait'
  return 'wait'
}

export function parseCloopStatus(text: string): { phase: string | null; tasks: CloopFigure[] } {
  const phase = text.match(/^Fase:\s*(.+)$/m)?.[1]?.trim() ?? null
  const tasks: CloopFigure[] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim().startsWith('|')) continue
    const cells = line.split('|').slice(1, -1).map((cell) => cell.trim())
    if (cells.length < 6) continue
    if (cells[0] === 'Tarea' || cells.every((cell) => /^:?-+:?$/.test(cell))) continue
    const [id, difficulty, score, step, status, agent] = cells
    if (!id) continue
    tasks.push({ id, difficulty, score, step, status, agent, pose: poseForStatus(status) })
  }
  return { phase, tasks }
}

interface HerdrTabJson {
  tab_id?: string
  label?: string
  agent_status?: string
  focused?: boolean
}

function herdTab(tab: HerdrTabJson, index: number): HerdTab | null {
  if (typeof tab.label !== 'string' || !tab.label.startsWith('cloop')) return null
  const status = tab.agent_status || 'idle'
  return {
    id: tab.tab_id || `tab-${index}`,
    label: tab.label.replace(/^cloop·/, ''),
    status,
    pose: poseForStatus(status),
    focused: Boolean(tab.focused),
  }
}

export function parseHerdrTabs(text: string): HerdTab[] {
  const start = text.indexOf('{')
  if (start >= 0) {
    try {
      const json = JSON.parse(text.slice(start)) as { result?: { tabs?: HerdrTabJson[] }; tabs?: HerdrTabJson[] }
      const tabs = json.result?.tabs ?? json.tabs
      if (Array.isArray(tabs)) {
        return tabs.flatMap((tab, index) => {
          const parsed = herdTab(tab, index)
          return parsed ? [parsed] : []
        })
      }
    } catch {
      // Fall through to the cloop tabs text format.
    }
  }
  const tabs: HerdTab[] = []
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s+(cloop·\S+)\s+(\S+)\s+·.*·\s+(.+)$/)
    if (!match) continue
    const statusWord = match[3].split(/\s+/).at(-1) || 'idle'
    const status = statusWord.replace(/[(),]/g, '')
    tabs.push({
      id: match[2],
      label: match[1].replace(/^cloop·/, ''),
      status,
      pose: poseForStatus(status),
      focused: false,
    })
  }
  return tabs
}
