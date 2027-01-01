import { newId, nowIso, scanForSecrets, textForSecretScan, messageOf } from './util.js'

export function createGate({ settings, store, runtime, services }) {
  function originFor(agentId) {
    return agentId && runtime.backgroundSessionIds.has(agentId) ? 'side' : 'foreground'
  }

  function targetOf(kind, args) {
    return kind === 'memory'
      ? (args.target || args.id || '')
      : (args.name || args.file_path || '')
  }

  function mutate({ kind, args, cwd, agentId, summary, restriction }) {
    if (!services[kind] || typeof services[kind].applyMutation !== 'function') throw new Error(`Unknown write service "${kind}"`)
    const origin = originFor(agentId)
    const hits = scanForSecrets(textForSecretScan(kind, args))
    if (hits.length > 0) {
      store.appendAudit({ kind, action: 'blocked-secret', actor: agentId || '', origin, target: targetOf(kind, args), summary: hits.join(',') })
      throw new Error(`Blocked: credential-like content detected (${hits.join(', ')}); nothing was saved.`)
    }
    if (origin === 'side') {
      if (!settings.review.autoWrite) {
        store.appendAudit({ kind, action: 'blocked-auto-write', actor: agentId || '', origin, target: targetOf(kind, args), summary: summary || '' })
        throw new Error('Background automatic writes are disabled (review.autoWrite=false); nothing was saved.')
      }
      if (settings.review.writeApproval) {
        const item = {
          id: newId('pend_', 4),
          createdAt: nowIso(),
          kind,
          args,
          cwd,
          origin: 'side',
          actorId: agentId || '',
          summary: summary || `${kind} ${args.action || ''}`,
          ...(restriction ? { restriction } : {}),
        }
        store.withPendingLock(() => {
          const pending = store.loadPending()
          pending.items.push(item)
          store.savePending(pending)
        })
        store.appendAudit({ kind, action: 'staged', actor: agentId || '', origin, pendingId: item.id, target: targetOf(kind, args), summary: item.summary })
        return {
          ok: true,
          staged: true,
          pendingId: item.id,
          message: `Staged for user approval as ${item.id}: ${item.summary}. Nothing was changed yet. The user can review it with /curator pending and approve or reject it.`,
        }
      }
    }
    const message = services[kind].applyMutation(args, { cwd, origin, actorId: agentId || '', ...(restriction ? { restriction } : {}) })
    return { ok: true, staged: false, message }
  }

  function approve(id, actorId) {
    return store.withPendingLock(() => {
      const pending = store.loadPending()
      const item = pending.items.find(candidate => candidate.id === id)
      if (!item) throw new Error(`No pending write "${id}" was found. Use /curator pending to list staged writes.`)
      const message = services[item.kind].applyMutation(item.args, { cwd: item.cwd, origin: 'approved', actorId: actorId || '', ...(item.restriction ? { restriction: item.restriction } : {}) })
      pending.items = pending.items.filter(candidate => candidate.id !== id)
      store.savePending(pending)
      store.appendAudit({ kind: item.kind, action: 'approved', actor: actorId || '', origin: 'user', pendingId: item.id, target: targetOf(item.kind, item.args), summary: item.summary })
      return { ok: true, id, message: `Approved ${id}: ${message}` }
    })
  }

  function approveAll(actorId) {
    return store.withPendingLock(() => {
      const pending = store.loadPending()
      const results = []
      const remaining = []
      for (const item of pending.items) {
        try {
          const message = services[item.kind].applyMutation(item.args, { cwd: item.cwd, origin: 'approved', actorId: actorId || '', ...(item.restriction ? { restriction: item.restriction } : {}) })
          results.push({ id: item.id, ok: true, message })
          store.appendAudit({ kind: item.kind, action: 'approved', actor: actorId || '', origin: 'user', pendingId: item.id, target: targetOf(item.kind, item.args), summary: item.summary })
        } catch (error) {
          remaining.push(item)
          results.push({ id: item.id, ok: false, message: messageOf(error) })
          store.appendAudit({ kind: item.kind, action: 'approve-failed', actor: actorId || '', origin: 'user', pendingId: item.id, target: targetOf(item.kind, item.args), summary: messageOf(error) })
        }
      }
      pending.items = remaining
      store.savePending(pending)
      return results
    })
  }

  function reject(id, actorId) {
    return store.withPendingLock(() => {
      const pending = store.loadPending()
      const item = pending.items.find(candidate => candidate.id === id)
      if (!item) throw new Error(`No pending write "${id}" was found. Use /curator pending to list staged writes.`)
      pending.items = pending.items.filter(candidate => candidate.id !== id)
      store.savePending(pending)
      store.appendAudit({ kind: item.kind, action: 'rejected', actor: actorId || '', origin: 'user', pendingId: item.id, target: targetOf(item.kind, item.args), summary: item.summary })
      return { ok: true, id, message: `Rejected pending write ${id}. Nothing was changed.` }
    })
  }

  function rejectAll(actorId) {
    return store.withPendingLock(() => {
      const pending = store.loadPending()
      const items = pending.items
      pending.items = []
      store.savePending(pending)
      for (const item of items) {
        store.appendAudit({ kind: item.kind, action: 'rejected', actor: actorId || '', origin: 'user', pendingId: item.id, target: targetOf(item.kind, item.args), summary: item.summary })
      }
      return items.map(item => item.id)
    })
  }

  function pendingList() {
    return store.loadPending().items
  }

  return { originFor, mutate, approve, approveAll, reject, rejectAll, pendingList }
}
