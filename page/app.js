(() => {
  const $ = id => document.getElementById(id)
  const engine = globalThis.TaskPilot
  const { entry, roles, roleHints, effortLabels, defaultEfforts, valid, validEffort, fitEffort, decide } = engine
  const standardLevels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
  const sampleTasks = [
    { label: '构思架构', text: '帮我构思一个高并发订单系统的架构方案' },
    { label: '前端页面', text: '用 React 做一个响应式登录页面和表单校验' },
    { label: '后端接口', text: '实现用户权限管理接口与数据库事务' },
    { label: '排错定位', text: '排查服务端接口偶发崩溃的根因' },
    { label: '补充测试', text: '给订单接口补一组集成测试' },
    { label: '代码审核', text: '审查这次前端和后端的改动质量' },
    { label: '标签覆盖', text: '[前端] 顺便看看这个接口文档' }
  ]
  const tagExamples = [
    ['[构思]', 'plan'], ['[调研]', 'explore'], ['[编辑]', 'edit'], ['[前端]', 'frontend'], ['[后端]', 'backend'],
    ['[排错]', 'debug'], ['[测试]', 'test'], ['[审核]', 'review'], ['[文档]', 'docs'], ['[通用]', 'general']
  ]

  const state = {
    options: { enabled: true, followPlan: false, log: false, models: {}, efforts: {}, catalog: [] },
    catalog: [],
    catalogMap: new Map(),
    activeTab: 'roles',
    pickerRole: null,
    pickerTrigger: null,
    pickerQuery: '',
    statusTimer: null,
    toastTimer: null
  }
  const serviceBase = new URL('./', location.href)
  const apiToken = window.__TASK_PILOT_TOKEN__ || ''
  async function request(name, init = {}) {
    const headers = { ...(init.headers || {}), 'x-task-pilot-token': apiToken }
    if (init.body !== undefined) headers['content-type'] = 'application/json'
    const res = await fetch(new URL(name, serviceBase), { ...init, headers, cache: 'no-store' })
    const text = await res.text()
    let data = null
    try { data = text ? JSON.parse(text) : null } catch {}
    if (!res.ok) throw new Error(String(data?.error || text || ('HTTP ' + res.status)))
    return data
  }
  const api = {
    get: () => request('api/options'),
    set: opts => request('api/options', { method: 'POST', body: JSON.stringify(opts) }),
    refresh: () => request('api/refresh', { method: 'POST', body: '{}' })
  }
  let saveTimer = null
  let saveChain = Promise.resolve()
  let savePending = false

  function normalizeCatalog(raw) {
    const list = []
    const map = new Map()
    if (!Array.isArray(raw)) return { list, map }
    for (const item of raw) {
      if (typeof item === 'string') {
        if (!valid(item) || map.has(item)) continue
        const obj = { id: item, name: item.slice(item.indexOf('/') + 1), group: item.slice(0, item.indexOf('/')), levels: [] }
        list.push(obj)
        map.set(item, obj)
      } else if (item && typeof item === 'object' && valid(item.id) && !map.has(item.id)) {
        const levels = Array.isArray(item.levels) ? item.levels.map(validEffort).filter(Boolean) : []
        const obj = {
          id: item.id,
          name: String(item.name || item.id.slice(item.id.indexOf('/') + 1)),
          group: String(item.group || item.id.slice(0, item.id.indexOf('/'))),
          levels
        }
        list.push(obj)
        map.set(item.id, obj)
      }
    }
    return { list, map }
  }

  function setSaveStatus(text, isError) {
    const el = $('saveStatus')
    el.textContent = text || ''
    el.classList.toggle('error', !!isError)
  }

  function showToast(text, isError) {
    const el = $('toast')
    el.textContent = text
    el.className = 'toast' + (isError ? ' error' : '')
    el.hidden = false
    clearTimeout(state.toastTimer)
    state.toastTimer = setTimeout(() => { el.hidden = true }, 2600)
  }

  function levelsForModel(modelId) {
    const item = state.catalogMap.get(modelId)
    if (item && item.levels.length) return item.levels
    return standardLevels
  }

  function modelDisplay(modelId) {
    if (!modelId) return { name: '沿用通用模型', id: state.options.models?.general || entry, missing: false }
    const item = state.catalogMap.get(modelId)
    if (item) return { name: item.name, id: item.id, missing: false }
    return { name: modelId.slice(modelId.indexOf('/') + 1) || modelId, id: modelId, missing: state.catalog.length > 0 }
  }

  function currentPayload() {
    return {
      ...state.options,
      enabled: state.options.enabled !== false,
      followPlan: state.options.followPlan === true,
      log: state.options.log === true,
      models: { ...(state.options.models || {}) },
      efforts: { ...(state.options.efforts || {}) }
    }
  }

  function applyRawOptions(raw) {
    const opts = raw && typeof raw === 'object' ? raw : {}
    const normalized = normalizeCatalog(opts.catalog)
    state.catalog = normalized.list
    state.catalogMap = normalized.map
    state.options = {
      ...opts,
      enabled: opts.enabled !== false,
      followPlan: opts.followPlan === true,
      log: opts.log === true,
      models: { ...(opts.models || {}) },
      efforts: { ...(opts.efforts || {}) },
      catalog: normalized.list
    }
  }

  function scheduleSave() {
    savePending = true
    setSaveStatus('保存中…', false)
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => { saveTimer = null; flushSave() }, 220)
  }

  function flushSave() {
    if (!savePending) return saveChain
    savePending = false
    const payload = currentPayload()
    saveChain = saveChain.then(() => api.set(payload)).then(saved => {
      if (saved && typeof saved === 'object' && !savePending) {
        state.options.catalog = Array.isArray(saved.catalog) ? saved.catalog : state.options.catalog
      }
      setSaveStatus('已保存', false)
      clearTimeout(state.statusTimer)
      state.statusTimer = setTimeout(() => { if (!savePending) setSaveStatus('', false) }, 1800)
    }).catch(error => {
      setSaveStatus('保存失败', true)
      showToast('保存失败：' + String(error?.message || error), true)
    })
    return saveChain
  }

  async function settleSaves() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null }
    if (savePending) flushSave()
    await saveChain
  }

  function setActiveTab(name) {
    closePicker()
    state.activeTab = name
    for (const tab of document.querySelectorAll('.tab')) {
      const on = tab.dataset.tab === name
      tab.classList.toggle('active', on)
      tab.setAttribute('aria-selected', String(on))
    }
    for (const panel of document.querySelectorAll('.panel')) {
      const on = panel.dataset.panel === name
      panel.classList.toggle('active', on)
      panel.hidden = !on
    }
  }

  function renderHeader() {
    const active = state.options.enabled !== false
    const pill = $('liveStatus')
    pill.className = 'status-pill ' + (active ? 'on' : 'off')
    $('liveStatusText').textContent = active ? '自动路由中' : '已暂停'

    const setSwitch = (id, value) => {
      const btn = $(id)
      btn.setAttribute('aria-pressed', String(!!value))
      btn.setAttribute('aria-checked', String(!!value))
    }
    setSwitch('enabledToggle', state.options.enabled !== false)
    setSwitch('followPlanToggle', state.options.followPlan === true)
    setSwitch('logToggle', state.options.log === true)

    const configured = Object.keys(roles).filter(r => valid(state.options.models?.[r])).length
    const effortCount = Object.keys(roles).filter(r => !!validEffort(state.options.efforts?.[r])).length
    const uniqueModels = new Set(Object.keys(roles).map(r => state.options.models?.[r]).filter(valid)).size

    $('rolesBadge').textContent = String(configured)
    $('catalogBadge').textContent = String(state.catalog.length)
    $('catalogCount').textContent = String(state.catalog.length)
    $('statConfigured').textContent = String(configured)
    $('statEfforts').textContent = String(effortCount)
    $('statCatalog').textContent = String(state.catalog.length)
    $('statUnique').textContent = String(uniqueModels)
  }

  function makeChevronSvg() {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    svg.setAttribute('class', 'picker-chevron')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('fill', 'none')
    svg.setAttribute('stroke', 'currentColor')
    svg.setAttribute('stroke-width', '2')
    svg.setAttribute('stroke-linecap', 'round')
    svg.setAttribute('stroke-linejoin', 'round')
    svg.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', 'm6 9 6 6 6-6')
    svg.appendChild(path)
    return svg
  }

  function renderRoles() {
    const container = $('roleList')
    container.replaceChildren()
    for (const [role, title] of Object.entries(roles)) {
      const row = document.createElement('div')
      row.className = 'role-row'
      row.dataset.role = role

      const meta = document.createElement('div')
      meta.className = 'role-meta'
      const titleLine = document.createElement('div')
      titleLine.className = 'role-title-line'
      const nameEl = document.createElement('span')
      nameEl.className = 'role-name'
      nameEl.textContent = title
      const tagEl = document.createElement('span')
      tagEl.className = 'role-tag'
      tagEl.textContent = `[${role}]`
      titleLine.append(nameEl, tagEl)
      const descEl = document.createElement('p')
      descEl.className = 'role-desc'
      descEl.textContent = roleHints[role] || ''
      meta.append(titleLine, descEl)

      const currentModel = state.options.models?.[role] || ''
      const info = modelDisplay(currentModel)
      const trigger = document.createElement('button')
      trigger.type = 'button'
      trigger.className = 'picker-trigger' + (info.missing ? ' missing' : '')
      trigger.id = `model-${role}`
      trigger.dataset.role = role
      trigger.setAttribute('aria-haspopup', 'listbox')
      trigger.setAttribute('aria-expanded', String(state.pickerRole === role))
      if (info.missing) trigger.title = '该模型不在上次同步的目录中：' + currentModel
      const copy = document.createElement('span')
      copy.className = 'picker-trigger-copy'
      const val = document.createElement('span')
      val.className = 'picker-value'
      val.textContent = info.name
      const sub = document.createElement('span')
      sub.className = 'picker-sub'
      sub.textContent = info.id
      copy.append(val, sub)
      trigger.append(copy, makeChevronSvg())
      trigger.addEventListener('click', ev => {
        ev.stopPropagation()
        if (state.pickerRole === role) closePicker()
        else openPicker(role, trigger)
      })

      const effortSelect = document.createElement('select')
      effortSelect.className = 'effort-select'
      effortSelect.id = `effort-${role}`
      effortSelect.setAttribute('aria-label', `${title} 思考强度`)
      const currentEffort = validEffort(state.options.efforts?.[role])
      const effectiveModel = currentModel || state.options.models?.general || ''
      const levels = levelsForModel(effectiveModel)
      const optionValues = ['']
      for (const lv of levels) {
        if (!optionValues.includes(lv)) optionValues.push(lv)
      }
      if (!optionValues.includes('none')) optionValues.splice(1, 0, 'none')
      if (currentEffort && !optionValues.includes(currentEffort)) optionValues.push(currentEffort)

      for (const lv of optionValues) {
        const opt = document.createElement('option')
        opt.value = lv
        opt.textContent = effortLabels[lv] || lv
        if (lv === currentEffort) opt.selected = true
        effortSelect.appendChild(opt)
      }
      effortSelect.classList.toggle('active', !!currentEffort)
      effortSelect.addEventListener('change', () => {
        const next = validEffort(effortSelect.value)
        state.options.efforts = { ...(state.options.efforts || {}), [role]: next }
        effortSelect.classList.toggle('active', !!next)
        renderHeader()
        renderPreview()
        scheduleSave(false)
      })

      row.append(meta, trigger, effortSelect)
      container.appendChild(row)
    }
  }

  function positionPicker(trigger) {
    const menu = $('sharedPickerMenu')
    const rect = trigger.getBoundingClientRect()
    const width = Math.max(rect.width, 300)
    const maxLeft = Math.max(10, window.innerWidth - width - 10)
    const left = Math.min(Math.max(10, rect.left), maxLeft)
    menu.style.width = `${Math.min(width, window.innerWidth - 20)}px`
    menu.style.left = `${left}px`
    const spaceBelow = window.innerHeight - rect.bottom - 12
    if (spaceBelow < 240 && rect.top > spaceBelow) {
      menu.style.top = 'auto'
      menu.style.bottom = `${window.innerHeight - rect.top + 5}px`
    } else {
      menu.style.bottom = 'auto'
      menu.style.top = `${rect.bottom + 5}px`
    }
  }

  function openPicker(role, trigger) {
    if (state.pickerTrigger) state.pickerTrigger.setAttribute('aria-expanded', 'false')
    state.pickerRole = role
    state.pickerTrigger = trigger
    state.pickerQuery = ''
    trigger.setAttribute('aria-expanded', 'true')
    const menu = $('sharedPickerMenu')
    const search = $('sharedPickerSearch')
    search.value = ''
    menu.hidden = false
    positionPicker(trigger)
    renderPickerOptions()
    search.focus()
  }

  function closePicker() {
    if (!state.pickerRole) return
    if (state.pickerTrigger) state.pickerTrigger.setAttribute('aria-expanded', 'false')
    state.pickerRole = null
    state.pickerTrigger = null
    const menu = $('sharedPickerMenu')
    if (menu) menu.hidden = true
  }

  function selectModelForRole(role, modelId) {
    const nextModels = { ...(state.options.models || {}) }
    const nextEfforts = { ...(state.options.efforts || {}) }
    if (!modelId) {
      delete nextModels[role]
    } else {
      nextModels[role] = modelId
      const curEffort = validEffort(nextEfforts[role])
      if (curEffort && curEffort !== 'none') {
        const item = state.catalogMap.get(modelId)
        if (item && item.levels.length && !item.levels.includes(curEffort)) {
          const fitted = fitEffort(curEffort, item.levels)
          nextEfforts[role] = fitted
          showToast(`已将思考强度适配为 ${fitted}`)
        }
      }
    }
    state.options.models = nextModels
    state.options.efforts = nextEfforts
    closePicker()
    render()
    scheduleSave(false)
  }

  function renderPickerOptions() {
    const list = $('sharedPickerOptions')
    list.replaceChildren()
    const role = state.pickerRole
    if (!role) return
    const current = state.options.models?.[role] || ''
    const q = state.pickerQuery.trim().toLowerCase()

    if (role !== 'general' && !q) {
      const clearBtn = document.createElement('button')
      clearBtn.type = 'button'
      clearBtn.className = 'model-option' + (!current ? ' selected' : '')
      clearBtn.setAttribute('role', 'option')
      clearBtn.dataset.value = ''
      clearBtn.setAttribute('aria-selected', String(!current))
      const n = document.createElement('span')
      n.className = 'model-option-name'
      n.textContent = '沿用通用模型'
      const idEl = document.createElement('span')
      idEl.className = 'model-option-id'
      idEl.textContent = state.options.models?.general || entry
      clearBtn.append(n, idEl)
      clearBtn.addEventListener('click', () => selectModelForRole(role, ''))
      list.appendChild(clearBtn)
    }

    const grouped = new Map()
    for (const item of state.catalog) {
      if (q && !(item.id + ' ' + item.name + ' ' + item.group).toLowerCase().includes(q)) continue
      if (!grouped.has(item.group)) grouped.set(item.group, [])
      grouped.get(item.group).push(item)
    }

    for (const [groupName, items] of grouped) {
      const head = document.createElement('div')
      head.className = 'picker-group'
      head.textContent = groupName
      list.appendChild(head)
      for (const item of items) {
        const btn = document.createElement('button')
        btn.type = 'button'
        btn.className = 'model-option' + (item.id === current ? ' selected' : '')
        btn.dataset.value = item.id
        btn.setAttribute('role', 'option')
        btn.setAttribute('aria-selected', String(item.id === current))
        const n = document.createElement('span')
        n.className = 'model-option-name'
        n.textContent = item.name
        const idEl = document.createElement('span')
        idEl.className = 'model-option-id'
        idEl.textContent = item.id
        const badge = document.createElement('span')
        badge.className = 'model-kind' + (item.levels.length ? ' accent' : '')
        badge.textContent = item.levels.length ? `${item.levels.length} 档强度` : (item.id.startsWith('group/') ? '路由组' : '标准')
        btn.append(n, idEl, badge)
        btn.addEventListener('click', () => selectModelForRole(role, item.id))
        list.appendChild(btn)
      }
    }

    const rawQuery = state.pickerQuery.trim()
    if (rawQuery && valid(rawQuery) && !state.catalogMap.has(rawQuery)) {
      const custom = document.createElement('button')
      custom.type = 'button'
      custom.className = 'model-option'
      custom.dataset.value = rawQuery
      custom.setAttribute('role', 'option')
      const n = document.createElement('span')
      n.className = 'model-option-name'
      n.textContent = '使用自定义模型 ID'
      const idEl = document.createElement('span')
      idEl.className = 'model-option-id'
      idEl.textContent = rawQuery
      custom.append(n, idEl)
      custom.addEventListener('click', () => selectModelForRole(role, rawQuery))
      list.appendChild(custom)
    }

    if (!list.childElementCount) {
      const empty = document.createElement('div')
      empty.className = 'picker-empty'
      empty.textContent = state.catalog.length ? '没有匹配的模型（可直接输入 provider/model）' : '暂无候选，请点击右上角刷新'
      list.appendChild(empty)
    }
  }

  function renderPreview() {
    const text = $('previewInput').value
    if (state.options.enabled === false) {
      $('pvRole').textContent = '已暂停'
      $('pvReason').textContent = '自动选模已关闭'
      $('pvModel').textContent = entry
      $('pvEffort').textContent = '跟随客户端'
      $('pvNote').textContent = '打开「路由设置 → 自动选模」后生效。'
      return
    }
    const route = decide({ input: text }, state.options)
    $('pvRole').textContent = `${roles[route.role]} [${route.role}]`
    $('pvReason').textContent = route.reason
    $('pvModel').textContent = route.model
    $('pvEffort').textContent = effortLabels[route.effort] || route.effort || '跟随客户端'
    $('pvNote').textContent = route.fallback
      ? '当前分工未单独指定模型，已自动回退到通用模型。'
      : (route.effort ? `网关会将思考强度设为 ${route.effort}（若模型不支持则自动适配到最接近档位）。` : '本次沿用客户端自身选择的思考强度。')
  }

  function renderStatic() {
    const chips = $('sampleChips')
    chips.replaceChildren()
    for (const item of sampleTasks) {
      const btn = document.createElement('button')
      btn.type = 'button'
      btn.className = 'chip'
      btn.textContent = item.label
      btn.addEventListener('click', () => {
        $('previewInput').value = item.text
        renderPreview()
      })
      chips.appendChild(btn)
    }
    const tags = $('tagGrid')
    tags.replaceChildren()
    for (const [cn, en] of tagExamples) {
      const pill = document.createElement('span')
      pill.className = 'tag-pill'
      const code = document.createElement('code')
      code.textContent = cn
      const label = document.createElement('span')
      label.textContent = `[${en}]`
      pill.append(code, label)
      tags.appendChild(pill)
    }
  }

  function render() {
    renderHeader()
    renderRoles()
    renderPreview()
  }

  async function loadOptions(showFeedback) {
    try {
      const raw = await api.get()
      applyRawOptions(raw)
      $('loadingState').hidden = true
      $('errorState').hidden = true
      $('appContent').hidden = false
      render()
      if (showFeedback) showToast('已重新读取配置')
    } catch (error) {
      $('loadingState').hidden = true
      $('errorState').hidden = false
      $('errorMessage').textContent = '读取配置失败：' + String(error?.message || error)
    }
  }

  async function refreshCatalog() {
    const btn = $('refreshBtn')
    if (btn.disabled) return
    btn.disabled = true
    btn.classList.add('loading')
    setSaveStatus('扫描模型…', false)
    try {
      await settleSaves()
      const raw = await api.refresh()
      applyRawOptions(raw)
      render()
      setSaveStatus('已刷新', false)
      clearTimeout(state.statusTimer)
      state.statusTimer = setTimeout(() => setSaveStatus('', false), 2000)
      showToast('模型目录已刷新')
    } catch (error) {
      setSaveStatus('刷新失败', true)
      showToast('刷新失败：' + String(error?.message || error), true)
    } finally {
      btn.disabled = false
      btn.classList.remove('loading')
    }
  }

  function bindEvents() {
    for (const tab of document.querySelectorAll('.tab')) {
      tab.addEventListener('click', () => setActiveTab(tab.dataset.tab))
      tab.addEventListener('keydown', ev => {
        if (ev.key !== 'ArrowRight' && ev.key !== 'ArrowLeft') return
        const tabs = [...document.querySelectorAll('.tab')]
        const idx = tabs.indexOf(tab)
        const next = tabs[(idx + (ev.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]
        next.focus()
        setActiveTab(next.dataset.tab)
      })
    }

    const toggle = key => () => {
      state.options[key] = key === 'enabled' ? state.options.enabled === false : !state.options[key]
      renderHeader()
      renderPreview()
      scheduleSave(false)
    }
    $('enabledToggle').addEventListener('click', toggle('enabled'))
    $('followPlanToggle').addEventListener('click', toggle('followPlan'))
    $('logToggle').addEventListener('click', toggle('log'))

    $('applyRecommendedEfforts').addEventListener('click', () => {
      const next = { ...(state.options.efforts || {}) }
      for (const role of Object.keys(roles)) {
        const modelId = state.options.models?.[role] || state.options.models?.general || ''
        const item = state.catalogMap.get(modelId)
        const want = defaultEfforts[role] || ''
        next[role] = item && item.levels.length ? fitEffort(want, item.levels) : want
      }
      state.options.efforts = next
      render()
      scheduleSave(false)
      showToast('已套用推荐思考强度')
    })

    $('clearAllEfforts').addEventListener('click', () => {
      const next = {}
      for (const role of Object.keys(roles)) next[role] = ''
      state.options.efforts = next
      render()
      scheduleSave(false)
      showToast('已全部设为跟随客户端')
    })

    $('openRolesBtn').addEventListener('click', () => setActiveTab('roles'))
    $('previewInput').addEventListener('input', renderPreview)
    $('refreshBtn').addEventListener('click', refreshCatalog)
    $('retryBtn').addEventListener('click', () => loadOptions(false))
    $('sharedPickerSearch').addEventListener('input', ev => {
      state.pickerQuery = ev.target.value
      renderPickerOptions()
    })

    document.addEventListener('click', ev => {
      if (!state.pickerRole) return
      const menu = $('sharedPickerMenu')
      if (menu.contains(ev.target) || state.pickerTrigger?.contains(ev.target)) return
      closePicker()
    })
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && state.pickerRole) {
        const trigger = state.pickerTrigger
        closePicker()
        trigger?.focus()
      }
    })
    window.addEventListener('resize', () => {
      if (state.pickerRole && state.pickerTrigger) positionPicker(state.pickerTrigger)
    })
    window.addEventListener('scroll', () => {
      if (state.pickerRole && state.pickerTrigger) positionPicker(state.pickerTrigger)
    }, true)
  }

  async function init() {
    renderStatic()
    bindEvents()
    await loadOptions(false)
  }

  init().catch(error => {
    $('loadingState').hidden = true
    $('errorState').hidden = false
    $('errorMessage').textContent = '初始化失败：' + String(error?.message || error)
  })
})()
