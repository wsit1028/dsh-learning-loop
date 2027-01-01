/**
 * Panel-editable settings overlay.
 *
 * The Cordis config stays the base layer. Values saved from the panel live in
 * `<dataDir>/settings.json` as a partial override and are applied over that
 * base on load. The live settings object is mutated in place so every service
 * that captured it (gate, review, injection, memory, curator, phase4 API) sees
 * the new values immediately. "Restore configuration defaults" removes the
 * override file and restores the base values.
 */
import fs from 'node:fs'
import { resolveSettings } from './config.js'
import { writeJsonAtomic, nowIso, messageOf } from './util.js'

export const SETTINGS_FILE_VERSION = 1
export const PROMPT_MAX_CHARS = 16000

function invalid(message) {
  const error = new Error(message)
  error.code = 'INVALID_SETTINGS'
  error.status = 400
  return error
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

function section(fields) {
  return { type: 'section', fields }
}

const bool = { type: 'bool' }
const int = (min, max) => ({ type: 'int', min, max })
const number = (min, max) => ({ type: 'number', min, max })
const string = (max) => ({ type: 'string', max })

/** Complete editable shape with safety bounds. Unknown or missing keys are rejected. */
const SETTINGS_SHAPE = {
  userCharLimit: int(1, 1000000),
  workspaceCharLimit: int(1, 1000000),
  skillBodySoftLimit: int(100, 1000000),
  memory: section({
    sessionSummary: section({ enabled: bool, tokenBudget: int(1, 20000), prompt: string(PROMPT_MAX_CHARS) }),
    recall: section({ enabled: bool, topK: int(1, 50), tokenBudget: int(1, 20000), prompt: string(PROMPT_MAX_CHARS) }),
    rules: section({ enabled: bool, tokenBudget: int(1, 20000), prompt: string(PROMPT_MAX_CHARS) }),
  }),
  reflect: section({ prompt: string(PROMPT_MAX_CHARS) }),
  summary: section({
    enabled: bool,
    provider: string(128),
    model: string(128),
    maxChars: int(20, 140),
    timeoutMs: int(1000, 120000),
  }),
  review: section({
    enabled: bool,
    everyTurns: int(1, 1000),
    provider: string(128),
    model: string(128),
    maxTranscriptChars: int(100, 500000),
    timeoutMs: int(1000, 3600000),
    autoWrite: bool,
    writeApproval: bool,
    prompt: string(PROMPT_MAX_CHARS),
  }),
  curator: section({
    enabled: bool,
    intervalHours: number(0, 8760),
    staleAfterDays: number(0.01, 3650),
    archiveAfterDays: number(0.01, 3650),
    backupKeep: int(1, 100),
    llmConsolidation: bool,
    consolidationPrompt: string(PROMPT_MAX_CHARS),
  }),
}

function validateValue(spec, value, pathParts) {
  const name = pathParts.join('.')
  if (spec.type === 'section') {
    if (!isPlainObject(value)) throw invalid(`${name} must be an object`)
    const allowed = Object.keys(spec.fields)
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) throw invalid(`Unknown setting "${pathParts.concat(key).join('.')}"`)
    }
    const out = {}
    for (const key of allowed) {
      if (value[key] === undefined) throw invalid(`Setting "${pathParts.concat(key).join('.')}" is required`)
      out[key] = validateValue(spec.fields[key], value[key], pathParts.concat(key))
    }
    return out
  }
  if (spec.type === 'bool') {
    if (typeof value !== 'boolean') throw invalid(`${name} must be a boolean`)
    return value
  }
  if (spec.type === 'int') {
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) throw invalid(`${name} must be an integer`)
    if (value < spec.min || value > spec.max) throw invalid(`${name} must be between ${spec.min} and ${spec.max}`)
    return value
  }
  if (spec.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw invalid(`${name} must be a finite number`)
    if (value < spec.min || value > spec.max) throw invalid(`${name} must be between ${spec.min} and ${spec.max}`)
    return value
  }
  if (spec.type === 'string') {
    if (typeof value !== 'string') throw invalid(`${name} must be a string`)
    if (value.length > spec.max) throw invalid(`${name} must be at most ${spec.max} characters`)
    return value
  }
  throw invalid(`${name} has an unsupported setting type`)
}

