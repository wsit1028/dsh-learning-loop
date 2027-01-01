/**
 * Phase 4 Host read/action API.
 *
 * The management panel talks to this module exclusively through the HTTP
 * adapter in `lib/routes.js`; the Client never reads `state.json`,
 * `pending.json`, `audit.jsonl`, or skill directories directly. Every
 * operation is implemented once here and reused by the slash-command/tool
 * layer where applicable. Approval/rejection operations are user-authorized
 * actions and must never be exposed as agent tools.
 */
import fs from 'node:fs'
import path from 'node:path'

export const PHASE4_API_VERSION = 1

function summarizePending(item, details = false) {
  const summary = {
    id: item.id,
    createdAt: item.createdAt,
    kind: item.kind,
    action: item.args && item.args.action,
    target: item.kind === 'memory' && item.args ? (item.args.target || item.args.id || null) : (item.args && item.args.name) || null,
    summary: item.summary || '',
    restriction: item.restriction || null,
  }
  if (details) {
    summary.args = item.args && typeof item.args === 'object' ? item.args : {}
    summary.cwd = item.cwd || null
  }
  return summary
}

function summarizeReview(record) {
  return {
    id: record.id || null,
    kind: record.kind,
    trigger: record.trigger || null,
    outcome: record.outcome || 'unknown',
    startedAt: record.startedAt || record.createdAt || null,
    durationMs: record.durationMs ?? null,
    actions: Array.isArray(record.actions) ? record.actions : [],
    summary: record.summary || '',
    error: record.error || null,
  }
}

function canonicalDirectory(value) {
  if (typeof value !== 'string' || value.length === 0) return null
  let resolved
  try { resolved = fs.realpathSync(value) } catch { return null }
  try { if (!fs.statSync(resolved).isDirectory()) return null } catch { return null }
  return resolved
}

