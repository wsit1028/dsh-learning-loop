import fs from 'node:fs'
import {
  entriesFromMarkdown,
  readText,
  readJsonLines,
  writeJsonLinesAtomic,
  normalizeMemoryText,
  newId,
  nowIso,
  resolveCwd,
  estimateTokens,
  truncateText,
  scanForSecrets,
  messageOf,
} from './util.js'

const KINDS = ['fact', 'preference', 'rule', 'lesson', 'procedure', 'state', 'note']
const DAY_MS = 86400000

const MEMORY_OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      message: { type: 'string' },
    },
    required: ['ok', 'message'],
  },
  render(_args, value) {
    const message = value && typeof value === 'object' && typeof value.message === 'string' ? value.message : ''
    return [{ type: 'text', text: message }]
  },
}

function memoryOutput(message) {
  return { ok: true, message }
}

function asRecord(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('arguments must be an object')
  return args
}

function requireString(args, key) {
  const value = args[key]
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${key} must be a non-empty string`)
  return value
}

function optionalString(args, key) {
  if (args[key] === undefined || args[key] === null) return undefined
  if (typeof args[key] !== 'string') throw new Error(`${key} must be a string`)
  return args[key]
}

function normalizeKind(value, fallback = 'fact') {
  const kind = value === undefined || value === null ? fallback : String(value).trim().toLowerCase()
  if (!KINDS.includes(kind)) throw new Error(`kind must be one of ${KINDS.join(', ')}`)
  return kind
}

function normalizeTags(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('tags must be an array of strings')
  const tags = []
  const seen = new Set()
  for (const raw of value) {
    if (typeof raw !== 'string') throw new Error('tags must be an array of strings')
    const tag = raw.trim().toLowerCase()
    if (!tag) continue
    if (tag.length > 32) throw new Error('each tag must be at most 32 characters')
    if (!seen.has(tag)) {
      seen.add(tag)
      tags.push(tag)
    }
  }
  if (tags.length > 12) throw new Error('at most 12 tags are allowed')
  return tags
}

function normalizeImportance(value, fallback = 0.5) {
  if (value === undefined || value === null) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) throw new Error('importance must be a number between 0 and 1')
  return value
}

function normalizeTtlInput(value) {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error('ttl_days must be a positive number or null')
  return value
}

function normalizeSupersedes(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw new Error('supersedes must be an array of memory ids')
  return value.map(item => {
    if (typeof item !== 'string' || !item.trim()) throw new Error('supersedes must be an array of memory ids')
    return item.trim()
  })
}

function normalizeTarget(value, required) {
  if (value === undefined || value === null) {
    if (required) throw new Error('target must be "user" or "workspace"')
    return undefined
  }
  if (value !== 'user' && value !== 'workspace') throw new Error('target must be "user" or "workspace"')
  return value
}

function normalizeForCompare(text) {
  return String(text || '').trim().toLowerCase().replace(/\s+/g, ' ')
}

function isActive(record, now = Date.now()) {
  if (!record || record.deletedAt || record.supersededBy) return false
  if (record.expiresAt) {
    const expires = Date.parse(record.expiresAt)
    if (Number.isFinite(expires) && expires <= now) return false
  }
  return true
}

function tokenize(text) {
  const lower = String(text || '').toLowerCase()
  const tokens = []
  for (const match of lower.matchAll(/[a-z0-9_]{2,}/g)) tokens.push(match[0])
  for (const run of lower.match(/[\u3400-\u9fff]+/g) || []) {
    if (run.length === 1) tokens.push(run)
    else for (let index = 0; index < run.length - 1; index++) tokens.push(run.slice(index, index + 2))
  }
  return tokens
}

function termFrequency(tokens) {
  const map = new Map()
  for (const token of tokens) map.set(token, (map.get(token) || 0) + 1)
  return map
}

function summarizeContent(record, maxChars = 140) {
  const raw = typeof record.summary === 'string' && record.summary.trim() ? record.summary : record.content
  return truncateText(String(raw || '').replace(/\s+/g, ' ').trim(), maxChars)
}

function formatRecordMeta(record) {
  const flags = []
  if (record.supersededBy) flags.push(`supersededBy=${record.supersededBy}`)
  if (record.deletedAt) flags.push(`deletedAt=${record.deletedAt}`)
  if (record.expiresAt) flags.push(`expiresAt=${record.expiresAt}`)
  if (record.supersedes && record.supersedes.length > 0) flags.push(`supersedes=${record.supersedes.join(',')}`)
  return `id=${record.id}; scope=${record.scope}; kind=${record.kind}; tags=${(record.tags || []).join(',') || '-'}; importance=${record.importance ?? 0.5}; createdAt=${record.createdAt || '-'}; lastUsedAt=${record.lastUsedAt || '-'}; useCount=${record.useCount || 0}; viewCount=${record.viewCount || 0}${flags.length ? `; ${flags.join('; ')}` : ''}`
}

function formatFullRecord(record) {
  return `${formatRecordMeta(record)}\n\n${record.content}`
}

function normalizeMutationArgs(action, rawArgs) {
  const args = asRecord(rawArgs)
  if (action === 'add') {
    const target = normalizeTarget(args.target, true)
    const content = normalizeMemoryText(requireString(args, 'content'))
    if (!content) throw new Error('content must not be blank')
    return {
      action,
      target,
      content,
      kind: normalizeKind(args.kind),
      tags: normalizeTags(args.tags),
      importance: normalizeImportance(args.importance),
      ttl_days: normalizeTtlInput(args.ttl_days),
      supersedes: normalizeSupersedes(args.supersedes),
    }
  }
  if (action === 'update') {
    const id = requireString(args, 'id')
    const normalized = { action, id, target: normalizeTarget(args.target, false) }
    const content = optionalString(args, 'content')
    if (content !== undefined) {
      const text = normalizeMemoryText(content)
      if (!text) throw new Error('content must not be blank')
      normalized.content = text
    }
    if (args.kind !== undefined) normalized.kind = normalizeKind(args.kind)
    if (args.tags !== undefined) normalized.tags = normalizeTags(args.tags)
    if (args.importance !== undefined) normalized.importance = normalizeImportance(args.importance)
    if (args.ttl_days !== undefined) normalized.ttl_days = normalizeTtlInput(args.ttl_days)
    return normalized
  }
  if (action === 'replace') {
    const target = normalizeTarget(args.target, false)
    const oldText = requireString(args, 'old_text')
    const content = normalizeMemoryText(requireString(args, 'content'))
    if (!content) throw new Error('content must not be blank')
    const normalized = { action, old_text: oldText, content, target }
    if (args.kind !== undefined) normalized.kind = normalizeKind(args.kind)
    if (args.tags !== undefined) normalized.tags = normalizeTags(args.tags)
    if (args.importance !== undefined) normalized.importance = normalizeImportance(args.importance)
    if (args.ttl_days !== undefined) normalized.ttl_days = normalizeTtlInput(args.ttl_days)
    return normalized
  }
  if (action === 'remove') {
    const id = optionalString(args, 'id')
    const oldText = optionalString(args, 'old_text')
    if (!id && !oldText) throw new Error('remove requires id or old_text')
    return { action, target: normalizeTarget(args.target, false), ...(id ? { id } : {}), ...(oldText ? { old_text: oldText } : {}) }
  }
  throw new Error(`unsupported memory mutation action: ${action}`)
}

function summarizeMutation(args) {
  if (args.action === 'add') return `memory add (${args.target}, ${args.kind}): ${truncateText(args.content.replace(/\s+/g, ' '), 80)}`
  if (args.action === 'update') return `memory update ${args.id}${args.target ? ` (${args.target})` : ''}`
  if (args.action === 'replace') return `memory replace${args.target ? ` (${args.target})` : ''}: ${truncateText(args.old_text, 60)}`
  return `memory remove${args.id ? ` ${args.id}` : ` ${truncateText(args.old_text || '', 60)}`}`
}

function makeRecord({ scope, kind, content, tags, importance, supersedes, expiresAt, origin }) {
  const stamp = nowIso()
  return {
    id: newId('mem_', 5),
    scope,
    kind,
    content,
    summary: null,
    tags,
    importance,
    createdAt: stamp,
    updatedAt: stamp,
    lastUsedAt: null,
    useCount: 0,
    viewCount: 0,
    supersedes,
    supersededBy: null,
    deletedAt: null,
    expiresAt: expiresAt ?? null,
    origin: origin || 'foreground',
  }
}

function computeExpiresAt(kind, ttlDays, oldRecord) {
  if (ttlDays === null) return null
  if (ttlDays !== undefined) return new Date(Date.now() + ttlDays * DAY_MS).toISOString()
  if (kind === 'state') {
    if (oldRecord && oldRecord.kind === 'state' && oldRecord.expiresAt) return oldRecord.expiresAt
    return new Date(Date.now() + 7 * DAY_MS).toISOString()
  }
  return null
}

export function createMemoryService({ settings, store, runtime }) {
  function fileExists(file) {
    try { return fs.statSync(file).isFile() } catch { return false }
  }

  function readScopeUnlocked(scope, cwd) {
    const file = store.memoryFile(scope, cwd)
    return readJsonLines(file).filter(record => record && typeof record.id === 'string' && typeof record.content === 'string' && record.scope === scope)
  }

  function migrateLegacyUnlocked(scope, cwd) {
    const file = store.memoryFile(scope, cwd)
    if (fileExists(file)) return
    const legacy = store.legacyMemoryFile(scope, cwd)
    const text = readText(legacy)
    if (!text.trim()) return
    const entries = entriesFromMarkdown(text)
    if (entries.length === 0) return
    const stamp = nowIso()
    const records = entries.map(content => ({
      id: newId('mem_', 5),
      scope,
      kind: 'fact',
      content,
      summary: null,
      tags: [],
      importance: 0.5,
      createdAt: stamp,
      updatedAt: stamp,
      lastUsedAt: null,
      useCount: 0,
      viewCount: 0,
      supersedes: [],
      supersededBy: null,
      deletedAt: null,
      expiresAt: null,
      origin: 'migration',
    }))
    writeJsonLinesAtomic(file, records)
    store.appendAudit({ kind: 'memory', action: 'migrated-legacy', target: scope, count: records.length })
  }

  function readScope(scope, cwd) {
    const file = store.memoryFile(scope, cwd)
    if (!fileExists(file) && readText(store.legacyMemoryFile(scope, cwd)).trim()) {
      store.withLock(store.memoryLock(file), () => migrateLegacyUnlocked(scope, cwd))
    }
    return readScopeUnlocked(scope, cwd)
  }

  function withScopeMutation(scope, cwd, mutator) {
    const file = store.memoryFile(scope, cwd)
    return store.withLock(store.memoryLock(file), () => {
      migrateLegacyUnlocked(scope, cwd)
      const records = readScopeUnlocked(scope, cwd)
      const result = mutator(records)
      writeJsonLinesAtomic(file, records)
      return result
    })
  }

  function visibleScopes(target) {
    if (target === 'user') return ['user']
    if (target === 'workspace') return ['workspace']
    return ['user', 'workspace']
  }

  function loadVisibleRecords(target, cwd) {
    const result = []
    for (const scope of visibleScopes(target)) {
      for (const record of readScope(scope, cwd)) result.push(record)
    }
    return result
  }

  function activeVisibleRecords(target, cwd, now = Date.now()) {
    return loadVisibleRecords(target, cwd).filter(record => isActive(record, now))
  }

  function findById(id, cwd) {
    for (const scope of ['user', 'workspace']) {
      const records = readScope(scope, cwd)
      const record = records.find(item => item.id === id)
      if (record) return { scope, record }
    }
    return undefined
  }

  function locateActive({ id, oldText, target, cwd }) {
    const candidates = []
    for (const scope of visibleScopes(target)) {
      if (scope === 'workspace' && !cwd) continue
      const records = readScope(scope, cwd)
      for (const record of records) {
        if (!isActive(record)) continue
        if (id && record.id === id) candidates.push({ scope, record })
        else if (!id && oldText && record.content.includes(oldText)) candidates.push({ scope, record })
      }
    }
    if (candidates.length === 0) throw new Error(id ? `No active memory with id "${id}" was found.` : `No active memory entry contains old_text; nothing matched.`)
    if (candidates.length > 1) throw new Error(`${id ? `Memory id "${id}" is ambiguous` : `old_text matches ${candidates.length} active entries`}; include target or use a longer, unique substring.`)
    return candidates[0]
  }

  function scopeLimit(scope) {
    return scope === 'user' ? settings.userCharLimit : settings.workspaceCharLimit
  }

  function activeChars(records, excludeIds = new Set()) {
    let total = 0
    for (const record of records) {
      if (excludeIds.has(record.id) || !isActive(record)) continue
      total += record.content.length
    }
    return total
  }

  function scheduleSummary(record, cwd) {
    if (!record) return
    try {
      const summaryService = runtime.summaryService
      if (summaryService && typeof summaryService.scheduleMemorySummary === 'function') {
        summaryService.scheduleMemorySummary({
          id: record.id,
          scope: record.scope,
          cwd,
          content: record.content,
          memoryKind: record.kind,
          tags: Array.isArray(record.tags) ? record.tags : [],
        })
      }
    } catch (error) {
      console.warn(`[learning-loop] could not schedule memory summary: ${messageOf(error)}`)
    }
  }

  function assertNoCrossScopeDuplicate(scope, content, cwd) {
    const otherScope = scope === 'user' ? 'workspace' : 'user'
    const compare = normalizeForCompare(content)
    const duplicate = readScope(otherScope, cwd).find(record => isActive(record) && normalizeForCompare(record.content) === compare)
    if (duplicate) {
      throw new Error(`An active memory with the same content already exists in the ${otherScope} scope (${duplicate.id}). One fact belongs in one scope; update that entry instead of duplicating it here.`)
    }
  }

  function applyMutation(args, context = {}) {
    const cwd = context.cwd || process.cwd()
    const origin = context.origin || 'foreground'
    const actorId = context.actorId || ''
    const action = args.action
    const normalized = normalizeMutationArgs(action, args)
    const secretHits = scanForSecrets([normalized.content, normalized.old_text].filter(Boolean).join('\n'))
    if (secretHits.length > 0) {
      const error = new Error(`Blocked: credential-like content detected (${secretHits.join(', ')}); nothing was saved.`)
      store.appendAudit({ kind: 'memory', action: 'blocked-secret', actor: actorId, origin, target: normalized.target || '', summary: secretHits.join(',') })
      throw error
    }

    if (action === 'add') {
      assertNoCrossScopeDuplicate(normalized.target, normalized.content, cwd)
      let createdRecord = null
      const message = withScopeMutation(normalized.target, cwd, records => {
        const supersedes = normalized.supersedes || []
        const superseded = []
        for (const oldId of supersedes) {
          const old = records.find(item => item.id === oldId)
          if (!old || !isActive(old)) throw new Error(`Cannot supersede "${oldId}": it is not an active memory in ${normalized.target}.`)
          superseded.push(old)
        }
        const excludeIds = new Set(superseded.map(item => item.id))
        const compare = normalizeForCompare(normalized.content)
        const duplicate = records.find(record => isActive(record) && !excludeIds.has(record.id) && normalizeForCompare(record.content) === compare)
        if (duplicate) throw new Error(`An active memory with the same content already exists (${duplicate.id}); nothing was added.`)
        const nextChars = activeChars(records, excludeIds) + normalized.content.length
        if (nextChars > scopeLimit(normalized.target)) {
          throw new Error(`Adding this entry would use ${nextChars} characters, over the ${scopeLimit(normalized.target)}-character limit for ${normalized.target}; nothing was written.`)
        }
        const record = makeRecord({
          scope: normalized.target,
          kind: normalized.kind,
          content: normalized.content,
          tags: normalized.tags,
          importance: normalized.importance,
          supersedes: superseded.map(item => item.id),
          expiresAt: computeExpiresAt(normalized.kind, normalized.ttl_days, null),
          origin,
        })
        for (const old of superseded) {
          old.supersededBy = record.id
          old.updatedAt = nowIso()
        }
        records.push(record)
        createdRecord = record
        store.appendAudit({ kind: 'memory', action: 'add', actor: actorId, origin, target: normalized.target, memoryId: record.id, kindOfMemory: record.kind, supersedes: record.supersedes })
        return `Added memory ${record.id} (scope=${record.scope}, kind=${record.kind}).`
      })
      scheduleSummary(createdRecord, cwd)
      return message
    }

    if (action === 'update' || action === 'replace') {
      const located = action === 'update'
        ? locateActive({ id: normalized.id, target: normalized.target, cwd })
        : locateActive({ oldText: normalized.old_text, target: normalized.target, cwd })
      const { scope, record: old } = located
      if (normalized.content !== undefined) assertNoCrossScopeDuplicate(scope, normalized.content, cwd)
      let createdRecord = null
      const message = withScopeMutation(scope, cwd, records => {
        const current = records.find(item => item.id === old.id)
        if (!current || !isActive(current)) throw new Error(`Memory ${old.id} is no longer active; nothing was written.`)
        const effectiveKind = normalized.kind ?? current.kind
        const effectiveTags = normalized.tags ?? current.tags ?? []
        const effectiveImportance = normalized.importance ?? current.importance ?? 0.5
        const content = normalized.content ?? current.content
        const compare = normalizeForCompare(content)
        const duplicate = records.find(item => item.id !== current.id && isActive(item) && normalizeForCompare(item.content) === compare)
        if (duplicate) throw new Error(`An active memory with the same content already exists (${duplicate.id}); nothing was written.`)
        if (content === current.content && effectiveKind === current.kind && JSON.stringify(effectiveTags) === JSON.stringify(current.tags || [])) {
          throw new Error(`Memory ${current.id} already has that content and metadata; nothing was written.`)
        }
        const exclude = new Set([current.id])
        const nextChars = activeChars(records, exclude) + content.length
        if (nextChars > scopeLimit(scope)) throw new Error(`Saving this update would use ${nextChars} characters, over the ${scopeLimit(scope)}-character limit for ${scope}; nothing was written.`)
        const next = makeRecord({
          scope,
          kind: effectiveKind,
          content,
          tags: effectiveTags,
          importance: effectiveImportance,
          supersedes: [current.id],
          expiresAt: computeExpiresAt(effectiveKind, normalized.ttl_days, current),
          origin,
        })
        current.supersededBy = next.id
        current.updatedAt = nowIso()
        records.push(next)
        createdRecord = next
        store.appendAudit({ kind: 'memory', action: normalized.action === 'replace' ? 'replace' : 'update', actor: actorId, origin, target: scope, memoryId: next.id, supersedes: [current.id] })
        return `Saved memory ${next.id} superseding ${current.id} (scope=${scope}, kind=${next.kind}). The previous version is retained.`
      })
      scheduleSummary(createdRecord, cwd)
      return message
    }

    if (action === 'remove') {
      const located = locateActive({ id: normalized.id, oldText: normalized.old_text, target: normalized.target, cwd })
      const { scope, record: target } = located
      const message = withScopeMutation(scope, cwd, records => {
        const current = records.find(item => item.id === target.id)
        if (!current || !isActive(current)) throw new Error(`Memory ${target.id} is no longer active; nothing was removed.`)
        current.deletedAt = nowIso()
        current.updatedAt = current.deletedAt
        store.appendAudit({ kind: 'memory', action: 'remove', actor: actorId, origin, target: scope, memoryId: current.id })
        return `Removed memory ${current.id} (soft-deleted; history retained).`
      })
      return message
    }

    throw new Error(`unsupported memory mutation action: ${action}`)
  }

  function search(query, options = {}) {
    const cwd = options.cwd || process.cwd()
    const now = options.now ?? Date.now()
    const target = normalizeTarget(options.target, false)
    const kind = options.kind === undefined ? undefined : normalizeKind(options.kind)
    const tags = options.tags === undefined ? undefined : normalizeTags(options.tags)
    const excludeIds = options.excludeIds instanceof Set ? options.excludeIds : new Set(options.excludeIds || [])
    const topK = options.topK ?? settings.memory.recall.topK
    if (!Number.isSafeInteger(topK) || topK <= 0) throw new Error('topK must be a positive integer')
    let records = activeVisibleRecords(target, cwd, now).filter(record => !excludeIds.has(record.id))
    if (kind) records = records.filter(record => record.kind === kind)
    if (tags && tags.length > 0) records = records.filter(record => tags.every(tag => (record.tags || []).includes(tag)))
    const text = String(query || '').trim()
    if (!records.length) return []
    if (!text) {
      return records
        .sort((a, b) => (b.importance ?? 0.5) - (a.importance ?? 0.5) || (Date.parse(b.updatedAt || b.createdAt || '') || 0) - (Date.parse(a.updatedAt || a.createdAt || '') || 0))
        .slice(0, topK)
        .map(record => ({ record, score: 0 }))
    }
    const queryTerms = [...new Set(tokenize(text))]
    if (queryTerms.length === 0) return []
    const docs = records.map(record => {
      const tf = termFrequency(tokenize(`${record.content} ${(record.tags || []).join(' ')} ${record.kind}`))
      return { record, tf, lower: record.content.toLowerCase() }
    })
    const df = new Map()
    for (const term of queryTerms) {
      df.set(term, docs.reduce((count, doc) => count + (doc.tf.has(term) ? 1 : 0), 0))
    }
    const N = docs.length
    const queryLower = text.toLowerCase()
    const scored = []
    for (const doc of docs) {
      let score = 0
      for (const term of queryTerms) {
        const freq = doc.tf.get(term)
        if (!freq) continue
        const idf = Math.log(1 + (N + 1) / ((df.get(term) || 0) + 1)) + 0.2
        score += idf * (1 + Math.log(1 + freq))
      }
      if (queryLower.length >= 2 && doc.lower.includes(queryLower)) score += 0.6
      for (const tag of doc.record.tags || []) {
        if (queryLower.includes(tag)) score += 0.25
      }
      if (queryLower.includes(doc.record.kind)) score += 0.1
      // Relevance must come from a real match. Importance is only a small
      // boost for matching documents, never a reason to return unrelated ones.
      if (score > 0) {
        score += (doc.record.importance ?? 0.5) * 0.05
        scored.push({ record: doc.record, score })
      }
    }
    scored.sort((a, b) => b.score - a.score
      || (b.record.importance ?? 0.5) - (a.record.importance ?? 0.5)
      || (Date.parse(b.record.lastUsedAt || b.record.updatedAt || b.record.createdAt || '') || 0) - (Date.parse(a.record.lastUsedAt || a.record.updatedAt || a.record.createdAt || '') || 0))
    return scored.slice(0, topK)
  }

  function bumpAccess(entries, options = {}) {
    if (!Array.isArray(entries) || entries.length === 0) return
    const use = !!options.use
    const groups = new Map()
    for (const item of entries) {
      const record = item.record || item
      if (!record || !record.id) continue
      const key = `${record.scope}`
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(record.id)
    }
    for (const [scope, ids] of groups) {
      try {
        const cwd = options.cwd
        withScopeMutation(scope, cwd, records => {
          const stamp = nowIso()
          for (const record of records) {
            if (!ids.includes(record.id)) continue
            record.viewCount = (record.viewCount || 0) + 1
            if (use) {
              record.useCount = (record.useCount || 0) + 1
              record.lastUsedAt = stamp
            }
          }
        })
      } catch (error) {
        console.warn(`[learning-loop] could not record memory access: ${messageOf(error)}`)
      }
    }
  }

  function formatSearchResult(record, score) {
    const scoreText = typeof score === 'number' && score > 0 ? `; score=${score.toFixed(3)}` : ''
    return `- [${record.id}] (${record.kind}; ${record.scope}; tags=${(record.tags || []).join(',') || '-'}${scoreText}) ${summarizeContent(record)}`
  }

  function listSummaries(target, cwd, limit = 30) {
    const records = activeVisibleRecords(target, cwd).sort((a, b) => (b.importance ?? 0.5) - (a.importance ?? 0.5) || (Date.parse(b.updatedAt || b.createdAt || '') || 0) - (Date.parse(a.updatedAt || a.createdAt || '') || 0))
    return {
      total: records.length,
      records: records.slice(0, limit),
    }
  }

  function status(cwd) {
    const now = Date.now()
    const result = {
      user: { active: 0, superseded: 0, deleted: 0, expired: 0, kinds: {} },
      workspace: { active: 0, superseded: 0, deleted: 0, expired: 0, kinds: {} },
      totalActive: 0,
      files: { user: store.memoryFile('user'), workspace: cwd ? store.memoryFile('workspace', cwd) : null },
      charLimits: { user: settings.userCharLimit, workspace: settings.workspaceCharLimit },
      channels: {
        sessionSummary: { enabled: settings.memory.sessionSummary.enabled, tokenBudget: settings.memory.sessionSummary.tokenBudget },
        recall: { enabled: settings.memory.recall.enabled, tokenBudget: settings.memory.recall.tokenBudget, topK: settings.memory.recall.topK },
        rules: { enabled: settings.memory.rules.enabled, tokenBudget: settings.memory.rules.tokenBudget },
      },
      lastAudit: store.listAudit(5, 'memory'),
    }
    for (const scope of ['user', 'workspace']) {
      if (scope === 'workspace' && !cwd) continue
      for (const record of readScope(scope, cwd)) {
        const bucket = result[scope]
        if (record.deletedAt) bucket.deleted += 1
        else if (record.supersededBy) bucket.superseded += 1
        else if (record.expiresAt && Date.parse(record.expiresAt) <= now) bucket.expired += 1
        else {
          bucket.active += 1
          result.totalActive += 1
          bucket.kinds[record.kind] = (bucket.kinds[record.kind] || 0) + 1
        }
      }
    }
    return result
  }

  function statusText(cwd) {
    const info = status(cwd)
    const lines = [
      `Memory status: active ${info.totalActive} (user ${info.user.active}, workspace ${info.workspace.active})`,
      `  user: superseded ${info.user.superseded}, deleted ${info.user.deleted}, expired ${info.user.expired}; kinds ${JSON.stringify(info.user.kinds)}`,
      `  workspace: superseded ${info.workspace.superseded}, deleted ${info.workspace.deleted}, expired ${info.workspace.expired}; kinds ${JSON.stringify(info.workspace.kinds)}`,
      `  files: ${info.files.user}${info.files.workspace ? ` | ${info.files.workspace}` : ''}`,
      `  channels: summary ${info.channels.sessionSummary.enabled ? `on/${info.channels.sessionSummary.tokenBudget}t` : 'off'}, recall ${info.channels.recall.enabled ? `on/${info.channels.recall.tokenBudget}t/topK ${info.channels.recall.topK}` : 'off'}, rules ${info.channels.rules.enabled ? `on/${info.channels.rules.tokenBudget}t` : 'off'}`,
    ]
    return lines.join('\n')
  }

  function tool() {
    return {
      name: 'memory',
      host: 'independent',
      description:
        'Search and maintain durable, structured cross-session memory. Actions: read (list summaries), search (keyword/IDF recall; returns short summaries and ids), get (full entry by id), add, update (new superseding version by id), replace (new superseding version found by old_text), remove (soft delete by id or old_text). '
        + 'target "user" is the user profile shared across projects; target "workspace" is this project\'s notes. '
        + 'One fact lives in one scope; duplicate content is rejected across scopes to keep recall clean. '
        + 'Entries have stable ids, kind (fact, preference, rule, lesson, procedure, state, note), tags, importance, timestamps and a supersedes chain. Corrections never overwrite in place. '
        + 'kind "rule" is for hard standing constraints (always injected; keep short); kind "lesson" is for one evidence-backed heuristic ("When X, do Y; because Z") learned from a correction or failure; kind "procedure" is for a short ordered recipe. A repeatable multi-step workflow with inputs, pitfalls and verification belongs in skill_manage, not memory. '
        + 'Save only durable, grounded facts from this conversation; never save secrets, one-off task details, temporary paths, guesses, or one-off instructions. Prefer update/replace over adding a near-duplicate. Background writes are staged for approval by default.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['read', 'search', 'get', 'add', 'update', 'replace', 'remove'], description: 'The operation to perform.' },
          target: { type: 'string', enum: ['user', 'workspace'], description: 'Which memory scope to use. Required for add; optional for read/search and when ids locate entries.' },
          id: { type: 'string', description: 'Memory id for get/update/remove.' },
          query: { type: 'string', description: 'Search query for search.' },
          content: { type: 'string', description: 'For add/update/replace: the new entry text.' },
          old_text: { type: 'string', description: 'For replace/remove: a substring that identifies exactly one active entry.' },
          kind: { type: 'string', enum: KINDS, description: 'Entry type; default fact.' },
          tags: { type: 'array', items: { type: 'string' }, description: 'Optional tags.' },
          importance: { type: 'number', description: 'Optional importance between 0 and 1; default 0.5.' },
          ttl_days: { type: 'number', description: 'Optional TTL in days for time-limited state; state entries default to 7 days.' },
          supersedes: { type: 'array', items: { type: 'string' }, description: 'For add: ids of active entries this new version supersedes.' },
          topK: { type: 'number', description: 'For search/read: maximum number of entries to return.' },
        },
        required: ['action'],
      },
      output: MEMORY_OUTPUT,
      async execute(rawArgs, exec) {
        const args = asRecord(rawArgs)
        const action = requireString(args, 'action')
        const agent = exec.agent
        const cwd = resolveCwd(runtime.ctx, agent)

        if (action === 'read' || action === 'search') {
          const target = normalizeTarget(args.target, false)
          let entries
          if (action === 'search') {
            const query = requireString(args, 'query')
            const kind = args.kind === undefined ? undefined : normalizeKind(args.kind)
            const tags = args.tags === undefined ? undefined : normalizeTags(args.tags)
            const topK = args.topK === undefined ? settings.memory.recall.topK : args.topK
            entries = search(query, { cwd, target, kind, tags, topK })
          } else {
            const limit = args.topK === undefined ? 30 : args.topK
            if (!Number.isSafeInteger(limit) || limit <= 0) throw new Error('topK must be a positive integer')
            const listed = listSummaries(target, cwd, limit)
            entries = listed.records.map(record => ({ record, score: 0 }))
            const message = [
              `Memory entries (${listed.total} active, showing ${entries.length}; summaries only — use action "get" with an id for full text):`,
              ...entries.map(item => formatSearchResult(item.record, item.score)),
            ].join('\n')
            bumpAccess(entries, { cwd, use: false })
            return memoryOutput(message)
          }
          if (entries.length === 0) return memoryOutput('No matching memory entries.')
          bumpAccess(entries, { cwd, use: false })
          return memoryOutput([
            `Recalled ${entries.length} memory summar${entries.length === 1 ? 'y' : 'ies'} (summaries only; use action "get" with an id for full text):`,
            ...entries.map(item => formatSearchResult(item.record, item.score)),
          ].join('\n'))
        }

        if (action === 'get') {
          const id = requireString(args, 'id')
          const found = findById(id, cwd)
          if (!found) throw new Error(`Memory "${id}" was not found.`)
          bumpAccess([{ record: found.record }], { cwd, use: true })
          const refreshed = findById(id, cwd)
          return memoryOutput(formatFullRecord(refreshed ? refreshed.record : found.record))
        }

        if (['add', 'update', 'replace', 'remove'].includes(action)) {
          const normalized = normalizeMutationArgs(action, args)
          const gate = runtime.gate
          if (!gate) throw new Error('learning-loop write gate is unavailable')
          const outcome = gate.mutate({
            kind: 'memory',
            args: normalized,
            cwd,
            agentId: agent ? agent.id : '',
            summary: summarizeMutation(normalized),
          })
          return memoryOutput(outcome.message)
        }

        throw new Error(`action must be one of read, search, get, add, update, replace, remove`)
      },
    }
  }

  return {
    tool,
    search,
    status,
    statusText,
    listSummaries,
    activeVisibleRecords,
    loadVisibleRecords,
    bumpAccess,
    applyMutation,
    normalizeMutationArgs,
    summarizeMutation,
    formatSearchResult,
    summarizeContent,
    formatFullRecord,
  }
}
