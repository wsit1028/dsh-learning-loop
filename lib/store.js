import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import {
  userStoreDir,
  dshHome,
  userMemoryFilePath,
  workspaceMemoryFilePath,
  projectRootFor,
  readText,
  writeJsonAtomic,
  readJsonFile,
  appendJsonLine,
  withFileLockSync,
  nowIso,
} from './util.js'

function defaultState() {
  return {
    version: 1,
    skills: [],
    curator: { lastRunAt: null, paused: false },
  }
}

export function createStore({ env = process.env } = {}) {
  const dataDir = userStoreDir(env)
  const stateFile = path.join(dataDir, 'state.json')
  const pendingFile = path.join(dataDir, 'pending.json')
  const auditFile = path.join(dataDir, 'audit.jsonl')
  const reviewsDir = path.join(dataDir, 'reviews')
  const backupsDir = path.join(dataDir, 'curator-backups')
  const locksDir = path.join(dataDir, 'locks')
  const userSkillsRoot = path.join(dshHome(env), 'skills')

  function lockPath(name) {
    return path.join(locksDir, `${name}.lock`)
  }

  function withLock(name, fn) {
    return withFileLockSync(lockPath(name), fn)
  }

  function loadState() {
    const raw = readText(stateFile)
    if (!raw.trim()) return defaultState()
    let parsed
    try {
      parsed = JSON.parse(raw)
    } catch (error) {
      throw new Error(`learning-loop state file is unreadable at ${stateFile}: ${error.message}`)
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`learning-loop state file at ${stateFile} is not a JSON object`)
    }
    return {
      version: 1,
      skills: Array.isArray(parsed.skills) ? parsed.skills.filter(entry => entry && typeof entry === 'object' && typeof entry.name === 'string' && typeof entry.scope === 'string') : [],
      curator: {
        lastRunAt: parsed.curator && typeof parsed.curator.lastRunAt === 'string' ? parsed.curator.lastRunAt : null,
        paused: !!(parsed.curator && parsed.curator.paused),
      },
    }
  }

  function saveState(state) {
    writeJsonAtomic(stateFile, state)
  }

  function updateState(mutator) {
    return withLock('state', () => {
      const state = loadState()
      const result = mutator(state)
      saveState(state)
      return result
    })
  }

  function withStateLock(fn) {
    return withLock('state', fn)
  }

  function loadPending() {
    const value = readJsonFile(pendingFile, null)
    if (!value || typeof value !== 'object') return { version: 1, items: [] }
    return {
      version: 1,
      items: Array.isArray(value.items) ? value.items.filter(item => item && typeof item === 'object' && typeof item.id === 'string') : [],
    }
  }

  function savePending(pending) {
    writeJsonAtomic(pendingFile, { version: 1, items: pending.items })
  }

  function withPendingLock(fn) {
    return withLock('pending', fn)
  }

  function appendAudit(entry) {
    const record = { ts: nowIso(), ...entry }
    try {
      appendJsonLine(auditFile, record)
    } catch (error) {
      console.warn(`[learning-loop] could not append audit record: ${error && error.message ? error.message : String(error)}`)
    }
    return record
  }

  function listAudit(limit = 20, filterKind) {
    const raw = readText(auditFile)
    if (!raw.trim()) return []
    const lines = raw.split(/\r?\n/).filter(Boolean)
    const records = []
    for (let index = lines.length - 1; index >= 0 && records.length < limit; index--) {
      try {
        const record = JSON.parse(lines[index])
        if (!filterKind || record.kind === filterKind) records.push(record)
      } catch {}
    }
    return records
  }

  function writeReviewRecord(record) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const id = `${stamp}-${randomBytes(3).toString('hex')}`
    writeJsonAtomic(path.join(reviewsDir, `${id}.json`), { id, ...record })
    return id
  }

  function listReviewRecords(limit = 20) {
    let names = []
    try {
      names = fs.readdirSync(reviewsDir).filter(name => name.endsWith('.json')).sort().reverse().slice(0, limit)
    } catch {
      return []
    }
    const records = []
    for (const name of names) {
      const record = readJsonFile(path.join(reviewsDir, name), null)
      if (record) records.push(record)
    }
    return records
  }

  function memoryFile(scope, cwd) {
    return scope === 'user' ? userMemoryFilePath(env) : workspaceMemoryFilePath(cwd)
  }

  function legacyMemoryFile(scope, cwd) {
    if (scope === 'user') return path.join(dataDir, 'USER.md')
    return path.join(projectRootFor(cwd), '.dsh', 'learning', 'MEMORY.md')
  }

  function memoryLock(file) {
    const hash = createHash('sha1').update(String(file)).digest('hex').slice(0, 16)
    return `memory-${hash}`
  }

  return {
    env,
    dataDir,
    stateFile,
    pendingFile,
    auditFile,
    reviewsDir,
    backupsDir,
    locksDir,
    userSkillsRoot,
    withLock,
    withStateLock,
    loadState,
    saveState,
    updateState,
    loadPending,
    savePending,
    withPendingLock,
    appendAudit,
    listAudit,
    writeReviewRecord,
    listReviewRecords,
    memoryFile,
    legacyMemoryFile,
    memoryLock,
  }
}
