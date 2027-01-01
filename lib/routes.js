/**
 * Host HTTP routes for the Learning Loop management panel.
 *
 * Every route is an exact `webServer` registration with the host's default
 * `auth: 'required'` policy, so `webserver/authorize` (Host/Origin fence plus
 * browser login) runs before the handler. Mutation bodies must be JSON, which
 * keeps them out of the browser's simple cross-site form/fetch shapes, and
 * approvals are handled by the same user-only gate as `/curator approve`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { messageOf } from './util.js'

export const API_PREFIX = '/learning-loop/api'
export const MAX_BODY_BYTES = 64 * 1024
export const SETTINGS_MAX_BODY_BYTES = 512 * 1024
export const MEMORY_KINDS = ['fact', 'preference', 'rule', 'lesson', 'procedure', 'state', 'note']
export const MEMORY_TARGETS = ['user', 'workspace']

function httpError(status, message, headers) {
  const error = new Error(message)
  error.status = status
  if (headers) error.headers = headers
  return error
}

function sendJson(response, status, payload, headers = {}) {
  if (response.writableEnded) return
  const body = JSON.stringify(payload)
  response.writeHead(status, {
    'cache-control': 'no-store',
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'x-content-type-options': 'nosniff',
    ...headers,
  })
  response.end(body)
}

function ensureMethod(request, allowed) {
  const method = String(request.method || 'GET').toUpperCase()
  if (!allowed.includes(method)) throw httpError(405, `Method ${method} is not allowed`, { allow: allowed.join(', ') })
  return method
}

function parseUrl(request) {
  try {
    return new URL(request.url || '/', 'http://localhost')
  } catch {
    throw httpError(400, 'Invalid request URL')
  }
}

function parseInteger(params, name, { min, max, fallback }) {
  const raw = params.get(name)
  if (raw === null || raw === '') return fallback
  if (!/^\d+$/.test(raw)) throw httpError(400, `${name} must be an integer`)
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw httpError(400, `${name} must be between ${min} and ${max}`)
  }
  return value
}

function validateId(value, field = 'id') {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw httpError(400, `${field} is missing or invalid`)
  }
  return value
}

function requireJsonContentType(request) {
  const raw = request.headers && request.headers['content-type']
  const type = typeof raw === 'string' ? raw.split(';')[0].trim().toLowerCase() : ''
  if (type !== 'application/json') throw httpError(415, 'Content-Type must be application/json')
}

/** Read a size-capped JSON object body. Oversize or malformed input is rejected without side effects. */
export function readJsonBody(request, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const headers = request.headers || {}
    const declared = headers['content-length']
    if (declared !== undefined) {
      const length = Number(declared)
      if (Number.isFinite(length) && length > maxBytes) {
        try { if (typeof request.resume === 'function') request.resume() } catch {}
        return reject(httpError(413, `Request body exceeds ${maxBytes} bytes`))
      }
    }
    let settled = false
    let size = 0
    const chunks = []
    const fail = (status, message) => {
      if (settled) return
      settled = true
      reject(httpError(status, message))
    }
    const onData = (chunk) => {
      if (settled) return
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
      size += buffer.length
      if (size > maxBytes) {
        chunks.length = 0
        try { if (typeof request.resume === 'function') request.resume() } catch {}
        fail(413, `Request body exceeds ${maxBytes} bytes`)
        return
      }
      chunks.push(buffer)
    }
    const onEnd = () => {
      if (settled) return
      settled = true
      if (size === 0) return resolve({})
      let parsed
      try {
        parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      } catch (error) {
        return reject(httpError(400, `Invalid JSON body: ${messageOf(error)}`))
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return reject(httpError(400, 'Request body must be a JSON object'))
      }
      resolve(parsed)
    }
    const onError = () => fail(400, 'Could not read request body')
    const onAborted = () => fail(400, 'Request was aborted')
    request.on('data', onData)
    request.on('end', onEnd)
    request.on('error', onError)
    request.on('aborted', onAborted)
  })
}

function samePath(left, right) {
  const a = path.resolve(left)
  const b = path.resolve(right)
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b
}

function canonicalDirectory(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 4096) return null
  let resolved
  try { resolved = fs.realpathSync(value) } catch { return null }
  try { if (!fs.statSync(resolved).isDirectory()) return null } catch { return null }
  return resolved
}

/**
 * Resolve the requested workspace against the Host's allowlist. The panel
 * selects a `workspaceId` from `uiApi.workspaces()`; raw `cwd` is accepted
 * only when it canonicalizes to one of those allowed directories.
 */
