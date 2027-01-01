import fs from 'node:fs'
import path from 'node:path'
import {
  resolveCwd,
  nowIso,
  readJsonFile,
  writeJsonAtomic,
  messageOf,
  truncateText,
} from './util.js'
import { CONSOLIDATION_POLICY } from './learning-policy.js'

const CURATOR_SUBCOMMANDS = [
  'status', 'list', 'run', 'pause', 'resume',
  'pin', 'unpin', 'lock', 'unlock', 'restore', 'forget',
  'backup', 'backups', 'rollback', 'consolidate',
  'reviews', 'pending', 'approve', 'reject', 'audit', 'memory',
]

function moveDirectory(source, destination) {
  fs.mkdirSync(path.dirname(destination), { recursive: true })
  try {
    fs.renameSync(source, destination)
  } catch {
    fs.cpSync(source, destination, { recursive: true, errorOnExist: true })
    fs.rmSync(source, { recursive: true, force: true })
  }
}

function fileExists(file) {
  try { return fs.statSync(file).isFile() } catch { return false }
}

export function createCuratorService({ settings, store, runtime, memoryService, skillService, reviewService, gate }) {
  let curatorRunBusy = false
  let consolidationBusy = false

  function listBackups() {
    try {
      return fs.readdirSync(store.backupsDir, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort()
        .reverse()
    } catch {
      return []
    }
  }

  function pruneBackups(keep) {
    const ids = listBackups()
    for (const id of ids.slice(keep)) {
      try { fs.rmSync(path.join(store.backupsDir, id), { recursive: true, force: true }) } catch {}
    }
  }

  function createBackup(stateSnapshot, reason) {
    const baseDir = store.backupsDir
    fs.mkdirSync(baseDir, { recursive: true })
    const stamp = nowIso().replace(/[:.]/g, '-')
    let id = stamp
    let dir = path.join(baseDir, id)
    let counter = 1
    while (fs.existsSync(dir)) { id = `${stamp}-${counter++}`; dir = path.join(baseDir, id) }
    const skillsDir = path.join(dir, 'skills')
    fs.mkdirSync(skillsDir, { recursive: true })
    const copied = []
    for (const entry of stateSnapshot.skills) {
      if (!entry || entry.scope !== 'user') continue
      if (entry.state === 'archived') continue
      const source = path.join(store.userSkillsRoot, entry.name)
      if (!fileExists(path.join(source, 'SKILL.md'))) continue
      fs.cpSync(source, path.join(skillsDir, entry.name), { recursive: true })
      copied.push(entry.name)
    }
    const manifest = {
      id,
      createdAt: nowIso(),
      reason: String(reason || ''),
      state: stateSnapshot,
      skills: copied,
    }
    writeJsonAtomic(path.join(dir, 'manifest.json'), manifest)
    pruneBackups(settings.curator.backupKeep)
    return { id, dir, skills: copied }
  }

  function rollbackCurator(whichRaw) {
    const ids = listBackups()
    if (ids.length === 0) throw new Error('No curator backups found.')
    let id = whichRaw
    if (!id) id = ids[0]
    else if (!ids.includes(id)) {
      const matches = ids.filter(candidate => candidate.startsWith(id))
      if (matches.length === 1) id = matches[0]
      else throw new Error(`No unique backup matches "${whichRaw}". Use /curator backups to list them.`)
    }
    const backupDir = path.join(store.backupsDir, id)
    const manifest = readJsonFile(path.join(backupDir, 'manifest.json'), null)
    if (!manifest || !manifest.state || !Array.isArray(manifest.state.skills)) throw new Error(`Backup ${id} has no valid manifest.`)
    return store.withStateLock(() => {
      const currentState = store.loadState()
      const currentByName = new Map()
      for (const entry of currentState.skills) {
        if (entry && entry.scope === 'user') currentByName.set(entry.name, entry)
      }
      const restored = []
      for (const entry of manifest.state.skills) {
        if (!entry || entry.scope !== 'user') continue
        const current = currentByName.get(entry.name)
        if (current) {
          entry.pinned = !!(entry.pinned || current.pinned)
          entry.locked = !!(entry.locked || current.locked)
        }
        const activeDir = path.join(store.userSkillsRoot, entry.name)
        const archiveDir = path.join(store.userSkillsRoot, '.archive', entry.name)
        if (entry.state !== 'archived') {
          const sourceDir = path.join(backupDir, 'skills', entry.name)
          if (!fs.existsSync(sourceDir)) continue
          if (fs.existsSync(activeDir)) fs.rmSync(activeDir, { recursive: true, force: true })
          fs.mkdirSync(store.userSkillsRoot, { recursive: true })
          fs.cpSync(sourceDir, activeDir, { recursive: true })
          if (fs.existsSync(archiveDir)) fs.rmSync(archiveDir, { recursive: true, force: true })
          restored.push(entry.name)
        } else if (fs.existsSync(activeDir)) {
          fs.mkdirSync(path.dirname(archiveDir), { recursive: true })
          if (fs.existsSync(archiveDir)) fs.rmSync(activeDir, { recursive: true, force: true })
          else moveDirectory(activeDir, archiveDir)
        }
      }
      store.saveState(manifest.state)
      store.appendAudit({ kind: 'curator', action: 'rollback', backupId: id, restored })
      return { id, restored }
    })
  }

  function curatorRunSync({ dryRun = false, trigger = 'manual' } = {}) {
    if (curatorRunBusy) throw new Error('A curator run is already in progress.')
    curatorRunBusy = true
    try {
      return store.withStateLock(() => {
        const state = store.loadState()
        const now = Date.now()
        const nowStamp = new Date(now).toISOString()
        const archiveRoot = path.join(store.userSkillsRoot, '.archive')
        const transitions = []
        for (const entry of state.skills) {
          if (!entry || entry.scope !== 'user') continue
          if (entry.pinned || entry.locked) continue
          if (entry.state === 'archived') continue
          const last = Date.parse(entry.lastUsedAt || entry.updatedAt || entry.createdAt || '') || now
          const ageDays = (now - last) / 86400000
          if (ageDays >= settings.curator.archiveAfterDays) transitions.push({ entry, to: 'archived', ageDays })
          else if (ageDays >= settings.curator.staleAfterDays && (entry.state || 'active') !== 'stale') transitions.push({ entry, to: 'stale', ageDays })
        }
        const lines = []
        if (transitions.length === 0) {
          lines.push(`No lifecycle changes are due (stale after ${settings.curator.staleAfterDays}d, archive after ${settings.curator.archiveAfterDays}d).`)
          if (!dryRun) {
            state.curator.lastRunAt = nowStamp
            store.saveState(state)
          }
          return lines.join('\n')
        }
        lines.push(dryRun ? `Dry run: ${transitions.length} change(s) would be made.` : `${transitions.length} change(s):`)
        if (dryRun) {
          for (const item of transitions) lines.push(`  ${item.entry.name}: ${item.entry.state || 'active'} → ${item.to} (unused ${Math.floor(item.ageDays)}d)`)
          return lines.join('\n')
        }
        let backup
        try {
          backup = createBackup(state, `${trigger} curator run`)
        } catch (error) {
          throw new Error(`Curator run aborted: backup failed: ${messageOf(error)}`)
        }
        lines.push(`Backup: ${backup.id}`)
        for (const item of transitions) {
          const entry = item.entry
          if (item.to === 'stale') {
            lines.push(`  ${entry.name}: ${entry.state || 'active'} → stale (unused ${Math.floor(item.ageDays)}d)`)
            entry.state = 'stale'
            entry.staleAt = nowStamp
          } else {
            const source = path.join(store.userSkillsRoot, entry.name)
            const destination = path.join(archiveRoot, entry.name)
            if (!fs.existsSync(source)) {
              lines.push(`  ${entry.name}: skipped (active directory missing)`)
              continue
            }
            if (fs.existsSync(destination)) {
              lines.push(`  ${entry.name}: skipped (archive already contains this name)`)
              continue
            }
            try {
              moveDirectory(source, destination)
              lines.push(`  ${entry.name}: ${entry.state || 'active'} → archived (unused ${Math.floor(item.ageDays)}d)`)
              entry.state = 'archived'
              entry.archivedAt = nowStamp
            } catch (error) {
              lines.push(`  ${entry.name}: archive failed: ${messageOf(error)}`)
            }
          }
        }
        state.curator.lastRunAt = nowStamp
        store.saveState(state)
        store.appendAudit({ kind: 'curator', action: 'run', trigger, backupId: backup.id, transitions: transitions.map(item => ({ name: item.entry.name, to: item.to })) })
        return lines.join('\n')
      })
    } finally {
      curatorRunBusy = false
    }
  }

  function restoreArchivedSkill(name) {
    return store.withStateLock(() => {
      const state = store.loadState()
      const entry = findUserManagedEntryOrThrow(state, name)
      if (entry.state !== 'archived') throw new Error(`Skill "${name}" is not archived (state: ${entry.state || 'active'}).`)
      const archiveDir = path.join(store.userSkillsRoot, '.archive', name)
      const activeDir = path.join(store.userSkillsRoot, name)
      if (fs.existsSync(activeDir)) throw new Error(`Cannot restore "${name}": ${activeDir} already exists.`)
      if (!fs.existsSync(archiveDir)) throw new Error(`Cannot restore "${name}": archived directory is missing at ${archiveDir}.`)
      moveDirectory(archiveDir, activeDir)
      entry.state = 'active'
      entry.archivedAt = null
      entry.lastUsedAt = nowIso()
      store.saveState(state)
      store.appendAudit({ kind: 'curator', action: 'restore', name, actor: '' })
      return `Restored skill "${name}" to ${activeDir}.`
    })
  }

  function forgetTrackedSkill(name) {
    return store.withStateLock(() => {
      const state = store.loadState()
      const entry = findUserManagedEntryOrThrow(state, name)
      if (entry.state !== 'archived' && fileExists(path.join(store.userSkillsRoot, name, 'SKILL.md'))) {
        throw new Error(`Skill "${name}" still exists at ${path.join(store.userSkillsRoot, name)}. Delete it with skill_manage before forgetting its tracking record.`)
      }
      state.skills = state.skills.filter(item => item !== entry)
      store.saveState(state)
      store.appendAudit({ kind: 'curator', action: 'forget', name })
      return entry.state === 'archived'
        ? `Stopped tracking "${name}". Its archived files remain under ${path.join(store.userSkillsRoot, '.archive', name)}.`
        : `Stopped tracking "${name}". No active skill files were present.`
    })
  }

  function findUserManagedEntry(state, name) {
    return state.skills.find(entry => entry && entry.name === name && entry.scope === 'user')
  }

  function findUserManagedEntryOrThrow(state, name) {
    const entry = findUserManagedEntry(state, name)
    if (!entry) throw new Error(`Managed user skill "${name}" was not found. Use /curator list to see managed skills.`)
    return entry
  }

  function setCuratorFlag(sub, name) {
    if (!name) throw new Error(`Usage: /curator ${sub} <skill>`)
    return store.withStateLock(() => {
      const state = store.loadState()
      const entry = findUserManagedEntryOrThrow(state, name)
      if (sub === 'pin') entry.pinned = true
      else if (sub === 'unpin') entry.pinned = false
      else if (sub === 'lock') entry.locked = true
      else if (sub === 'unlock') entry.locked = false
      store.saveState(state)
      store.appendAudit({ kind: 'curator', action: sub, name })
      return `${entry.name}: pinned=${!!entry.pinned}, locked=${!!entry.locked}`
    })
  }

  function curatorStatusText() {
    const state = store.loadState()
    const managed = state.skills.filter(entry => entry && entry.scope === 'user')
    const counts = { active: 0, stale: 0, archived: 0 }
    for (const entry of managed) counts[entry.state || 'active'] = (counts[entry.state || 'active'] || 0) + 1
    const pending = store.loadPending().items.length
    const lines = [
      'Learning loop curator',
      `  enabled: ${settings.curator.enabled}`,
      `  paused: ${state.curator.paused}`,
      `  interval: ${settings.curator.intervalHours}h (auto check runs at a completed turn)`,
      `  stale after: ${settings.curator.staleAfterDays}d, archive after: ${settings.curator.archiveAfterDays}d`,
      `  last run: ${state.curator.lastRunAt || 'never'}`,
      `  managed user skills: ${managed.length} (active ${counts.active}, stale ${counts.stale}, archived ${counts.archived})`,
      `  LLM consolidation: ${settings.curator.llmConsolidation ? 'on (opt-in)' : 'off'}`,
      `  backups: ${listBackups().length}`,
      `  pending writes: ${pending} (review.writeApproval=${settings.review.writeApproval}, review.autoWrite=${settings.review.autoWrite})`,
    ]
    for (const entry of managed.slice(0, 30)) {
      const flags = [entry.pinned ? 'pinned' : '', entry.locked ? 'locked' : ''].filter(Boolean).join(',')
      lines.push(`  - ${entry.name}: ${entry.state || 'active'}, used ${entry.useCount || 0}, viewed ${entry.viewCount || 0}, patched ${entry.patchCount || 0}${flags ? `, ${flags}` : ''}, last used ${entry.lastUsedAt || 'never'}`)
    }
    if (managed.length > 30) lines.push(`  … ${managed.length - 30} more; use /curator list.`)
    return lines.join('\n')
  }

  function curatorListText() {
    const state = store.loadState()
    if (state.skills.length === 0) return 'No managed skills are tracked yet.'
    const lines = state.skills.map(entry => {
      const flags = [entry.pinned ? 'pinned' : '', entry.locked ? 'locked' : ''].filter(Boolean).join(',')
      return `- ${entry.name} [${entry.scope}] state=${entry.state || 'active'}, used=${entry.useCount || 0}, viewed=${entry.viewCount || 0}, patched=${entry.patchCount || 0}${flags ? `, ${flags}` : ''}, root=${entry.root || '?'}`
    })
    return lines.slice(0, 120).join('\n') + (lines.length > 120 ? `\n… ${lines.length - 120} more` : '')
  }

  function curatorBackupsText() {
    const ids = listBackups()
    if (ids.length === 0) return 'No curator backups found.'
    return ids.map(id => {
      const manifest = readJsonFile(path.join(store.backupsDir, id, 'manifest.json'), null)
      if (!manifest) return `- ${id} (unreadable manifest)`
      return `- ${id}: ${manifest.reason || 'no reason'} (${Array.isArray(manifest.skills) ? manifest.skills.length : 0} skills)`
    }).join('\n')
  }

  function pendingText() {
    const items = store.loadPending().items
    if (items.length === 0) return 'No pending writes.'
    const lines = [`Pending writes (${items.length}) — user approval required:`]
    for (const item of items) {
      lines.push(`- ${item.id} [${item.kind}] ${item.summary || item.args?.action || ''}${item.restriction ? ` (${item.restriction})` : ''} — staged ${item.createdAt}`)
    }
    lines.push('Approve: /curator approve <id|all> — Reject: /curator reject <id|all>')
    return lines.join('\n')
  }

  function curatorReviewsText() {
    const records = store.listReviewRecords(8)
    const pending = store.loadPending().items
    const lines = []
    if (records.length === 0) lines.push('No background review records yet.')
    else {
      lines.push('Background review records (latest first):')
      for (const record of records) {
        const actions = Array.isArray(record.actions) && record.actions.length > 0
          ? record.actions.map(action => `${action.tool}:${action.action || '?'}${action.name ? `:${action.name}` : ''}${action.target ? `@${action.target}` : ''}${action.id ? `#${action.id}` : ''}`).join(', ')
          : 'no writes'
        lines.push(`- ${record.startedAt || record.createdAt || record.id} [${record.kind}/${record.trigger || '?'}] ${record.outcome || 'unknown'}${record.durationMs !== undefined ? ` (${record.durationMs}ms)` : ''}: ${actions}${record.summary ? ` | ${String(record.summary).replace(/\s+/g, ' ').slice(0, 160)}` : ''}${record.error ? ` | error: ${record.error}` : ''}`)
      }
    }
    lines.push('')
    lines.push(pending.length === 0 ? 'Pending writes: none.' : `Pending writes (${pending.length}):`)
    for (const item of pending.slice(0, 10)) lines.push(`- ${item.id} [${item.kind}] ${item.summary || ''}`)
    if (pending.length > 10) lines.push(`… and ${pending.length - 10} more; use /curator pending.`)
    if (pending.length > 0) lines.push('Review with /curator pending; approve or reject with /curator approve|reject <id|all>.')
    return lines.join('\n')
  }

  function auditText(limit = 20) {
    const records = store.listAudit(limit)
    if (records.length === 0) return 'No audit records yet.'
    return records.map(record => {
      const parts = [record.ts, record.kind, record.action]
      if (record.actor) parts.push(`actor=${record.actor}`)
      if (record.origin) parts.push(`origin=${record.origin}`)
      if (record.target) parts.push(`target=${record.target}`)
      if (record.pendingId) parts.push(`pending=${record.pendingId}`)
      if (record.memoryId) parts.push(`id=${record.memoryId}`)
      if (record.outcome) parts.push(`outcome=${record.outcome}`)
      if (record.summary) parts.push(truncateText(String(record.summary).replace(/\s+/g, ' '), 120))
      if (record.error) parts.push(`error=${truncateText(String(record.error), 120)}`)
      if (Array.isArray(record.ids)) parts.push(`ids=${record.ids.length}`)
      return `- ${parts.join(' ')}`
    }).join('\n')
  }

  function memoryText(cwd) {
    return [
      memoryService.statusText(cwd),
      '',
      'Recent memory audit:',
      auditTextByKind('memory', 6),
    ].join('\n')
  }

  function auditTextByKind(kind, limit) {
    const records = store.listAudit(limit, kind)
    if (records.length === 0) return '  (none)'
    return records.map(record => `- ${record.ts} ${record.action}${record.target ? ` target=${record.target}` : ''}${record.memoryId ? ` id=${record.memoryId}` : ''}${record.ids ? ` ids=${record.ids.length}` : ''}${record.outcome ? ` outcome=${record.outcome}` : ''}${record.summary ? ` ${truncateText(String(record.summary).replace(/\s+/g, ' '), 100)}` : ''}`).join('\n')
  }

  async function runCuratorConsolidation(parent, trigger) {
    if (!parent || consolidationBusy) return
    consolidationBusy = true
    const started = Date.now()
    const startedAt = nowIso()
    let record = { kind: 'curation', trigger, startedAt }
    try {
      const state = store.loadState()
      const skills = state.skills.filter(entry => entry && entry.scope === 'user' && entry.state !== 'archived')
      if (skills.length === 0) {
        record = { ...record, outcome: 'skipped', durationMs: Date.now() - started, summary: 'No managed user skills to consolidate.' }
        return
      }
      let backupId = null
      try {
        const backup = createBackup(store.loadState(), `${trigger} consolidation`)
        backupId = backup.id
      } catch (error) {
        throw new Error(`consolidation aborted: backup failed: ${messageOf(error)}`)
      }
      const lines = skills.map(entry =>
        `- ${entry.name}: state=${entry.state || 'active'}, pinned=${!!entry.pinned}, locked=${!!entry.locked}, used=${entry.useCount || 0}, viewed=${entry.viewCount || 0}, patched=${entry.patchCount || 0}, lastUsed=${entry.lastUsedAt || 'never'}`)
      const custom = String(settings.curator.consolidationPrompt || '').trim()
      const body = custom || CONSOLIDATION_POLICY
      const prompt = [
        'You are performing scheduled maintenance of a user-scope skill library for DeepSeek Harness. You are not talking to the user and must use only skill_manage.',
        body,
        '',
        'Managed user skills:',
        ...lines,
      ].join('\n')
      const result = await reviewService.runSideAgent(parent, prompt, ['skill_manage'], settings.review.timeoutMs, { consolidation: true })
      record = {
        ...record,
        reviewSessionId: result.childSessionId,
        outcome: result.timedOut ? 'timeout' : (result.turnEndReason === 'completed' ? 'completed' : `turn-${result.turnEndReason || 'unknown'}`),
        durationMs: Date.now() - started,
        actions: result.actions,
        summary: result.summary,
        backupId,
      }
    } catch (error) {
      record = { ...record, outcome: 'error', durationMs: Date.now() - started, error: messageOf(error) }
    } finally {
      store.writeReviewRecord(record)
      store.appendAudit({ kind: 'curation', action: 'consolidate', outcome: record.outcome, actions: Array.isArray(record.actions) ? record.actions.length : 0 })
      consolidationBusy = false
    }
  }

  function maybeAutoCurator(parent) {
    if (!settings.curator.enabled) return
    const state = store.loadState()
    if (state.curator.paused) return
    const now = Date.now()
    const last = state.curator.lastRunAt ? Date.parse(state.curator.lastRunAt) : NaN
    if (settings.curator.intervalHours > 0) {
      if (!Number.isFinite(last)) {
        store.updateState(current => {
          if (!current.curator.lastRunAt) current.curator.lastRunAt = new Date(now).toISOString()
        })
        return
      }
      if (now - last < settings.curator.intervalHours * 3600 * 1000) return
    }
    try {
      curatorRunSync({ dryRun: false, trigger: 'auto' })
    } catch (error) {
      console.warn(`[learning-loop] automatic curator check failed: ${messageOf(error)}`)
      return
    }
    if (settings.curator.llmConsolidation && parent) void runCuratorConsolidation(parent, 'auto')
  }

  async function handleCuratorCommand(invocation) {
    const raw = typeof invocation.rawInput === 'string' ? invocation.rawInput.trim() : ''
    const parts = raw.split(/\s+/).filter(Boolean)
    const sub = (parts[0] || 'status').toLowerCase()
    const arg = parts[1]
    const actorId = invocation.agent && invocation.agent.id ? invocation.agent.id : ''
    const cwd = resolveCwd(runtime.ctx, invocation.agent)
    try {
      switch (sub) {
        case 'status': return { kind: 'success', text: curatorStatusText() }
        case 'list': return { kind: 'success', text: curatorListText() }
        case 'run': return { kind: 'success', text: curatorRunSync({ dryRun: parts.includes('--dry-run'), trigger: 'manual' }) }
        case 'pause': {
          store.updateState(state => { state.curator.paused = true })
          return { kind: 'success', text: 'Curator automatic runs are paused. /curator resume re-enables them.' }
        }
        case 'resume': {
          store.updateState(state => { state.curator.paused = false })
          return { kind: 'success', text: 'Curator automatic runs are resumed.' }
        }
        case 'pin': case 'unpin': case 'lock': case 'unlock':
          return { kind: 'success', text: setCuratorFlag(sub, arg) }
        case 'restore':
          if (!arg) return { kind: 'error', text: 'Usage: /curator restore <skill>' }
          return { kind: 'success', text: restoreArchivedSkill(arg) }
        case 'forget':
          if (!arg) return { kind: 'error', text: 'Usage: /curator forget <skill>' }
          return { kind: 'success', text: forgetTrackedSkill(arg) }
        case 'backup': {
          const backup = createBackup(store.loadState(), 'manual')
          store.appendAudit({ kind: 'curator', action: 'backup', backupId: backup.id, skills: backup.skills.length })
          return { kind: 'success', text: `Backup ${backup.id} created at ${backup.dir} (${backup.skills.length} skills).` }
        }
        case 'backups': return { kind: 'success', text: curatorBackupsText() }
        case 'rollback': {
          const result = rollbackCurator(arg)
          return { kind: 'success', text: `Rolled back to backup ${result.id}. Restored ${result.restored.length} skill(s): ${result.restored.join(', ') || '(none)'}` }
        }
        case 'consolidate': {
          if (consolidationBusy) return { kind: 'error', text: 'Consolidation is already running. Check /curator reviews.' }
          void runCuratorConsolidation(invocation.agent, 'manual')
          return { kind: 'success', text: 'Skill consolidation started in the background (tracked user skills only, skill_manage only; writes respect review.writeApproval and review.autoWrite). Check /curator reviews when it finishes.' }
        }
        case 'reviews': return { kind: 'success', text: curatorReviewsText() }
        case 'pending': return { kind: 'success', text: pendingText() }
        case 'approve': {
          if (!arg) return { kind: 'error', text: 'Usage: /curator approve <id|all>' }
          if (arg === 'all') {
            const results = gate.approveAll(actorId)
            if (results.length === 0) return { kind: 'success', text: 'No pending writes to approve.' }
            return { kind: results.every(item => item.ok) ? 'success' : 'error', text: results.map(item => `${item.id}: ${item.ok ? 'approved' : `failed: ${item.message}`}`).join('\n') }
          }
          return { kind: 'success', text: gate.approve(arg, actorId).message }
        }
        case 'reject': {
          if (!arg) return { kind: 'error', text: 'Usage: /curator reject <id|all>' }
          if (arg === 'all') {
            const ids = gate.rejectAll(actorId)
            return { kind: 'success', text: ids.length === 0 ? 'No pending writes to reject.' : `Rejected pending writes: ${ids.join(', ')}` }
          }
          return { kind: 'success', text: gate.reject(arg, actorId).message }
        }
        case 'audit': {
          const limit = arg && Number.isSafeInteger(Number(arg)) ? Number(arg) : 20
          return { kind: 'success', text: auditText(Math.max(1, Math.min(200, limit))) }
        }
        case 'memory': return { kind: 'success', text: memoryText(cwd) }
        default:
          return { kind: 'error', text: `Unknown /curator subcommand "${sub}". Use one of: ${CURATOR_SUBCOMMANDS.join(', ')}` }
      }
    } catch (error) {
      return { kind: 'error', text: `Curator error: ${messageOf(error)}` }
    }
  }

  return {
    handleCuratorCommand,
    maybeAutoCurator,
    runCuratorConsolidation,
    curatorRunSync,
    createBackup,
    listBackups,
    rollbackCurator,
    statusText: curatorStatusText,
    pendingList: () => store.loadPending().items,
    listReviews: () => store.listReviewRecords(20),
    listAudit: (limit, kind) => store.listAudit(limit, kind),
  }
}
