// Plugin host entry: keeps the Task Pilot local page service running.
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { startTaskPilotService } from './service.mjs'

const root = dirname(fileURLToPath(import.meta.url))

function portOption(value) {
  const n = Number(value)
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : 0
}

export async function TaskPilotPlugin(_input, options = {}) {
  const port = portOption(options?.servicePort) || portOption(process.env.TASK_PILOT_SERVICE_PORT) || 3438
  try {
    startTaskPilotService({ port })
  } catch (error) {
    try { console.error('[task-pilot] service failed:', error?.message || error) } catch {}
  }
  return {}
}

export default TaskPilotPlugin