export function resolveWorkspaceCwd(uiApi, params) {
  const options = uiApi.workspaces()
  const workspaceId = params.get('workspaceId')
  if (workspaceId) {
    const match = options.find(option => option.id === workspaceId)
    if (!match) throw httpError(400, 'Unknown workspaceId')
    return match.path
  }
  const requested = params.get('cwd')
  if (requested) {
    const canonical = canonicalDirectory(requested)
    if (!canonical) throw httpError(400, 'cwd must be an existing directory')
    if (!options.some(option => samePath(option.path, canonical))) {
      throw httpError(403, 'cwd is not an allowed workspace')
    }
    return canonical
  }
  if (options.length > 0) return options[0].path
  return process.cwd()
}

function endpoint(handler) {
  return async (request, response) => {
    try {
      await handler(request, response)
    } catch (error) {
      const status = Number(error && error.status) || 500
      const message = status >= 500 ? `Internal error: ${messageOf(error)}` : messageOf(error)
      if (status >= 500) console.warn(`[learning-loop] UI route failed: ${messageOf(error)}`)
      if (response.writableEnded) return
      sendJson(response, status, { ok: false, error: message }, error && error.headers ? error.headers : undefined)
    }
  }
}

function validateMemoryFilter(params, key, allowed) {
  const value = params.get(key)
  if (value === null || value === '') return undefined
  if (!allowed.includes(value)) throw httpError(400, `${key} is invalid`)
  return value
}

function parseDecisionBody(body) {
  if (body.all === true) {
    if (body.id !== undefined) throw httpError(400, 'Specify either id or all, not both')
    return { all: true }
  }
  if (body.all !== undefined && body.all !== false) throw httpError(400, 'all must be a boolean')
  return { all: false, id: validateId(body.id) }
}

function pendingSummaryList(uiApi) {
  return uiApi.pending()
}

async function handleDecision(uiApi, decision, request, response) {
  ensureMethod(request, ['POST'])
  requireJsonContentType(request)
  const body = await readJsonBody(request)
  const parsed = parseDecisionBody(body)
  const actorId = 'ui'
  if (parsed.all) {
    if (decision === 'approve') {
      const results = uiApi.approveAllPending(actorId)
      return sendJson(response, 200, {
        ok: true,
        action: 'approve',
        all: true,
        results,
        pending: pendingSummaryList(uiApi),
      })
    }
    const ids = uiApi.rejectAllPending(actorId)
    return sendJson(response, 200, {
      ok: true,
      action: 'reject',
      all: true,
      ids,
      pending: pendingSummaryList(uiApi),
    })
  }
  try {
    const result = decision === 'approve'
      ? uiApi.approvePending(parsed.id, actorId)
      : uiApi.rejectPending(parsed.id, actorId)
    return sendJson(response, 200, { ok: true, action: decision, result, pending: pendingSummaryList(uiApi) })
  } catch (error) {
    const message = messageOf(error)
    const status = /No pending write/i.test(message) ? 409 : 422
    throw httpError(status, message)
  }
}

/**
 * Register every panel API route. Returns a single idempotent disposer; a
 * failed route registration removes the routes already registered so the
 * plugin never leaves a partial API behind.
 */
