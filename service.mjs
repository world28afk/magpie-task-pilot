// Local loopback service for the Task Pilot page. It serves the page, reads and saves
// Task Pilot's options in plugins.json, and refreshes the model catalog using the same
// discovery logic as `setup.mjs refresh`.
import http from 'node:http'
import os from 'node:os'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { refreshedOptions } from './setup.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const pageDir = join(root, 'page')
const TOKEN_HEADER = 'x-task-pilot-token'
const CORS = {
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': `content-type, ${TOKEN_HEADER}`,
  'access-control-max-age': '600'
}
const LOOPBACK_ORIGIN = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i
const STATIC = new Map([
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/engine.js', ['engine.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/icon.svg', ['icon.svg', 'image/svg+xml']]
])

function configDir() {
  const xdg = process.env.XDG_CONFIG_HOME
  if (xdg && (isAbsolute(xdg) || /^[a-zA-Z]:[\\/]/.test(xdg))) return join(xdg, 'magpie')
  return join(os.homedir(), '.config', 'magpie')
}
function pluginsFile() { return join(configDir(), 'plugins.json') }

function sameSpec(spec) {
  if (typeof spec !== 'string') return false
  if (spec === root) return true
  try { return resolve(spec) === resolve(root) } catch { return false }
}

function readList() {
  const file = pluginsFile()
  const raw = readFileSync(file, 'utf8')
  let list
  try { list = JSON.parse(raw) } catch { throw new Error('plugins.json 不是合法 JSON') }
  if (!list || typeof list !== 'object' || !Array.isArray(list.plugins)) throw new Error('plugins.json 缺少插件列表')
  return list
}

function findEntry(list) {
  return list.plugins.find(entry => entry && sameSpec(entry.spec))
}

function readOptions() {
  const entry = findEntry(readList())
  return entry && entry.options && typeof entry.options === 'object' && !Array.isArray(entry.options)
    ? entry.options
    : {}
}

function writeOptions(options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) throw new Error('选项必须是 JSON 对象')
  const json = JSON.stringify(options)
  if (Buffer.byteLength(json, 'utf8') > 55 * 1024) throw new Error('插件选项超过大小限制')
  const list = readList()
  const entry = findEntry(list)
  if (!entry) throw new Error('plugins.json 中未找到 Task Pilot 插件条目')
  entry.options = options
  const file = pluginsFile()
  const temp = `${file}.task-pilot-${process.pid}-${Date.now()}.tmp`
  try {
    writeFileSync(temp, JSON.stringify(list, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
    renameSync(temp, file)
  } catch (error) {
    try { unlinkSync(temp) } catch {}
    throw error
  }
  return options
}

let queue = Promise.resolve()
function serial(task) {
  const next = queue.then(task, task)
  queue = next.catch(() => {})
  return next
}

async function refreshOptions() {
  return serial(async () => {
    const current = readOptions()
    const { options } = refreshedOptions(current)
    return writeOptions(options)
  })
}

function corsHeaders(req, preflight = false) {
  const origin = String(req.headers.origin || '')
  const authorized = preflight || req.headers[TOKEN_HEADER] === pageToken
  if (origin && (LOOPBACK_ORIGIN.test(origin) || (origin === 'null' && authorized))) {
    return { ...CORS, 'access-control-allow-origin': origin, vary: 'Origin' }
  }
  return CORS
}

function sendJson(res, status, value, req, preflight = false) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...corsHeaders(req, preflight)
  })
  res.end(JSON.stringify(value))
}

async function readJsonBody(req) {
  let raw = ''
  for await (const chunk of req) {
    raw += chunk
    if (raw.length > 64 * 1024) throw new Error('请求体过大')
  }
  return JSON.parse(raw || '{}')
}

// Stable per install path, so a plugin host restart does not invalidate the open page.
const pageToken = createHash('sha256').update('magpie-task-pilot:' + root).digest('hex').slice(0, 48)
let server = null

export function startTaskPilotService({ port = 3438 } = {}) {
  if (globalThis.__taskPilotService?.server) return globalThis.__taskPilotService.server
  const listenPort = Number.isInteger(Number(port)) && Number(port) > 0 && Number(port) < 65536 ? Number(port) : 3438
  const pagePolicy = "default-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'none'"

  server = http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname
      if (req.method === 'OPTIONS') {
        res.writeHead(204, corsHeaders(req, true))
        res.end()
        return
      }
      if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        let html = readFileSync(join(pageDir, 'ui.html'), 'utf8')
        html = html.replace('<head>', `<head><script>window.__TASK_PILOT_TOKEN__=${JSON.stringify(pageToken)}</script>`)
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'content-security-policy': pagePolicy,
          ...corsHeaders(req)
        })
        res.end(html)
        return
      }
      if (req.method === 'GET' && STATIC.has(pathname)) {
        const [file, type] = STATIC.get(pathname)
        let body
        try { body = readFileSync(join(pageDir, file)) } catch { sendJson(res, 404, { error: 'not found' }, req); return }
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' })
        res.end(body)
        return
      }
      if (pathname.startsWith('/api/')) {
        if (req.headers[TOKEN_HEADER] !== pageToken) {
          sendJson(res, 403, { error: 'forbidden' }, req)
          return
        }
        if (req.method === 'GET' && pathname === '/api/options') {
          sendJson(res, 200, readOptions(), req)
          return
        }
        if (req.method === 'POST' && pathname === '/api/options') {
          const body = await readJsonBody(req)
          const saved = await serial(() => writeOptions(body))
          sendJson(res, 200, saved, req)
          return
        }
        if (req.method === 'POST' && pathname === '/api/refresh') {
          for await (const _ of req) { /* consume body */ }
          const refreshed = await refreshOptions()
          sendJson(res, 200, refreshed, req)
          return
        }
      }
      sendJson(res, 404, { error: 'not found' }, req)
    } catch (error) {
      sendJson(res, 500, { error: String(error?.message || error) }, req)
    }
  })

  let attempts = 0
  server.on('listening', () => {
    try { console.error(`[task-pilot] page service on http://127.0.0.1:${listenPort}`) } catch {}
  })
  server.on('error', (error) => {
    if (error?.code === 'EADDRINUSE' && attempts < 20) {
      attempts++
      const retry = setTimeout(() => { if (server && !server.listening) { try { server.listen(listenPort, '127.0.0.1') } catch {} } }, 300)
      retry.unref?.()
      return
    }
    try { console.error('[task-pilot] service:', error?.message || error) } catch {}
  })
  server.listen(listenPort, '127.0.0.1')
  server.unref?.()
  globalThis.__taskPilotService = { server }
  return server
}
