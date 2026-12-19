import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import './page/engine.js'

const root = dirname(fileURLToPath(import.meta.url))
const { entry, roles, allEfforts, defaultEfforts, valid, validEffort, fitEffort, decide } = globalThis.TaskPilot
const roleGroupID = role => `task-pilot-${role}`
export const binary = process.platform === 'win32' ? 'magpie.com' : 'magpie'

function magpie(...args) {
  const result = spawnSync(binary, args, { encoding: 'utf8', timeout: 60000, maxBuffer: 16 * 1024 * 1024 })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(result.stderr || result.stdout || 'Magpie 命令执行失败')
  return result.stdout.trim()
}

function isEffortList(token) {
  if (!token || !token.includes('/') && !allEfforts.includes(token.toLowerCase())) return false
  const parts = token.toLowerCase().split('/')
  return parts.length > 0 && parts.every(p => allEfforts.includes(p))
}

export function parseCatalog(output) {
  const items = []
  const seen = new Set()
  let currentGroup = '其他'
  for (const rawLine of output.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || /^https?:\/\//i.test(line) || /^magpie\s+/i.test(line)) continue
    if (/^\d+\s+taken out\b/i.test(line) || /more models in its list/i.test(line) || /is shown every provider/i.test(line)) continue
    const firstSpace = line.search(/\s/)
    const first = firstSpace === -1 ? line : line.slice(0, firstSpace)
    if (valid(first)) {
      if (seen.has(first)) continue
      if (/^(?:office|image|video|audio)\//i.test(first)) continue
      if (/(?:-image\b|nano-banana|[\/-]tab[_-]|embedding|rerank|tts\b)/i.test(first)) continue
      if (/^group\/task-pilot-(?:plan|explore|edit|frontend|backend|debug|test|review|docs|general)$/.test(first)) continue
      seen.add(first)
      const rest = firstSpace === -1 ? '' : line.slice(firstSpace).trim()
      let name = ''
      let levels = []
      if (rest) {
        const parts = rest.split(/\s{2,}/)
        const last = parts[parts.length - 1]
        if (isEffortList(last)) {
          levels = last.toLowerCase().split('/')
          name = parts.slice(0, -1).join(' ').trim()
        } else {
          const words = rest.split(/\s+/)
          if (words.length > 1 && isEffortList(words[words.length - 1])) {
            levels = words.pop().toLowerCase().split('/')
            name = words.join(' ').trim()
          } else {
            name = rest
          }
        }
      }
      items.push({
        id: first,
        name: name || first.slice(first.indexOf('/') + 1),
        group: currentGroup,
        levels
      })
    } else if (!first.includes('/')) {
      currentGroup = line
    }
  }
  return items
}

export function catalog(output) {
  return parseCatalog(output).map(item => item.id)
}

export function suggest(ids) {
  const models = ids.filter(id => !id.startsWith('group/'))
  if (!models.length) throw new Error('未发现对话模型，请在 Magpie 配置供应商后再安装。')
  const pick = (...patterns) => patterns.map(re => models.find(id => re.test(id))).find(Boolean)
  const code = pick(/^codex\/gpt/i, /\/(gpt-|.*codex|.*coder)/i, /sonnet/i) || models[0]
  const reasoning = pick(/\/claude-opus/i, /opus/i) || code
  const balanced = pick(/\/claude-sonnet/i, /sonnet/i) || code
  const visual = pick(/\/gemini-helium$/i, /\/gemini.*pro/i, /\/gemini/i) || balanced
  const fast = pick(/\/deepseek.*flash/i, /\/gemini.*flash/i, /haiku|mini\b/i) || balanced
  return {
    plan: reasoning, explore: fast, edit: fast, frontend: visual, backend: code,
    debug: code, test: balanced, review: reasoning, docs: balanced, general: code
  }
}

export function suggestEfforts(models, catalogItems) {
  const byId = new Map((catalogItems || []).map(item => [item.id, item]))
  const efforts = {}
  for (const role of Object.keys(roles)) {
    const id = models?.[role] || models?.general
    const item = byId.get(id)
    const want = defaultEfforts[role] || ''
    if (!want) {
      efforts[role] = ''
    } else if (item && Array.isArray(item.levels) && item.levels.length) {
      efforts[role] = fitEffort(want, item.levels)
    } else {
      efforts[role] = want
    }
  }
  return efforts
}

function state() {
  const data = JSON.parse(magpie('plugin', 'list', '--json'))
  const plugin = data.plugins?.find(p => p.spec === root)
  return { plugin, loaded: data.middleware?.[root]?.hooks?.includes('onRequest') }
}

function readOptions() {
  const raw = magpie('plugin', 'options', root)
  if (raw.startsWith('No options set.')) return {}
  return JSON.parse(raw)
}

function save(options) {
  const json = JSON.stringify(options)
  if (process.platform === 'win32' && json.length > 30000) {
    // Drop verbose group labels first if catalog is very large on Windows.
    const compact = {
      ...options,
      catalog: (options.catalog || []).map(item => ({ id: item.id, levels: item.levels }))
    }
    const shrunk = JSON.stringify(compact)
    if (shrunk.length > 30000) throw new Error('模型列表超过 Windows 命令行长度限制，请缩小暴露的模型范围。')
    magpie('plugin', 'options', root, shrunk)
    return
  }
  magpie('plugin', 'options', root, json)
}

function unwrapLegacyRoleGroups(old) {
  if (!old?.models) return { models: null, removed: [] }
  const models = { ...old.models }
  const toRemove = []
  for (const role of Object.keys(roles)) {
    const gid = roleGroupID(role)
    if (models[role] !== `group/${gid}`) continue
    try {
      const report = magpie('group', gid)
      const hasReview = /^\s*review\s+/m.test(report)
      const picked = report.match(/^\s*routing\s+manual\s+every request to (\S+?);/m)?.[1]
      if (picked && !hasReview && valid(picked)) {
        models[role] = picked
        toRemove.push(gid)
      }
    } catch {
      // Group already removed; leave for fallback.
    }
  }
  if (toRemove.length) {
    try { magpie('group', 'rm', ...toRemove) } catch {}
  }
  return { models, removed: toRemove }
}

function install(refresh) {
  const existing = state()
  if (!existing.plugin && refresh) throw new Error('当前目录未安装，请先运行 node setup.mjs install')
  const old = existing.plugin ? readOptions() : {}
  const unwrapped = unwrapLegacyRoleGroups(old)
  const output = magpie('models')
  const items = parseCatalog(output)
  const ids = items.map(item => item.id)
  const auto = suggest(ids)
  const models = unwrapped.models || old.models || auto
  const defaultLv = suggestEfforts(models, items)
  const efforts = {}
  for (const role of Object.keys(roles)) {
    if (old.efforts && Object.hasOwn(old.efforts, role)) {
      efforts[role] = validEffort(old.efforts[role])
    } else {
      efforts[role] = defaultLv[role] || ''
    }
  }
  const options = {
    enabled: old.enabled !== false,
    followPlan: old.followPlan === true,
    log: old.log === true,
    models,
    efforts,
    catalog: items
  }
  if (!existing.plugin && output.split(/\s+/).includes(entry)) {
    throw new Error(`${entry} 已存在，未覆盖。请先检查 magpie group task-pilot。`)
  }
  if (!existing.plugin) magpie('plugin', 'add', root)
  if (!state().loaded) throw new Error('没有加载 onRequest，请检查 magpie plugin list 和插件启用状态。')
  if (!output.split(/\s+/).includes(entry)) {
    const members = [...new Set([auto.general, ...Object.values(auto)])]
    magpie('group', 'add', 'Task Pilot', 'id=task-pilot', `models=${members.join(',')}`, 'routing=order', 'stays=turn', 'context=smallest')
  }
  save(options)
  if (unwrapped.removed.length) {
    console.log(`已清理旧版独立分工组 ${unwrapped.removed.length} 个，保留统一入口 ${entry}。`)
  }
  console.log(`入口 ${entry}，候选 ${items.length} 个。打开 Magpie 侧栏「任务路由」标签页配置模型与思考强度。`)
  for (const role of Object.keys(roles)) {
    const id = models[role] || models.general || entry
    const lv = efforts[role] ? ` [${efforts[role]}]` : ' [跟随客户端]'
    console.log(`${roles[role]}  ${id}${lv}`)
  }
}

// Create an opt-in native group. Its failover and final-answer review run inside Magpie.
function pair(role, reviewer) {
  const options = readOptions()
  const items = parseCatalog(magpie('models'))
  const ids = items.map(item => item.id)
  const main = options.models?.[role]
  const second = reviewer || options.models?.review
  if (!Object.hasOwn(roles, role) || role === 'review' || main === second ||
      ![main, second].every(id => ids.includes(id) && !id.startsWith('group/'))) {
    throw new Error('请选择不同的执行模型和审核模型，两个模型都要在目录中且为单模型。')
  }
  const group = `pilot-${role}-review`
  magpie('group', 'add', `Pilot ${role} review`, `id=${group}`, `models=${main},${second}`,
    'routing=order', 'stays=turn', `review=${second}`, 'context=smallest')
  options.models[role] = `group/${group}`
  options.catalog = [...items, { id: `group/${group}`, name: `Pilot ${role} review`, group: 'Routing groups', levels: [] }]
  save(options)
  console.log(`${roles[role]} 已绑定 group/${group}，由 ${main} 执行，${second} 复核。`)
}

function main([action, ...args]) {
  if (action === 'install' || action === 'refresh') return install(action === 'refresh')
  if (action === 'pair') return pair(...args)
  if (action === 'preview') {
    const options = readOptions()
    const result = decide({ input: args.join(' ') }, options)
    console.log(options.enabled === false ? `已暂停，使用 ${entry}` : JSON.stringify(result, null, 2))
    return
  }
  throw new Error('node setup.mjs install | refresh | preview "任务" | pair <角色> [审核模型 ID]')
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(process.argv.slice(2)) } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
