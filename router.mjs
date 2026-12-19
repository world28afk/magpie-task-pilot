import './page/engine.js'

export function onRequest(body, ctx) {
  const engine = globalThis.TaskPilot
  const options = ctx.options || {}
  // Respect both the client's selection and rewrites by earlier middleware.
  if (options.enabled === false || body.model !== engine.entry || (ctx.model && ctx.model !== engine.entry)) return
  const decision = engine.decide(body, options)
  let targetModel = decision.model
  let appliedEffort = false
  if (decision.effort && targetModel !== engine.entry) {
    const applied = engine.applyEffort(body, ctx.protocol, targetModel, decision.effort)
    targetModel = applied.model
    appliedEffort = applied.changedEffort
  }
  if (options.log === true) {
    const level = decision.effort ? ` (${decision.effort})` : ''
    console.log('[task-pilot] ' + decision.role + ' -> ' + targetModel + level)
  }
  if (targetModel === body.model && !appliedEffort) return
  body.model = targetModel
  return body
}
