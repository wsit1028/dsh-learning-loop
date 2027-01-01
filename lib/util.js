import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { randomBytes, randomUUID } from 'node:crypto'

export function messageOf(error) {
  return error && typeof error === 'object' && typeof error.message === 'string' ? error.message : String(error)
}

export function isPositiveSafeInt(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

export function isNonNegativeFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

export function isPositiveFinite(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

export function nowIso() {
  return new Date().toISOString()
}

export function dshHome(env = process.env) {
  return env.DSH_HOME || path.join(os.homedir(), '.dsh')
}

export function userStoreDir(env = process.env) {
  if (env.DSH_PROFILE_DIR) return path.join(env.DSH_PROFILE_DIR, 'learning-loop')
  return path.join(dshHome(env), 'learning-loop')
}

export function projectRootFor(cwd) {
  const start = path.resolve(cwd || process.cwd())
  let dir = start
  for (;;) {
    if (fs.existsSync(path.join(dir, '.git'))) return dir
    const parent = path.dirname(dir)
    if (parent === dir) return start
    dir = parent
  }
}

export function skillRootsForCwd(cwd, env = process.env) {
  return {
    project: path.join(projectRootFor(cwd), '.dsh', 'skills'),
    user: path.join(dshHome(env), 'skills'),
  }
}

export function resolveCwd(ctx, agent, session) {
  const workingDirectory = ctx && typeof ctx.get === 'function' ? ctx.get('workingDirectory') : undefined
  const live = session ?? (agent ? agent.session : undefined)
  if (live) {
    if (workingDirectory && typeof workingDirectory.get === 'function') {
      try {
        const directory = workingDirectory.get(live)
        if (typeof directory === 'string' && directory.length > 0) return directory
      } catch {}
    }
    if (live.header && typeof live.header.cwd === 'string' && live.header.cwd.length > 0) return live.header.cwd
  }
  if (workingDirectory && typeof workingDirectory.defaultDirectory === 'string' && workingDirectory.defaultDirectory.length > 0) {
    return workingDirectory.defaultDirectory
  }
  return process.cwd()
}

export function workspaceMemoryFilePath(cwd) {
  return path.join(projectRootFor(cwd), '.dsh', 'learning', 'memory.jsonl')
}

export function userMemoryFilePath(env = process.env) {
  return path.join(userStoreDir(env), 'memory.jsonl')
}

export function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return ''
    throw error
  }
}

export function writeTextAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`,
  )
  fs.writeFileSync(temp, text, 'utf8')
  try {
    fs.renameSync(temp, file)
  } catch (error) {
    try {
      fs.copyFileSync(temp, file)
      fs.rmSync(temp, { force: true })
    } catch {
      try { fs.rmSync(temp, { force: true }) } catch {}
      throw error
    }
  }
}

export function readJsonFile(file, fallback) {
  const raw = readText(file)
  if (!raw.trim()) return fallback
  try {
    return JSON.parse(raw)
  } catch (error) {
    console.warn(`[learning-loop] ignoring unreadable JSON at ${file}: ${messageOf(error)}`)
    return fallback
  }
}

export function writeJsonAtomic(file, value) {
  writeTextAtomic(file, JSON.stringify(value, null, 2) + '\n')
}

export function readJsonLines(file) {
  const raw = readText(file)
  if (!raw.trim()) return []
  const records = []
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue
    try {
      records.push(JSON.parse(line))
    } catch (error) {
      console.warn(`[learning-loop] ignoring malformed line in ${file}: ${messageOf(error)}`)
    }
  }
  return records
}

export function appendJsonLine(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.appendFileSync(file, JSON.stringify(value) + '\n', 'utf8')
}

export function writeJsonLinesAtomic(file, records) {
  writeTextAtomic(file, records.map(record => JSON.stringify(record)).join('\n') + (records.length > 0 ? '\n' : ''))
}

export function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
}

/**
 * Small cross-process lock for plugin-owned data files. Locks are advisory;
 * the file is created with O_EXCL and removed by the holder. A stale lock older
 * than staleMs is broken so a crashed process cannot block the profile forever.
 */
export function withFileLockSync(lockFile, fn, options = {}) {
  const timeoutMs = options.timeoutMs ?? 5000
  const staleMs = options.staleMs ?? 15000
  fs.mkdirSync(path.dirname(lockFile), { recursive: true })
  const started = Date.now()
  let fd
  for (;;) {
    try {
      fd = fs.openSync(lockFile, 'wx')
      break
    } catch (error) {
      if (!error || error.code !== 'EEXIST') throw error
      try {
        const stat = fs.statSync(lockFile)
        if (Date.now() - stat.mtimeMs > staleMs) {
          fs.rmSync(lockFile, { force: true })
          continue
        }
      } catch {}
      if (Date.now() - started > timeoutMs) throw new Error(`Timed out waiting for lock ${lockFile}`)
      sleepSync(20)
    }
  }
  try {
    try { fs.writeSync(fd, String(process.pid)) } catch {}
    return fn()
  } finally {
    try { fs.closeSync(fd) } catch {}
    try { fs.rmSync(lockFile, { force: true }) } catch {}
  }
}

export function newId(prefix, bytes = 5) {
  return `${prefix}${randomBytes(bytes).toString('hex')}`
}

export function makeUserMessage(text, options = {}) {
  const source = { kind: options.kind || 'user' }
  if (options.form) source.form = options.form
  if (options.summary) source.summary = options.summary
  return {
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source,
  }
}

export function contentToText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  const parts = []
  for (const block of content) {
    if (block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string') parts.push(block.text)
  }
  return parts.join('\n')
}

export function estimateTokens(text) {
  const value = String(text || '')
  const cjk = (value.match(/[\u3400-\u9fff]/g) || []).length
  const rest = value.replace(/[\u3400-\u9fff]/g, ' ')
  const words = rest.trim() ? rest.trim().split(/\s+/).length : 0
  return Math.max(1, Math.ceil(cjk + words * 1.3))
}

export function truncateText(text, maxChars) {
  const value = String(text || '')
  if (value.length <= maxChars) return value
  return value.slice(0, Math.max(0, maxChars - 1)) + '…'
}

export function normalizeMemoryText(text) {
  return String(text || '').replace(/\r\n/g, '\n').trim()
}

export function entriesFromMarkdown(text) {
  return String(text || '').replace(/\r\n/g, '\n').split(/\n\s*\n/).map(value => value.trim()).filter(Boolean)
}

const SECRET_PATTERNS = [
  ['private-key', /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  ['api-key', /\b(?:sk-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/],
  ['bearer-token', /\bBearer\s+[A-Za-z0-9._~+/-]{20,}=*/i],
  ['password-assignment', /\b(?:password|passwd|api[_-]?key|secret|access[_-]?token|refresh[_-]?token)\s*[:=]\s*["']?[A-Za-z0-9._~+/-]{12,}["']?/i],
]

/** Names of credential-like patterns found in text; never returns the matched secret. */
export function scanForSecrets(text) {
  const value = String(text || '')
  const hits = []
  for (const [name, pattern] of SECRET_PATTERNS) {
    if (pattern.test(value)) hits.push(name)
  }
  return hits
}

export function textForSecretScan(kind, args) {
  if (!args || typeof args !== 'object') return ''
  if (kind === 'memory') return [args.content, args.old_text].filter(value => typeof value === 'string').join('\n')
  if (kind === 'skill') {
    return [args.description, args.content, args.new_string, args.file_path].filter(value => typeof value === 'string').join('\n')
  }
  return JSON.stringify(args)
}
