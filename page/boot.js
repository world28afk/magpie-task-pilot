// Magpie plugin tab entry: forward the frame to the plugin's local service,
// carrying the window theme so the service page matches the host.
(async () => {
  let port = 3438
  let service = ''
  let theme = null
  try { theme = await window.magpie?.ready } catch {}
  try {
    const s = window.magpie?.service
    if (typeof s === 'string' && /^https?:\/\//.test(s)) service = s
  } catch {}
  try {
    const o = await window.magpie?.options?.get?.()
    const p = Number(o?.servicePort)
    if (Number.isFinite(p) && p > 0 && p < 65536) port = p
  } catch {}
  const base = (service || `http://127.0.0.1:${port}`).replace(/\/+$/, '')
  const hash = theme ? '#theme=' + encodeURIComponent(JSON.stringify(theme)) : ''
  const said = document.getElementById('said')
  const go = () => { try { location.replace(base + '/' + hash) } catch {} }
  if (said) said.textContent = '正在连接 ' + base + ' …'
  go()
  let tries = 0
  const timer = setInterval(() => {
    tries += 1
    if (tries > 20) { clearInterval(timer); return }
    if (said) said.textContent = `正在等待 Task Pilot 本地服务启动… (${tries}/20)`
    go()
  }, 1500)
})()
