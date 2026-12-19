// An isolated Magpie gateway and a loopback OpenAI-compatible vendor. No real account needed.
import assert from 'node:assert/strict'
import { execFile, spawn, spawnSync } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { binary } from '../setup.mjs'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const home = mkdtempSync(join(tmpdir(), 'pilot-test-'))
const host = '127.0.0.1'
const env = { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, TEMP: home, TMP: home,
  HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, XDG_CONFIG_HOME: join(home, '.config'),
  XDG_CACHE_HOME: join(home, '.cache'), NO_PROXY: host }
const seen = []
const ids = ['gpt-local', 'deepseek-flash', 'gemini-helium', 'claude-opus', 'claude-sonnet']
const listed = [...ids, 'hidden-extra']
const vendor = createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json')
  if (req.method === 'GET') return res.end(JSON.stringify({ object: 'list', data: listed.map(id => ({ id, object: 'model' })) }))
  let data = ''
  for await (const chunk of req) data += chunk
  const body = JSON.parse(data)
  const record = {
    model: body.model,
    effort: body.reasoning_effort ?? body.reasoning?.effort ?? body.output_config?.effort ??
      body.extra_body?.google?.thinking_config?.thinking_level ?? '',
    rawEffort: body.reasoning_effort ?? body.reasoning?.effort ?? '',
    keys: Object.keys(body).filter(k => !['messages', 'input', 'contents', 'tools', 'stream', 'model'].includes(k)),
    extra: body.generationConfig ?? body.thinkingConfig ?? body.thinking_config ?? body.extra_body ?? null
  }
  seen.push(record)
  const chunk = { id: 'chatcmpl-pilot', model: body.model, created: 1700000000, object: 'chat.completion.chunk' }
  const message = { role: 'assistant', content: body.model === 'claude-opus' ? 'APPROVE' : 'served ' + body.model }
  if (body.stream) {
    res.setHeader('Content-Type', 'text/event-stream')
    for (const delta of [message, {}]) {
      res.write(`data: ${JSON.stringify({ ...chunk, choices: [{ index: 0, delta, finish_reason: delta.role ? null : 'stop' }] })}\n\n`)
    }
    res.end('data: [DONE]\n\n')
  } else res.end(JSON.stringify({ ...chunk, object: 'chat.completion', choices: [{ index: 0, message, finish_reason: 'stop' }] }))
})