/** Validate a complete settings object and let the configuration resolver enforce cross-field rules. */
export function normalizeSettingsInput(value) {
  if (!isPlainObject(value)) throw invalid('settings must be an object')
  const checked = validateValue(section(SETTINGS_SHAPE), value, [])
  try {
    return resolveSettings(checked)
  } catch (error) {
    throw invalid(messageOf(error))
  }
}

function mergeOverrides(base, patch) {
  if (!isPlainObject(patch)) return patch
  const out = isPlainObject(base) ? { ...base } : {}
  for (const key of Object.keys(patch)) {
    const value = patch[key]
    out[key] = isPlainObject(value) && isPlainObject(out[key]) ? mergeOverrides(out[key], value) : value
  }
  return out
}

function diffSettings(base, current) {
  const out = {}
  for (const key of Object.keys(current)) {
    const left = base[key]
    const right = current[key]
    if (isPlainObject(left) && isPlainObject(right)) {
      const nested = diffSettings(left, right)
      if (Object.keys(nested).length > 0) out[key] = nested
    } else if (left !== right) {
      out[key] = right
    }
  }
  return out
}

/** Mutate the live settings object in place, keeping nested object identities stable. */
function applyInPlace(target, next) {
  for (const key of Object.keys(next)) {
    const value = next[key]
    if (isPlainObject(value) && isPlainObject(target[key])) applyInPlace(target[key], value)
    else target[key] = value
  }
  for (const key of Object.keys(target)) {
    if (!(key in next)) delete target[key]
  }
}

function readStoredOverrides(file) {
  let raw
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if (error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return { exists: false, overrides: {}, updatedAt: null }
    throw error
  }
  if (!raw.trim()) return { exists: false, overrides: {}, updatedAt: null }
  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`settings file is not valid JSON: ${messageOf(error)}`)
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.overrides)) {
    throw new Error('settings file has no overrides object')
  }
  if (parsed.version !== undefined && parsed.version !== SETTINGS_FILE_VERSION) {
    throw new Error(`settings file version ${String(parsed.version)} is not supported`)
  }
  return { exists: true, overrides: parsed.overrides, updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null }
}

export function createSettingsManager({ base, file }) {
  const baseSettings = resolveSettings(clone(base))
  const current = resolveSettings(clone(baseSettings))
  let updatedAt = null
  let warning = null

  try {
    const stored = readStoredOverrides(file)
    if (stored.exists) {
      const merged = mergeOverrides(baseSettings, stored.overrides)
      const next = normalizeSettingsInput(merged)
      applyInPlace(current, next)
      updatedAt = stored.updatedAt
    }
  } catch (error) {
    warning = `Stored panel settings at ${file} were ignored: ${messageOf(error)}`
    console.warn(`[learning-loop] ${warning}`)
  }

  function state() {
    const overrides = diffSettings(baseSettings, current)
    return {
      settings: clone(current),
      meta: {
        hasOverrides: Object.keys(overrides).length > 0,
        updatedAt,
        file,
        warning,
      },
    }
  }

  function update(input) {
    const next = normalizeSettingsInput(input)
    const overrides = diffSettings(baseSettings, next)
    const stamp = nowIso()
    try {
      if (Object.keys(overrides).length === 0) {
        fs.rmSync(file, { force: true })
      } else {
        writeJsonAtomic(file, { version: SETTINGS_FILE_VERSION, updatedAt: stamp, overrides })
      }
    } catch (error) {
      throw new Error(`could not persist learning-loop settings: ${messageOf(error)}`)
    }
    applyInPlace(current, next)
    updatedAt = Object.keys(overrides).length === 0 ? null : stamp
    warning = null
    return state()
  }

  function reset() {
    try {
      fs.rmSync(file, { force: true })
    } catch (error) {
      throw new Error(`could not clear learning-loop settings: ${messageOf(error)}`)
    }
    const next = resolveSettings(clone(baseSettings))
    applyInPlace(current, next)
    updatedAt = null
    warning = null
    return state()
  }

  return {
    current,
    file,
    base: baseSettings,
    state,
    update,
    reset,
  }
}
