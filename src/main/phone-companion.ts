import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import { randomBytes } from 'node:crypto'
import type { WorkspaceManager } from './workspace-manager'
import { messageLines, phonePage, phoneSessionCards, pickLanHost, tokenMatches } from './phone-companion-view'

const PORT = 47321
const RUNTIME_ID = /^[A-Za-z0-9_-]{1,80}$/

export interface PhoneCompanion {
  url: string
  stop: () => void
}

export function startPhoneCompanion(workspaces: WorkspaceManager): Promise<PhoneCompanion | null> {
  if (process.env.PI_DESKTOP_PHONE === '0') return Promise.resolve(null)
  const token = randomBytes(18).toString('hex')
  const server = createServer((request, response) => {
    void handle(workspaces, token, request, response)
  })
  return new Promise((resolve) => {
    const fail = (error: Error) => {
      console.error('Phone companion failed to listen', error)
      resolve(null)
    }
    server.once('error', fail)
    server.listen(PORT, '0.0.0.0', () => {
      server.off('error', fail)
      server.on('error', (error) => {
        console.error('Phone companion error', error)
      })
      const host = pickLanHost(lanNics()) || '127.0.0.1'
      resolve({
        url: `http://${host}:${PORT}/?token=${token}`,
        stop: () => server.close(),
      })
    })
  })
}

export function lanNics(): { name: string; address: string }[] {
  const nics: { name: string; address: string }[] = []
  for (const [name, entries] of Object.entries(networkInterfaces())) {
    for (const entry of entries ?? []) {
      if (entry.family === 'IPv4' && !entry.internal) nics.push({ name, address: entry.address })
    }
  }
  return nics
}

async function handle(
  workspaces: WorkspaceManager,
  token: string,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const url = new URL(request.url || '/', 'http://127.0.0.1')
  if (!tokenMatches(token, url.searchParams.get('token'))) {
    response.writeHead(401).end('unauthorized')
    return
  }
  const parts = url.pathname.split('/').filter(Boolean)
  if (request.method === 'GET' && url.pathname === '/') {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(phonePage())
    return
  }
  if (request.method === 'GET' && url.pathname === '/api/sessions') {
    json(response, { sessions: phoneSessionCards(workspaces.getSessionRuntimes(), workspaces.getWorkspaces()) })
    return
  }
  const runtimeId = parts[2]
  if (parts[0] === 'api' && parts[1] === 'sessions' && runtimeId && RUNTIME_ID.test(runtimeId)) {
    const manager = workspaces.getPiManagerForRuntime(runtimeId)
    if (!manager || manager.getStatus().status !== 'running') {
      json(response, parts[3] === 'messages' ? { lines: [] } : { ok: false })
      return
    }
    if (request.method === 'GET' && parts[3] === 'messages') {
      const payload = await manager.sendCommand({ type: 'get_messages' }).catch(() => null)
      const lines = messageLines(payload)
      const live = manager.getStreamingText().content.trim()
      if (live && lines.at(-1)?.text !== live.slice(0, 2000)) {
        lines.push({ role: 'assistant', text: live.slice(0, 2000) })
      }
      json(response, { lines })
      return
    }
    if (request.method === 'POST' && parts[3] === 'abort') {
      await manager.sendCommand({ type: 'abort' }).catch(() => null)
      json(response, { ok: true })
      return
    }
    if (request.method === 'POST' && parts[3] === 'prompt') {
      const body = await readBody(request)
      const message = body && typeof body.message === 'string' ? body.message.trim().slice(0, 8000) : ''
      if (!message) {
        response.writeHead(400).end('empty')
        return
      }
      const activity = workspaces.getSessionRuntime(runtimeId)?.activity
      const type = activity === 'working' ? 'follow_up' : 'prompt'
      await manager.sendCommand({ type, message })
      json(response, { ok: true })
      return
    }
  }
  response.writeHead(404).end('missing')
}

function json(response: ServerResponse, payload: unknown): void {
  response.writeHead(200, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(payload))
}

function readBody(request: IncomingMessage): Promise<{ message?: unknown } | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > 32_000) {
        resolve(null)
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as { message?: unknown })
      } catch {
        resolve(null)
      }
    })
    request.on('error', () => resolve(null))
  })
}