async function listen(server) {
  server.listen(0, host)
  await once(server, 'listening')
  return `${host}:${server.address().port}`
}
function run(command, args) {
  const p = spawnSync(command, args, { cwd: root, encoding: 'utf8', env, timeout: 30000 })
  if (p.error) throw p.error
  assert.equal(p.status, 0, p.stderr + p.stdout)
  return p.stdout
}
const cli = (...args) => run(binary, args)
const setup = (...args) => run(process.execPath, ['setup.mjs', ...args])
let gateway, logs = ''
try {
  const addr = await listen(vendor)
  const reserve = createServer()
  env.MAGPIE_ADDR = await listen(reserve)
  reserve.close()
  const reservePage = createServer()
  env.TASK_PILOT_SERVICE_PORT = (await listen(reservePage)).split(':')[1]
  reservePage.close()
  const url = `http://${env.MAGPIE_ADDR}/v1`
  await promisify(execFile)(binary, ['provider', 'add', 'demo', `url=http://${addr}/v1`, 'key=localtest', 'models=' + ids.join(',')], { env, cwd: home, timeout: 15000 })
  console.log(setup('install'))
  const options = JSON.parse(cli('plugin', 'options', root))
  assert.equal(options.models.frontend, 'demo/gemini-helium')
  assert.equal(options.catalog[0].id, 'demo/gpt-local')
  assert.ok(options.catalog.some(item => item.id === 'demo/hidden-extra'), JSON.stringify(options.catalog.map(i => i.id)))
  assert.ok(Object.values(options.efforts).every(effort => effort === '' || typeof effort === 'string'))
  const planEffort = options.efforts.plan
  const frontEffort = options.efforts.frontend
  const editEffort = options.efforts.edit
  const testEffort = options.efforts.test
  assert.ok(planEffort && frontEffort && editEffort && testEffort, JSON.stringify(options.efforts))

  setup('pair', 'backend')
  const paired = JSON.parse(cli('plugin', 'options', root))
  assert.equal(paired.models.backend, 'group/pilot-backend-review')
  assert.match(cli('group', 'pilot-backend-review'), /review\s+demo\/claude-opus/)
  cli('plugin', 'options', root, JSON.stringify({ ...paired, log: true, followPlan: true }))
  setup('refresh')
  assert.equal(JSON.parse(cli('plugin', 'options', root)).followPlan, true)

  gateway = spawn(binary, ['serve'], { env, cwd: home, stdio: ['ignore', 'pipe', 'pipe'] })
  for (const stream of [gateway.stdout, gateway.stderr]) stream.on('data', bytes => { logs = (logs + bytes).slice(-4000) })
  for (let n = 0; n < 100; n++) {
    if (gateway.exitCode !== null) throw new Error('Magpie exited')
    const ready = await fetch(url + '/models', { signal: AbortSignal.timeout(1000) }).catch(() => null)
    if (ready?.ok) {
      assert.ok((await ready.json()).data.some(m => m.id === 'group/task-pilot'))
      break
    }
    if (n === 99) throw new Error('Magpie startup failed')
    await delay(100)
  }
  async function check(expectedModels, body, path = '/chat/completions', efforts = {}) {
    seen.length = 0
    const gemini = path.startsWith('beta/')
    const response = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify(gemini ? body : { model: 'group/task-pilot', ...body }), signal: AbortSignal.timeout(12000) })
    const text = await response.text()
    assert.equal(response.status, 200, text.slice(0, 500))
    assert.deepEqual(seen.map(s => s.model), expectedModels, `want ${expectedModels}: ${JSON.stringify(seen)} ${text.slice(0, 160)}`)
    for (const [i, level] of Object.entries(efforts)) {
      if (level === undefined) continue
      assert.equal(seen[i].effort, level, `effort mismatch for ${expectedModels[i]}: ${JSON.stringify(seen[i])}`)
    }
    if (body.stream) assert.match(text, /\[DONE\]/)
    console.log('OK', path, body.stream ? 'stream' : 'json', JSON.stringify(seen))
  }
  const user = content => ({ role: 'user', content })
  await check(['gemini-helium'], { messages: [user('用 Vue 做一个页面')] }, '/chat/completions', { 0: frontEffort })
  await check(['claude-opus'], { messages: [user('帮我想几个方案来提升搜索体验')] }, '/chat/completions', { 0: planEffort })
  await check(['deepseek-flash'], { messages: [user('重命名变量')], stream: true }, '/chat/completions', { 0: editEffort })
  await check(['gpt-local'], { model: 'demo/gpt-local', messages: [user('写一个页面')] }, '/chat/completions', { 0: '' })
  await check(['claude-opus'], { messages: [user('[review] 前端代码')] }, '/chat/completions', { 0: planEffort })
  await check(['claude-sonnet'], { input: '补集成测试' }, '/responses', { 0: testEffort })
  await check(['claude-sonnet'], { messages: [user('写单元测试')], max_tokens: 8192 }, '/messages', { 0: testEffort })
  await check(['gemini-helium'], { contents: [{ role: 'user', parts: [{ text: '设计响应式布局' }] }] }, 'beta/models/group/task-pilot:generateContent', { 0: frontEffort })
  const history = [user('实现后端 API')]
  for (let i = 0; i < 3; i++) {
    history.push({ role: 'assistant', content: null, tool_calls: [{ id: `call_${i}`, type: 'function', function: { name: 'read', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: `call_${i}`, content: 'test results' })
  }
  await check(['gpt-local', 'claude-opus'], { messages: history }, '/chat/completions')
  history.push({ role: 'assistant', content: null, tool_calls: [{ id: 'call_plan', type: 'function', function: {
    name: 'todowrite', arguments: JSON.stringify({ todos: [{ content: '补集成测试', status: 'in_progress' }] }) } }] },
    { role: 'tool', tool_call_id: 'call_plan', content: 'ok' })
  await check(['claude-sonnet'], { messages: history }, '/chat/completions', { 0: testEffort })

  // Extended levels that are not part of Magpie's member suffix set.
  const ultra = JSON.parse(cli('plugin', 'options', root))
  ultra.models.test = 'demo/claude-sonnet'
  ultra.efforts.test = 'ultra'
  cli('plugin', 'options', root, JSON.stringify(ultra))
  await delay(1300)
  await check(['claude-sonnet'], { input: '写单元测试' }, '/responses', { 0: 'max' })
  ultra.efforts.test = 'persistent'
  cli('plugin', 'options', root, JSON.stringify(ultra))
  await delay(1300)
  await check(['claude-sonnet'], { input: '写单元测试' }, '/responses', { 0: 'max' })
} catch (error) {
  console.error(logs)
  throw error
} finally {
  if (gateway && gateway.exitCode === null) {
    const done = once(gateway, 'exit')
    if (process.platform === 'win32') spawnSync('taskkill.exe', ['/PID', String(gateway.pid), '/T', '/F'])
    else gateway.kill('SIGKILL')
    if (gateway.exitCode === null) gateway.kill('SIGKILL')
    await done
  }
  vendor.close()
  vendor.closeAllConnections()
  rmSync(home, { recursive: true, force: true, maxRetries: 5 })
}