function pathKey(value) {
  const resolved = path.resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function settingsSummaryOf(settings) {
  if (!settings || typeof settings !== 'object') return null
  return {
    charLimits: { user: settings.userCharLimit, workspace: settings.workspaceCharLimit },
    memory: {
      sessionSummary: { enabled: settings.memory.sessionSummary.enabled, tokenBudget: settings.memory.sessionSummary.tokenBudget },
      recall: { enabled: settings.memory.recall.enabled, tokenBudget: settings.memory.recall.tokenBudget, topK: settings.memory.recall.topK },
      rules: { enabled: settings.memory.rules.enabled, tokenBudget: settings.memory.rules.tokenBudget },
    },
    summary: settings.summary ? {
      enabled: settings.summary.enabled,
      maxChars: settings.summary.maxChars,
      timeoutMs: settings.summary.timeoutMs,
      provider: settings.summary.provider || null,
      model: settings.summary.model || null,
    } : null,
    review: {
      enabled: settings.review.enabled,
      everyTurns: settings.review.everyTurns,
      autoWrite: settings.review.autoWrite,
      writeApproval: settings.review.writeApproval,
      provider: settings.review.provider || null,
      model: settings.review.model || null,
    },
    curator: {
      enabled: settings.curator.enabled,
      intervalHours: settings.curator.intervalHours,
      staleAfterDays: settings.curator.staleAfterDays,
      archiveAfterDays: settings.curator.archiveAfterDays,
      backupKeep: settings.curator.backupKeep,
      llmConsolidation: settings.curator.llmConsolidation,
    },
  }
}

export function createPhase4Api({ runtime = {}, store, settings, settingsManager, services }) {
  const { memory, curator, gate } = services
  const resolvedSettings = settings || runtime.settings || null
  const liveSettingsManager = settingsManager || runtime.settingsManager || null

  function readService(name) {
    let value
    try { value = runtime[name] } catch {}
    if (value) return value
    try {
      const live = runtime.ctx && typeof runtime.ctx.get === 'function' ? runtime.ctx.get(name) : undefined
      if (live && typeof live === 'object' && !(live instanceof Error)) return live
    } catch {}
    return undefined
  }

  /**
   * Workspaces the panel may read: Host registry projects in registry order,
   * then the working-directory default as a synthetic entry. Every path is
   * canonicalized; only directories that currently exist are offered.
   */
  function workspaces() {
    const result = []
    const seen = new Set()
    const push = (id, title, directory) => {
      const canonical = canonicalDirectory(directory)
      if (!canonical) return
      const key = pathKey(canonical)
      if (seen.has(key)) return
      seen.add(key)
      result.push({
        id: id || '__default__',
        title: title || path.basename(canonical) || canonical,
        path: canonical,
      })
    }
    try {
      const registry = readService('workspaceRegistry')
      if (registry && typeof registry.list === 'function') {
        for (const workspace of registry.list()) {
          let directory
          try {
            directory = registry.environments && typeof registry.environments.mainDirectory === 'function'
              ? registry.environments.mainDirectory(workspace.defaultEnvironmentId)
              : undefined
          } catch {}
          push(String(workspace.id || ''), workspace.title || '', directory)
        }
      }
    } catch {}
    try {
      const workingDirectory = readService('workingDirectory')
      if (workingDirectory && typeof workingDirectory.defaultDirectory === 'string') {
        push('__default__', '', workingDirectory.defaultDirectory)
      }
    } catch {}
    if (result.length === 0) push('__default__', '', process.cwd())
    return result
  }

  function cwdOr(cwd) {
    if (typeof cwd === 'string' && cwd.length > 0) return cwd
    const options = workspaces()
    return options.length > 0 ? options[0].path : process.cwd()
  }

  function snapshot(cwd) {
    const effectiveCwd = cwdOr(cwd)
    const state = store.loadState()
    const items = gate.pendingList()
    const reviews = store.listReviewRecords(20)
    return {
      version: PHASE4_API_VERSION,
      generatedAt: new Date().toISOString(),
      cwd: effectiveCwd,
      workspaces: workspaces(),
      settings: settingsSummaryOf(resolvedSettings),
      memory: memory.status(effectiveCwd),
      skills: state.skills.map(entry => ({
        name: entry.name,
        scope: entry.scope,
        state: entry.state || 'active',
        pinned: !!entry.pinned,
        locked: !!entry.locked,
        useCount: entry.useCount || 0,
        viewCount: entry.viewCount || 0,
        patchCount: entry.patchCount || 0,
        lastUsedAt: entry.lastUsedAt || null,
        archivedAt: entry.archivedAt || null,
        summary: entry.summary || '',
      })),
      curator: {
        paused: state.curator.paused,
        lastRunAt: state.curator.lastRunAt,
      },
      pending: items.map(item => summarizePending(item, false)),
      reviews: reviews.map(summarizeReview),
      audit: store.listAudit(20),
    }
  }

  function requireSettingsManager() {
    if (!liveSettingsManager) throw new Error('learning-loop settings are unavailable')
    return liveSettingsManager
  }

  return Object.freeze({
    version: PHASE4_API_VERSION,
    describe() {
      return {
        version: PHASE4_API_VERSION,
        readModels: ['snapshot', 'workspaces', 'memoryStatus', 'memorySearch', 'memoryGet', 'reviews', 'pending', 'audit', 'skills', 'settings', 'models'],
        userActions: ['approvePending', 'approveAllPending', 'rejectPending', 'rejectAllPending', 'updateSettings', 'resetSettings'],
        notes: 'Pending-write approval and settings changes are user-only; do not expose them as agent tools.',
      }
    },
    snapshot,
    workspaces,
    memoryStatus(cwd) { return memory.status(cwdOr(cwd)) },
    memorySearch(query, options = {}) {
      const cwd = cwdOr(options.cwd)
      return memory.search(query, { ...options, cwd }).map(item => ({
        id: item.record.id,
        scope: item.record.scope,
        kind: item.record.kind,
        tags: item.record.tags || [],
        score: item.score,
        summary: memory.summarizeContent(item.record),
        importance: item.record.importance ?? null,
        createdAt: item.record.createdAt || null,
        updatedAt: item.record.updatedAt || null,
        useCount: item.record.useCount || 0,
      }))
    },
    memoryGet(id, cwd) {
      // Memory get is also a normal tool action; the UI read model returns the
      // same full record without mutating access counters.
      const effectiveCwd = cwdOr(cwd)
      for (const scope of ['user', 'workspace']) {
        for (const record of memory.loadVisibleRecords(scope, effectiveCwd)) {
          if (record.id === id) return { ...record }
        }
      }
      return null
    },
    reviews(limit = 20) { return store.listReviewRecords(limit).map(summarizeReview) },
    pending(options = {}) {
      const details = !!(options && options.details === true)
      return gate.pendingList().map(item => summarizePending(item, details))
    },
    audit(limit = 20) { return store.listAudit(limit) },
    skills() { return snapshot(undefined).skills },
    settings() { return requireSettingsManager().state() },
    updateSettings(next) { return requireSettingsManager().update(next) },
    resetSettings() { return requireSettingsManager().reset() },
    async models() {
      const llm = readService('llm')
      if (!llm || typeof llm.listProviders !== 'function' || typeof llm.listModels !== 'function') {
        return { available: false, groups: [], failures: [], error: 'model catalog is unavailable' }
      }
      let providers
      try {
        providers = llm.listProviders()
      } catch (error) {
        return { available: false, groups: [], failures: [], error: error && error.message ? error.message : String(error) }
      }
      const results = await Promise.all((Array.isArray(providers) ? providers : []).map(async (provider) => {
        const id = provider && typeof provider.id === 'string' ? provider.id : ''
        if (!id) return null
        const name = provider && typeof provider.name === 'string' && provider.name ? provider.name : id
        try {
          const listed = await llm.listModels(id)
          const models = (Array.isArray(listed) ? listed : [])
            .filter(model => model && typeof model.id === 'string' && model.id)
            .map(model => ({ id: model.id, name: typeof model.name === 'string' && model.name ? model.name : model.id }))
          return models.length > 0 ? { group: { id, name, models } } : null
        } catch (error) {
          return { failure: { id, name, message: error && error.message ? error.message : String(error) } }
        }
      }))
      const groups = []
      const failures = []
      for (const result of results) {
        if (!result) continue
        if (result.group) groups.push(result.group)
        if (result.failure) failures.push(result.failure)
      }
      return { available: true, groups, failures, error: null }
    },
    approvePending(id, actorId = 'ui') { return gate.approve(id, actorId) },
    approveAllPending(actorId = 'ui') { return gate.approveAll(actorId) },
    rejectPending(id, actorId = 'ui') { return gate.reject(id, actorId) },
    rejectAllPending(actorId = 'ui') { return gate.rejectAll(actorId) },
  })
}
