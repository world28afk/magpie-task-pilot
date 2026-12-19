import test from 'node:test'
import assert from 'node:assert/strict'
import { onRequest } from '../router.mjs'
import { suggest, catalog, parseCatalog, parseHiddenModels, parseModelName, parseModelEfforts, suggestEfforts } from '../setup.mjs'
import '../page/engine.js'
const { decide, entry, roles, valid, validEffort, splitModelEffort, fitEffort, applyEffort } = globalThis.TaskPilot
const models = Object.fromEntries(Object.keys(roles).map(role => [role, 'provider/' + role]))
const choose = (body, fields) => decide(body, { models, ...fields }).role
const user = content => ({ role: 'user', content })
const plan = { todos: [{ status: 'completed', content: '构思' }, { status: 'in_progress', content: '后端接口' }] }

for (const [role, tasks] of Object.entries({
  plan: ['构思一个订单系统', '帮我想几个方案来提升搜索体验', '给出 API 的设计方案', 'Plan a React migration', '先规划，再实现功能并补测试'],
  explore: ['梳理项目目录', '这个接口在哪里实现的', 'Trace the API call chain'],
  edit: ['重命名这个 CSS 变量', '修改这段代码', 'Refactor the parser', 'fix a typo'],
  frontend: ['实现一个前端页面并补测试', '写一个 React 组件对接 API', 'Build a responsive layout'],
  backend: ['实现后端登录接口', 'Add a REST endpoint', '写 SQL 事务，不用做审核', '修复数据库事务'],
  debug: ['定位服务端报错', '排查测试失败原因', 'debug failing API tests'],
  test: ['给后端补测试', '写前端组件的测试用例', 'Add tests for the API', 'run pytest', '<system-reminder>前端</system-reminder>补单测'],
  review: ['审查这次前端改动', 'review the tests', '代码审核', '评审架构设计'],
  docs: ['更新接口文档', 'Write the README for the server'],
  general: ['你好', '```sql\nselect * from users\n```', '现在几点了\n<per-turn anchor>测试']
})) {
  for (const input of tasks) test(`${role} · ${input}`, () => assert.equal(choose({ input }), role))
}

test('explicit role pins override automatic classification and plan updates', () => {
  for (const role of Object.keys(roles)) assert.equal(choose({ input: `[${role}] 审查前端` }), role)
  const messages = [user(' [前端] 写测试'), { role: 'assistant', content: [{ type: 'tool_use', name: 'TodoWrite', input: plan }] }]
  assert.equal(choose({ messages }, { followPlan: true }), 'frontend')
  assert.equal(choose({ input: '[constructor] 审核' }), 'review')
})

test('ignores tool results, system text, assistant suggestions and empty continuations', () => {
  const messages = [{ role: 'system', content: '后端' }, user('写文档'), user('重构函数'),
    { role: 'assistant', content: '前端' }, { role: 'tool', content: 'API' }, user('继续')]
  assert.equal(choose({ messages }), 'edit')
  assert.equal(choose({ messages: [user('做一个页面'), user([{ type: 'tool_result', content: '审核' }])] }), 'frontend')
  assert.equal(choose({ input: [user([{ type: 'input_text', text: '测试' }]), { type: 'function_call_output', output: '数据库' }] }), 'test')
  assert.equal(choose({ contents: [{ parts: [{ text: '页面' }] }, { role: 'model', parts: [{ text: '测试' }] },
    { role: 'user', parts: [{ functionResponse: { name: 'review' } }] }] }), 'frontend')
})

test('plan changes are optional and bounded to the current turn', () => {
  const call = { type: 'function_call', name: 'update_plan', arguments: JSON.stringify({ plan: [{ status: 'in_progress', step: '写测试' }] }) }
  const input = [user('实现 API'), call]
  assert.equal(choose({ input }), 'backend')
  assert.equal(choose({ input }, { followPlan: true }), 'test')
  assert.equal(choose({ input, previous_response_id: 'resp_X' }, { followPlan: true }), 'backend')
  for (const args of ['{', '{}', '{"todos":[]}', 'x'.repeat(65537)]) {
    assert.equal(choose({ input: [...input, { ...call, arguments: args }] }, { followPlan: true }), 'backend')
  }
  assert.equal(choose({ input: [...input, user('重命名变量')] }, { followPlan: true }), 'edit')
  assert.equal(choose({ messages: [user('构思'), { role: 'assistant', content: [{ type: 'tool_use', name: 'TodoWrite', input: plan }] }] }, { followPlan: true }), 'backend')
})

