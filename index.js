/**
 * Host half of the session mode switch plugin.
 *
 * DSH locks a session's Agent preset once a turn has started. This plugin
 * exposes a same-origin HTTP API that lets the user deliberately switch the
 * preset of an idle live session. It calls the registry's public recompose()
 * path and records the new preset in the session log, mirroring what the
 * registry's select() does before the lock is set.
 */
export const name = 'mode-switch'
export const inject = ['webServer', 'agentPresets', 'agents']

const PREFIX = '/api/mode-switch'

function sendJson(res, status, body) {
  const bytes = Buffer.from(JSON.stringify(body), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(bytes.length),
    'cache-control': 'no-store',
  })
  res.end(bytes)
}

function sameOrigin(req) {
  const headers = req.headers ?? {}
  const site = headers['sec-fetch-site']
  if (site === 'cross-site' || site === 'same-site') return false
  const origin = headers.origin
  if (origin === undefined || origin === '') return true
  try {
    return new URL(origin).host === headers.host
  } catch {
    return false
  }
}

function isJsonRequest(req) {
  return String(req.headers?.['content-type'] || '').toLowerCase().startsWith('application/json')
}

function readBody(req, maxBytes = 64 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > maxBytes) {
        reject(new Error('请求体过大'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve(text.trim() === '' ? {} : JSON.parse(text))
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

export function apply(ctx) {
  // Per-session switch serialization: two click events must not race recompose().
  const switches = new Map()

  ctx.effect(() => ctx.webServer.register({
    kind: 'prefix',
    path: PREFIX,
    auth: 'required',
    handler: async (req, res) => {
      if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, error: '跨源请求已拒绝' })
      const url = new URL(req.url ?? '/', 'http://localhost')
      const route = url.pathname.slice(PREFIX.length) || '/'

      try {
        if (route === '/state' && req.method === 'GET') {
          const sessionId = url.searchParams.get('session') || ''
          if (sessionId === '') return sendJson(res, 400, { ok: false, error: '缺少 session' })

          let roster
          try {
            roster = await ctx.agentPresets.remoteExportList()
          } catch (error) {
            return sendJson(res, 500, { ok: false, error: '读取模式列表失败：' + String(error?.message || error) })
          }
          const presets = (roster.presets || []).map((p) => ({
            id: p.id,
            name: p.name || p.id,
            description: p.description || '',
            isDefault: !!p.isDefault,
            broken: p.broken || null,
          }))

          const agent = ctx.agents.get(sessionId)
          if (agent === undefined) {
            return sendJson(res, 200, { ok: true, live: false, current: '', composed: '', running: false, presets })
          }
          const recorded = ctx.agentPresets.presetForSession(agent.session) || ''
          const composed = ctx.agentPresets.composedPreset(agent.ctx) || ''
          const boundary = ctx.agents.turnBoundaryOf(agent.session)
          return sendJson(res, 200, {
            ok: true,
            live: true,
            current: recorded || composed,
            composed,
            running: boundary.openTurnStartSeq !== null,
            presets,
          })
        }

        if (route === '/switch' && req.method === 'POST') {
          if (!isJsonRequest(req)) return sendJson(res, 415, { ok: false, error: '只接受 application/json 请求体' })
          let body
          try {
            body = await readBody(req)
          } catch (error) {
            return sendJson(res, 400, { ok: false, error: '请求体不是合法 JSON：' + String(error?.message || error) })
          }
          const sessionId = typeof body.sessionId === 'string' ? body.sessionId : ''
          const preset = typeof body.preset === 'string' ? body.preset : ''
          if (sessionId === '' || preset === '') return sendJson(res, 400, { ok: false, error: 'sessionId 和 preset 必填' })

          const agent = ctx.agents.get(sessionId)
          if (agent === undefined) {
            return sendJson(res, 404, { ok: false, error: '当前会话未激活，请先打开该会话' })
          }

          let resolved
          try {
            resolved = await ctx.agentPresets.resolve(preset)
          } catch (error) {
            return sendJson(res, 400, { ok: false, error: '未知模式：' + preset })
          }
          if (resolved && typeof resolved.broken === 'string') {
            return sendJson(res, 400, { ok: false, error: '模式不可用：' + resolved.broken })
          }

          const run = (switches.get(sessionId) ?? Promise.resolve()).then(async () => {
            const boundary = ctx.agents.turnBoundaryOf(agent.session)
            if (boundary.openTurnStartSeq !== null) {
              throw new Error('当前回合仍在运行，请等本回合结束后再切换')
            }
            const current = ctx.agentPresets.composedPreset(agent.ctx) || ''
            const recorded = ctx.agentPresets.presetForSession(agent.session) || ''
            if (current === preset && recorded === preset) return preset
            const bound = await ctx.agentPresets.recompose(agent.ctx, preset)
            agent.session.append('agent-preset/selected', { agentPreset: bound.id })
            return bound.id
          })
          const guard = run.catch(() => undefined)
          switches.set(sessionId, guard)
          try {
            const committed = await run
            return sendJson(res, 200, { ok: true, sessionId, preset: committed })
          } catch (error) {
            return sendJson(res, 500, { ok: false, error: String(error?.message || error) })
          } finally {
            if (switches.get(sessionId) === guard) switches.delete(sessionId)
          }
        }

        return sendJson(res, 404, { ok: false, error: 'not found' })
      } catch (error) {
        try {
          return sendJson(res, 500, { ok: false, error: String(error?.message || error) })
        } catch {
          // response may already be gone
        }
      }
    },
  }), 'dsh-mode-switch: HTTP API')
}
