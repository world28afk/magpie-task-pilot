// Shared by the Magpie plugin page (classic script), gateway middleware (moejs), and CLI setup.
globalThis.TaskPilot = (() => {
  const entry = 'group/task-pilot'
  const roles = {
    plan: '构思与架构',
    explore: '代码调研',
    edit: '编辑与重构',
    frontend: '前端开发',
    backend: '后端开发',
    debug: '排错与修复',
    test: '测试与验证',
    review: '代码审核',
    docs: '文档编写',
    general: '通用任务'
  }
  const roleHints = {
    plan: '需求拆解、技术选型、架构与方案对比',
    explore: '源码阅读、定位实现、梳理调用链',
    edit: '小范围改动、重命名、代码整理与重构',
    frontend: '页面布局、组件交互、样式与动效',
    backend: '接口、数据库、鉴权、缓存与业务逻辑',
    debug: '报错排查、根因定位、复杂 Bug 修复',
    test: '单元测试、集成测试、回归验证',
    review: '代码走查、质量与安全评审、遗漏检查',
    docs: 'README、接口说明、变更日志与注释',
    general: '未命中专门分工时的默认路由目标'
  }
  const aliases = {
    构思: 'plan', 规划: 'plan', 架构: 'plan',
    调研: 'explore', 查找: 'explore',
    编辑: 'edit', 重构: 'edit',
    前端: 'frontend', 页面: 'frontend',
    后端: 'backend', 接口: 'backend',
    排错: 'debug', 调试: 'debug', 修复: 'debug',
    测试: 'test', 单测: 'test', 验证: 'test',
    审核: 'review', 审查: 'review', 评审: 'review',
    文档: 'docs',
    通用: 'general'
  }
  const allEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
  const suffixEfforts = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
  const effortLabels = {
    '': '跟随客户端',
    none: '关闭 (none)',
    minimal: '极低 (minimal)',
    low: '低 (low)',
    medium: '中 (medium)',
    high: '高 (high)',
    xhigh: '超高 (xhigh)',
    max: '极限 (max)',
    ultra: '极强 (ultra)',
    persistent: '持久 (persistent)'
  }
  const defaultEfforts = {
    plan: 'high',
    explore: 'low',
    edit: 'low',
    frontend: 'medium',
    backend: 'high',
    debug: 'high',
    test: 'medium',
    review: 'high',
    docs: 'low',
    general: 'medium'
  }

  // Prefer the requested operation over incidental domain words such as API in “review the API”.
  const rules = [
    ['review', /审查|评审|审核|审阅|代码走查|检查.{0,8}(?:变更|改动|代码质量|提交)|\b(?:review|critique|audit)\b/i],
    ['debug', /排查|调试|根因|报错|崩溃|失败原因|内存泄漏|定位.{0,8}(?:问题|异常|错误)|\b(?:debug|diagnose|crash|traceback|root cause|failing|flaky)\b/i],
    ['plan', /构思|规划|架构|头脑风暴|技术选型|出主意|(?:想|设计|给|提出|制定|对比|比较|写|列出).{0,12}(?:方案|计划|思路|点子)|拆解|\b(?:brainstorm|ideas|architect(?:ure)?|plan(?:ning)?|trade-?offs?)\b/i],
    ['test', /测试|单测|用例|覆盖率|跑(?:一下)?回归|验证改动|\b(?:tests?|testing|pytest|vitest|jest|playwright|e2e|coverage|spec\.ts)\b/i],
    ['docs', /文档|说明书|使用说明|变更日志|写注释|\b(?:docs?|documentation|readme|changelog|jsdoc)\b/i],
    ['explore', /调研|梳理|调用链|查找|在哪[儿里个]?|阅读代码|分析源码|解释.{0,12}(?:实现|代码|原理)|\b(?:explore|locate|investigate|trace|where is|find usages)\b/i],
    ['edit', /重命名|改名|格式化|错别字|拼写|\b(?:rename|typo|reformat)\b/i],
    ['frontend', /前端|页面|界面|样式|布局|响应式|交互设计|按钮|弹窗|组件库|表单|动效|\b(?:front[ -]?end|ui|ux|css|scss|html|tsx|jsx|react|vue|svelte|tailwind|layout|dashboard|landing page|component)\b/i],
    ['backend', /后端|服务端|数据库|接口|鉴权|数据表|中间件|微服务|缓存|队列|事务|\b(?:back[ -]?end|server|api|endpoint|graphql|grpc|restful|sql|postgres(?:ql)?|redis|database|fastapi|django|migration|schema)\b/i],
    ['debug', /修复|修好|异常|\b(?:fix|bug|regression)\b/i],
    ['edit', /编辑|修改|重构|改写|替换|简化|优化代码|提取函数|\b(?:edit|refactor|replace|simplify|rewrite|patch)\b/i]
  ]

  function valid(id) {
    return typeof id === 'string' && id.length <= 300 && /^[\w.-]+\/[^\s,\x00-\x1f]+$/.test(id) &&
      !id.startsWith('magpie/') && id !== entry && !id.includes('*')
  }

  function validEffort(level) {
    if (level == null || level === '') return ''
    const norm = String(level).trim().toLowerCase()
    if (norm === 'off') return 'none'
    return allEfforts.includes(norm) ? norm : ''
  }

  function splitModelEffort(raw) {
    if (typeof raw !== 'string') return { model: '', effort: '' }
    const idx = raw.lastIndexOf(':')
    if (idx > 0) {
      const tail = raw.slice(idx + 1).toLowerCase()
      if (allEfforts.includes(tail) || tail === 'off') {
        const base = raw.slice(0, idx)
        if (valid(base)) return { model: base, effort: validEffort(tail) }
      }
    }
    return { model: raw, effort: '' }
  }

  function fitEffort(want, levels) {
    const target = validEffort(want)
    if (!target) return ''
    if (!Array.isArray(levels) || !levels.length) return target
    const avail = levels.map(validEffort).filter(Boolean)
    if (!avail.length) return target
    if (avail.includes(target)) return target
    const wantIdx = allEfforts.indexOf(target)
    let best = avail[0]
    let bestDist = Infinity
    for (const lv of avail) {
      const idx = allEfforts.indexOf(lv)
      const dist = Math.abs(idx - wantIdx)
      if (dist < bestDist || (dist === bestDist && idx > allEfforts.indexOf(best))) {
        best = lv
        bestDist = dist
      }
    }
    return best
  }

  function classify(text) {
    const tag = text.match(/^\s*\[([^\]\r\n]{1,16})\]/)
    if (tag) {
      const key = tag[1].toLowerCase()
      const role = Object.hasOwn(aliases, key) ? aliases[key] : key
      if (Object.hasOwn(roles, role)) return { role, reason: tag[0].trim(), pinned: true }
    }
    const task = text
      .replace(/```[\s\S]*?(?:```|$)/g, ' ')
      .replace(/(?:不要|无需|不用|跳过|别做|不做|\b(?:skip|without|do not|don't)\s+)[^，,。;；\n]{0,36}/gi, ' ')
    for (const clause of task.split(/[,，。;；\n]|然后|接着|最后|并且|并(?:添加|补|写|做|跑|执行)|\b(?:then|and)\b/i)) {
      for (const [role, rule] of rules) {
        const hit = rule.exec(clause)
        if (hit) return { role, reason: hit[0] }
      }
    }
    return { role: 'general', reason: '未匹配专门任务' }
  }

  function clean(text) {
    return text.split(/<per-turn anchor>/i)[0]
      .replace(/<system-reminder>[\s\S]*?(?:<\/system-reminder>|$)/gi, ' ')
      .replace(/<environment_context>[\s\S]*?(?:<\/environment_context>|$)/gi, ' ')
      .trim()
  }

  function userText(msg, gemini) {
    if (msg?.role !== 'user' && !(gemini && !msg?.role)) return ''
    const data = gemini ? msg.parts : msg.content
    if (typeof data === 'string') return clean(data.slice(0, 8192))
    if (!Array.isArray(data)) return ''
    let text = ''
    for (const part of data) {
      if (typeof part?.text !== 'string' || part.thought) continue
      if (!gemini && part.type !== 'text' && part.type !== 'input_text') continue
      text += part.text.slice(0, 8192 - text.length) + '\n'
      if (text.length >= 8192) break
    }
    return clean(text)
  }

  // Read structured plan updates only. Tool output and assistant prose are never task instructions.
  function activeStep(msg) {
    const calls = msg.type === 'function_call' ? [msg] : msg.role === 'assistant' ? msg.tool_calls || msg.content :
      msg.role === 'model' ? msg.parts : null
    if (!Array.isArray(calls)) return null
    for (let i = calls.length - 1; i >= 0; i--) {
      const call = calls[i]?.function || calls[i]?.functionCall || calls[i]
      if (!/^(?:update_plan|todowrite|todo_write)$/i.test(call?.name)) continue
      let args = call.arguments ?? call.input ?? call.args
      if (typeof args === 'string') {
        if (args.length > 65536) return ''
        try { args = JSON.parse(args) } catch { return '' }
      }
      const list = args?.plan || args?.todos
      if (!Array.isArray(list)) return ''
      const active = list.filter(item => item?.status === 'in_progress')
      const step = active[0]?.step || active[0]?.content
      return active.length === 1 && typeof step === 'string' ? step.slice(0, 512) : ''
    }
    return null
  }

  function budgetFor(effort) {
    switch (effort) {
      case 'minimal': return 2048
      case 'low': return 4096
      case 'medium': return 10000
      case 'high': return 24000
      case 'xhigh':
      case 'max':
      case 'ultra':
      case 'persistent': return 32000
      default: return 10000
    }
  }

  function applyEffort(body, protocol, model, effort) {
    const level = validEffort(effort)
    if (!level) return { model, changedEffort: false }
    // For single models with standard Magpie suffix efforts, append :effort so Magpie's gateway
    // applies vendor-exact translation (Gemini 2.5 vs 3, Anthropic adaptive vs enabled, etc.).
    if (!model.startsWith('group/') && suffixEfforts.has(level)) {
      const { model: base } = splitModelEffort(model)
      return { model: `${base}:${level}`, changedEffort: true }
    }
    // For group targets or extended Codex levels (ultra / persistent), write protocol effort fields.
    // Follow Magpie's own mapping: ultra goes as max to APIs without an ultra level; persistent is
    // Responses' "disabled" (and maps to max on the other APIs by fitEffort).
    const safe = level === 'ultra' ? 'max' : level
    if (protocol === 'responses') {
      const prev = body.reasoning && typeof body.reasoning === 'object' ? body.reasoning : {}
      body.reasoning = { ...prev, effort: level === 'persistent' ? 'disabled' : safe }
      return { model, changedEffort: true }
    }
    if (protocol === 'anthropic') {
      if (level === 'none') {
        body.thinking = { type: 'disabled' }
        if (body.output_config && typeof body.output_config === 'object') delete body.output_config.effort
        return { model, changedEffort: true }
      }
      const mapped = safe === 'minimal' ? 'low' : safe === 'persistent' ? 'max' : safe
      const oc = body.output_config && typeof body.output_config === 'object' ? { ...body.output_config } : {}
      oc.effort = mapped
      body.output_config = oc
      if (body.thinking?.type !== 'adaptive') {
        let budget = budgetFor(mapped)
        if (typeof body.max_tokens === 'number' && body.max_tokens > 0) budget = Math.min(budget, body.max_tokens - 1)
        if (budget >= 1024) body.thinking = { type: 'enabled', budget_tokens: budget }
      }
      return { model, changedEffort: true }
    }
    if (protocol === 'gemini') {
      const gc = body.generationConfig && typeof body.generationConfig === 'object' ? { ...body.generationConfig } : {}
      const tc = gc.thinkingConfig && typeof gc.thinkingConfig === 'object' ? { ...gc.thinkingConfig } : {}
      if (level === 'none') {
        delete tc.thinkingLevel
        tc.thinkingBudget = 0
      } else {
        delete tc.thinkingBudget
        const mapped = level === 'ultra' || level === 'persistent' ? 'high' : level
        tc.thinkingLevel = mapped.toUpperCase()
      }
      gc.thinkingConfig = tc
      body.generationConfig = gc
      return { model, changedEffort: true }
    }
    // Default: OpenAI Chat Completions
    const chatLevel = level === 'persistent' ? 'max' : safe
    body.reasoning_effort = chatLevel
    if (body.reasoning && typeof body.reasoning === 'object' && 'effort' in body.reasoning) {
      body.reasoning = { ...body.reasoning, effort: chatLevel }
    }
    return { model, changedEffort: true }
  }

  function decide(body, options = {}) {
    const messages = body.messages ?? body.input ?? body.contents
    let text = typeof messages === 'string' ? clean(messages.slice(0, 8192)) : ''
    let step = null
    if (Array.isArray(messages)) {
      for (let i = messages.length - 1; i >= 0; i--) {
        const msg = messages[i]
        if (!msg || typeof msg !== 'object') continue
        if (step === null && options.followPlan === true) step = activeStep(msg)
        const current = userText(msg, messages === body.contents)
        if (!current) continue
        if (/^(?:继续|继续吧|接着做|下一步|go on|continue|proceed|next)[!！。.]?$/i.test(current)) continue
        text = current
        break
      }
    }
    let task = classify(text)
    if (step && !task.pinned && !body.previous_response_id) {
      const stage = classify(step)
      if (stage.role !== 'general') task = { role: stage.role, reason: '计划步骤 · ' + stage.reason }
    }
    const rawSelected = options.models?.[task.role]
    const rawFallback = options.models?.general
    const useSelected = valid(rawSelected)
    const chosenRaw = useSelected ? rawSelected : valid(rawFallback) ? rawFallback : entry
    const parsed = splitModelEffort(chosenRaw)
    const model = parsed.model || entry
    const roleEffort = useSelected ? options.efforts?.[task.role] : options.efforts?.general
    const effort = validEffort(roleEffort) || parsed.effort || ''
    return { ...task, model, effort, fallback: !useSelected }
  }

  return {
    entry, roles, roleHints, allEfforts, effortLabels, defaultEfforts,
    valid, validEffort, splitModelEffort, fitEffort, applyEffort, decide
  }
})()