test('only rewrites entry model, preserves all original content and streaming parameters', () => {
  const body = { model: entry, messages: [user('改进页面')], tools: [{ name: 'test' }], stream: true }
  const original = structuredClone(body)
  assert.equal(onRequest(body, { options: { models, enabled: false } }), undefined)
  assert.equal(onRequest(body, {}), undefined)
  assert.deepEqual(body, original)
  assert.deepEqual(onRequest(body, { options: { models } }), { ...original, model: models.frontend })
  assert.equal(onRequest(body, { options: { models } }), undefined)
})

test('effort per role is selected and missing selected uses general effort', () => {
  const r1 = decide({ input: '写页面' }, { models, efforts: { frontend: 'medium', general: 'low' } })
  assert.equal(r1.role, 'frontend')
  assert.equal(r1.model, 'provider/frontend')
  assert.equal(r1.effort, 'medium')
  const r2 = decide({ input: '写页面' }, { models: { general: 'group/g', frontend: '' }, efforts: { frontend: 'high', general: 'low' } })
  assert.equal(r2.model, 'group/g')
  assert.equal(r2.fallback, true)
  assert.equal(r2.effort, 'low')
  const r3 = decide({ input: '你好' }, { models, efforts: {} })
  assert.equal(r3.effort, '')
  assert.equal(decide({ input: '你好' }, { models, efforts: { general: 'bogus' } }).effort, '')
})

test('effort suffix and protocol fields follow Magpie conventions', () => {
  assert.deepEqual(splitModelEffort('demo/model:high'), { model: 'demo/model', effort: 'high' })
  assert.deepEqual(splitModelEffort('demo/model:xhigh'), { model: 'demo/model', effort: 'xhigh' })
  assert.deepEqual(splitModelEffort('demo/model:off'), { model: 'demo/model', effort: 'none' })
  assert.deepEqual(splitModelEffort('demo/name:free'), { model: 'demo/name:free', effort: '' })
  assert.equal(validEffort('HIGH'), 'high')
  assert.equal(validEffort('bogus'), '')
  assert.equal(fitEffort('high', ['low', 'medium']), 'medium')
  assert.equal(fitEffort('high', ['low', 'xhigh']), 'xhigh')
  assert.equal(fitEffort('xhigh', ['low', 'high', 'max']), 'max')

  const body = { model: entry, messages: [user('写页面')] }
  const r = onRequest(body, { protocol: 'chat', options: { models, efforts: { frontend: 'high' } } })
  assert.equal(r.model, 'provider/frontend:high')
  assert.equal(r.reasoning_effort, undefined)

  const g = { model: entry, messages: [user('写页面')], reasoning_effort: 'low' }
  const r2 = onRequest(g, { protocol: 'chat', options: { models: { frontend: 'group/pilot-frontend' }, efforts: { frontend: 'high' } } })
  assert.equal(r2.model, 'group/pilot-frontend')
  assert.equal(r2.reasoning_effort, 'high')

  const ultra = { model: entry, input: '写页面' }
  onRequest(ultra, { protocol: 'responses', options: { models: { frontend: 'codex/gpt-6.3-astra' }, efforts: { frontend: 'ultra' } } })
  assert.equal(ultra.model, 'codex/gpt-6.3-astra')
  assert.deepEqual(ultra.reasoning, { effort: 'max' })
  const persist = { model: entry, input: '写页面' }
  onRequest(persist, { protocol: 'responses', options: { models: { frontend: 'codex/gpt-6.3-astra' }, efforts: { frontend: 'persistent' } } })
  assert.deepEqual(persist.reasoning, { effort: 'disabled' })

  const anthropic = { model: entry, messages: [user('写页面')], max_tokens: 8192 }
  onRequest(anthropic, { protocol: 'anthropic', options: { models: { frontend: 'group/p' }, efforts: { frontend: 'high' } } })
  assert.equal(anthropic.output_config.effort, 'high')
  assert.deepEqual(anthropic.thinking, { type: 'enabled', budget_tokens: 8191 })

  const gemini = { contents: [{ role: 'user', parts: [{ text: '页面' }] }] }
  applyEffort(gemini, 'gemini', 'group/p', 'none')
  assert.equal(gemini.generationConfig.thinkingConfig.thinkingBudget, 0)
})

