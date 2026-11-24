import { timingSafeEqual } from 'node:crypto'
import type { SessionRuntimeInfo, Workspace } from '../shared/ipc-contracts'

export interface PhoneSessionCard {
  runtimeId: string
  project: string
  status: string
  activity: string | null
  active: boolean
  canControl: boolean
}

const VIRTUAL_NIC = /vEthernet|Hyper-V|VMware|VirtualBox|WSL|Bluetooth|Tailscale|ZeroTier|docker|Loopback|Npcap|VPN|Default Switch/i

export function pickLanHost(nics: { name: string; address: string }[]): string | null {
  const usable = nics.filter((nic) => {
    if (!nic.address || nic.address.startsWith('169.254.')) return false
    return !VIRTUAL_NIC.test(nic.name)
  })
  return (
    usable.find((nic) => /wi-?fi|wlan|wireless/i.test(nic.name))?.address ??
    usable.find((nic) => /ethernet|eth\d|en\d/i.test(nic.name))?.address ??
    usable[0]?.address ??
    null
  )
}

export function tokenMatches(expected: string, presented: string | null): boolean {
  if (!presented) return false
  const left = Buffer.from(expected)
  const right = Buffer.from(presented)
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

export function phoneSessionCards(
  runtimes: SessionRuntimeInfo[],
  workspaces: Workspace[],
): PhoneSessionCard[] {
  const names = new Map(workspaces.map((workspace) => [workspace.id, workspace.name]))
  return runtimes
    .filter((runtime) => !runtime.closed)
    .map((runtime) => ({
      runtimeId: runtime.runtimeId,
      project: names.get(runtime.workspaceId) || 'Sesión',
      status: runtime.status,
      activity: runtime.activity,
      active: runtime.active,
      canControl: runtime.status === 'running',
    }))
    .sort((a, b) => Number(b.active) - Number(a.active) || a.project.localeCompare(b.project))
}

export function messageLines(payload: unknown): { role: string; text: string }[] {
  const lines: { role: string; text: string }[] = []
  for (const message of messageArray(payload)) {
    if (!message || typeof message !== 'object') continue
    const record = message as { role?: unknown; content?: unknown; text?: unknown }
    const role = typeof record.role === 'string' ? record.role : 'note'
    const text = contentText(record.content ?? record.text).replace(/[ \t]+/g, ' ').trim()
    if (!text || role === 'toolResult') continue
    lines.push({ role, text: text.slice(0, 2000) })
  }
  return lines.slice(-12)
}

function messageArray(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload
  if (!payload || typeof payload !== 'object') return []
  const record = payload as { messages?: unknown; data?: { messages?: unknown } }
  if (Array.isArray(record.messages)) return record.messages
  if (record.data && Array.isArray(record.data.messages)) return record.data.messages
  return []
}

function contentText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content.map((part) => {
    if (typeof part === 'string') return part
    if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
      return (part as { text: string }).text
    }
    return ''
  }).join(' ')
}

export function phonePage(): string {
  return `<!doctype html>
<html lang="es">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pi Desktop</title>
<style>
  body { margin: 0; background: #1c1f24; color: #d6d3cc; font: 16px/1.45 system-ui, sans-serif; }
  main { max-width: 40rem; margin: 0 auto; padding: 1rem; }
  h1 { font-size: 1.25rem; font-weight: 600; }
  article { background: #262b33; border-radius: 12px; padding: 0.9rem 1rem; margin: 0.75rem 0; }
  .meta { color: #8d8a82; font-size: 0.85rem; }
  button, textarea { font: inherit; }
  button { background: #323842; color: #d6d3cc; border: 0; border-radius: 8px; padding: 0.45rem 0.7rem; margin-right: 0.4rem; }
  textarea { width: 100%; box-sizing: border-box; min-height: 4.5rem; background: #1c1f24; color: #d6d3cc; border: 1px solid #323842; border-radius: 8px; padding: 0.5rem; }
  .line { margin: 0.55rem 0; white-space: pre-wrap; }
  .user { color: #c4c1b8; }
  .assistant { color: #e4e0d6; }
  .working { color: #8fafc4; }
</style>
<main>
  <h1>Sesiones</h1>
  <p class="meta" id="note">Cargando…</p>
  <div id="list"></div>
</main>
<script>
const token = new URLSearchParams(location.search).get('token') || ''
const note = document.getElementById('note')
const list = document.getElementById('list')
function activityLabel(card) {
  if (card.activity === 'working') return 'trabajando'
  if (card.activity === 'needs-approval') return 'espera tu aprobación en la computadora'
  if (card.activity === 'completed') return 'terminó'
  if (card.activity === 'failed') return 'falló'
  return card.status
}
async function api(path, options) {
  const response = await fetch(path + (path.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token), options)
  if (!response.ok) throw new Error(String(response.status))
  return response.json()
}
async function refresh() {
  const data = await api('/api/sessions')
  note.textContent = data.sessions.length ? 'Se actualiza solo.' : 'No hay una sesión abierta en Pi Desktop.'
  list.innerHTML = ''
  for (const card of data.sessions) {
    const article = document.createElement('article')
    article.innerHTML = '<strong></strong><div class="meta"></div><div class="lines"></div>'
    article.querySelector('strong').textContent = card.project
    article.querySelector('.meta').textContent = activityLabel(card) + (card.active ? ' · al frente' : '')
    const lines = article.querySelector('.lines')
    try {
      const detail = await api('/api/sessions/' + encodeURIComponent(card.runtimeId) + '/messages')
      for (const line of detail.lines) {
        const p = document.createElement('p')
        const who = line.role === 'user' ? 'Tú' : line.role === 'assistant' ? 'IA' : ''
        p.className = 'line ' + (line.role === 'user' || line.role === 'assistant' ? line.role : '')
        p.textContent = who ? who + ': ' + line.text : line.text
        lines.appendChild(p)
      }
    } catch { /* a stopped runtime has nothing to read */ }
    if (card.canControl) {
      const box = document.createElement('textarea')
      box.placeholder = 'Mensaje para esta sesión'
      const send = document.createElement('button')
      send.textContent = 'Enviar'
      send.onclick = async () => {
        const message = box.value.trim()
        if (!message) return
        send.disabled = true
        await api('/api/sessions/' + encodeURIComponent(card.runtimeId) + '/prompt', {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message })
        })
        box.value = ''
        send.disabled = false
        refresh()
      }
      const stop = document.createElement('button')
      stop.textContent = 'Parar'
      stop.onclick = async () => {
        stop.disabled = true
        await api('/api/sessions/' + encodeURIComponent(card.runtimeId) + '/abort', { method: 'POST' })
        stop.disabled = false
        refresh()
      }
      article.append(box, send, stop)
    }
    list.appendChild(article)
  }
}
refresh().catch(() => { note.textContent = 'No se pudo leer Pi Desktop.' })
setInterval(() => refresh().catch(() => {}), 4000)
</script>`
}