export function registerRoutes({ webServer, uiApi }) {
  if (!webServer || typeof webServer.register !== 'function') {
    throw new Error('webServer.register is unavailable')
  }
  if (!uiApi || typeof uiApi.snapshot !== 'function' || typeof uiApi.workspaces !== 'function') {
    throw new Error('learning-loop UI API is unavailable')
  }
  const disposers = []
  const add = (pathname, handler) => {
    const dispose = webServer.register({
      kind: 'exact',
      path: pathname,
      auth: 'required',
      handler: endpoint(handler),
    })
    if (typeof dispose === 'function') disposers.push(dispose)
  }
  let disposed = false
  const disposeAll = () => {
    if (disposed) return
    disposed = true
    while (disposers.length > 0) {
      const dispose = disposers.pop()
      try { dispose() } catch {}
    }
  }

  try {
    add(`${API_PREFIX}/snapshot`, async (request, response) => {
      ensureMethod(request, ['GET'])
      const url = parseUrl(request)
      const cwd = resolveWorkspaceCwd(uiApi, url.searchParams)
      sendJson(response, 200, { ok: true, snapshot: uiApi.snapshot(cwd) })
    })

    add(`${API_PREFIX}/workspaces`, async (request, response) => {
      ensureMethod(request, ['GET'])
      sendJson(response, 200, { ok: true, workspaces: uiApi.workspaces() })
    })

    add(`${API_PREFIX}/memory/status`, async (request, response) => {
      ensureMethod(request, ['GET'])
      const url = parseUrl(request)
      const cwd = resolveWorkspaceCwd(uiApi, url.searchParams)
      sendJson(response, 200, { ok: true, cwd, status: uiApi.memoryStatus(cwd) })
    })

    add(`${API_PREFIX}/memory/search`, async (request, response) => {
      ensureMethod(request, ['GET'])
      const url = parseUrl(request)
      const cwd = resolveWorkspaceCwd(uiApi, url.searchParams)
      const params = url.searchParams
      const query = params.get('q') || ''
      if (query.length > 500) throw httpError(400, 'q must be at most 500 characters')
      const target = validateMemoryFilter(params, 'target', MEMORY_TARGETS)
      const kind = validateMemoryFilter(params, 'kind', MEMORY_KINDS)
      const topK = parseInteger(params, 'topK', { min: 1, max: 20, fallback: 10 })
      const results = uiApi.memorySearch(query, {
        cwd,
        ...(target ? { target } : {}),
        ...(kind ? { kind } : {}),
        topK,
      })
      sendJson(response, 200, { ok: true, cwd, query, results })
    })

    add(`${API_PREFIX}/memory/get`, async (request, response) => {
      ensureMethod(request, ['GET'])
      const url = parseUrl(request)
      const cwd = resolveWorkspaceCwd(uiApi, url.searchParams)
      const id = validateId(url.searchParams.get('id'))
      const record = uiApi.memoryGet(id, cwd)
      if (!record) throw httpError(404, `Memory "${id}" was not found.`)
      sendJson(response, 200, { ok: true, cwd, record })
    })

    add(`${API_PREFIX}/pending`, async (request, response) => {
      ensureMethod(request, ['GET'])
      sendJson(response, 200, { ok: true, items: uiApi.pending({ details: true }) })
    })

    add(`${API_PREFIX}/pending/approve`, async (request, response) => {
      await handleDecision(uiApi, 'approve', request, response)
    })

    add(`${API_PREFIX}/pending/reject`, async (request, response) => {
      await handleDecision(uiApi, 'reject', request, response)
    })

    add(`${API_PREFIX}/reviews`, async (request, response) => {
      ensureMethod(request, ['GET'])
      const url = parseUrl(request)
      const limit = parseInteger(url.searchParams, 'limit', { min: 1, max: 100, fallback: 20 })
      sendJson(response, 200, { ok: true, reviews: uiApi.reviews(limit) })
    })

    add(`${API_PREFIX}/audit`, async (request, response) => {
      ensureMethod(request, ['GET'])
      const url = parseUrl(request)
      const limit = parseInteger(url.searchParams, 'limit', { min: 1, max: 200, fallback: 50 })
      sendJson(response, 200, { ok: true, entries: uiApi.audit(limit) })
    })

    add(`${API_PREFIX}/skills`, async (request, response) => {
      ensureMethod(request, ['GET'])
      sendJson(response, 200, { ok: true, skills: uiApi.skills() })
    })

    add(`${API_PREFIX}/models`, async (request, response) => {
      ensureMethod(request, ['GET'])
      sendJson(response, 200, { ok: true, ...(await uiApi.models()) })
    })

    add(`${API_PREFIX}/settings`, async (request, response) => {
      const method = ensureMethod(request, ['GET', 'PUT'])
      if (method === 'GET') {
        sendJson(response, 200, { ok: true, ...uiApi.settings() })
        return
      }
      requireJsonContentType(request)
      const body = await readJsonBody(request, SETTINGS_MAX_BODY_BYTES)
      if (!Object.prototype.hasOwnProperty.call(body, 'settings') || body.settings === undefined) {
        throw httpError(400, 'Request body must include settings')
      }
      sendJson(response, 200, { ok: true, ...uiApi.updateSettings(body.settings) })
    })

    add(`${API_PREFIX}/settings/reset`, async (request, response) => {
      ensureMethod(request, ['POST'])
      requireJsonContentType(request)
      await readJsonBody(request, SETTINGS_MAX_BODY_BYTES)
      sendJson(response, 200, { ok: true, ...uiApi.resetSettings() })
    })
  } catch (error) {
    disposeAll()
    throw error
  }
  return disposeAll
}