test('invalid or missing selection falls back to general, then entry', () => {
  for (const invalid of [null, {}, 'only-provider', entry, 'a/b\n', 'a/nam e', 'magpie/p/m', 'a/*']) {
    assert.equal(valid(invalid), false)
    const route = decide({ input: '测试' }, { models: { test: invalid, general: 'group/fast' } })
    assert.equal(route.model, 'group/fast')
    assert.equal(route.fallback, true)
  }
  assert.equal(decide({}).model, entry)
  assert.equal(valid('router/vendor/model-1.2:high'), true)
})

test('installer parses Magpie output with names and reasoning levels', () => {
  const output = `  Routing groups
  ${entry} Task Pilot  low/high/persistent
  OpenDesign
  demo/gpt-local  GPT-6.3 Astra  low/medium/high/xhigh/max/ultra/persistent
  demo/claude-opus  Claude Opus 5.5  low/medium/high
  demo/gemini-helium  Gemini Helium  low/medium/high/xhigh
  demo/tab_flash_lite_preview
  demo/test-image  low/high
  http://127.0.0.1:3425/v1`
  const items = parseCatalog(output)
  assert.deepEqual(items.map(i => i.id), ['demo/gpt-local', 'demo/claude-opus', 'demo/gemini-helium'])
  assert.equal(items[0].name, 'GPT-6.3 Astra')
  assert.deepEqual(items[0].levels, ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'])
  assert.equal(items[0].group, 'OpenDesign')
  assert.deepEqual(catalog(output), ['demo/gpt-local', 'demo/claude-opus', 'demo/gemini-helium'])
  const chosen = suggest(catalog(output))
  assert.equal(chosen.plan, 'demo/claude-opus')
  assert.equal(chosen.frontend, 'demo/gemini-helium')
  const efforts = suggestEfforts(chosen, items)
  assert.equal(efforts.plan, 'high')
  assert.ok(items.find(i => i.id === chosen.general).levels.includes(efforts.general))
  assert.deepEqual([...new Set(Object.values(suggest(['demo/solo'])))], ['demo/solo'])
  assert.throws(() => suggest(['group/team']))
})

test('discovers unexposed provider models from magpie provider output', () => {
  const armor = `  Armor  armor\n  models     24 exposed of 27 from armor · fetched 1m ago\n  not shown  opendesign-deepseek-v4.1-flash, opendesign-deepseek-v4.1-flash-1214, gpt-6.3-reverse · none picked, so only the first 24 · magpie provider models armor +<model> exposes one`
  assert.deepEqual(parseHiddenModels(armor, 'armor'), [
    'armor/opendesign-deepseek-v4.1-flash',
    'armor/opendesign-deepseek-v4.1-flash-1214',
    'armor/gpt-6.3-reverse'
  ])
  const truncated = `  not shown  a, b, c, d, e, f, g, h … 9 more · not picked · magpie provider models opendesign +<model> exposes one`
  assert.deepEqual(parseHiddenModels(truncated, 'opendesign'), ['opendesign/a', 'opendesign/b', 'opendesign/c', 'opendesign/d', 'opendesign/e', 'opendesign/f', 'opendesign/g', 'opendesign/h'])
  assert.deepEqual(parseHiddenModels('models 24 exposed of 27', 'armor'), [])
  assert.deepEqual(parseHiddenModels('not shown  tab_flash_lite_preview, gpt-image-1, deepseek-v4.1-flash', 'p'), ['p/deepseek-v4.1-flash'])
  assert.equal(parseModelName('OpenDesign · DeepSeek V4.1 Flash · armor/opendesign-deepseek-v4.1-flash · its own name\n', 'armor/opendesign-deepseek-v4.1-flash'), 'OpenDesign · DeepSeek V4.1 Flash')
  assert.deepEqual(parseModelEfforts('low high max · all offered\n'), ['low', 'high', 'max'])
  assert.deepEqual(parseModelEfforts('low medium high xhigh max ultra persistent · all offered\n'), ['low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent'])
  assert.deepEqual(parseModelEfforts('no efforts\n'), [])
})
