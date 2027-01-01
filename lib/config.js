import { isPositiveSafeInt, isNonNegativeFinite, isPositiveFinite } from './util.js'

export const DEFAULT_CONFIG = Object.freeze({
  userCharLimit: 1375,
  workspaceCharLimit: 2200,
  skillBodySoftLimit: 24000,
  memory: Object.freeze({
    sessionSummary: Object.freeze({ enabled: true, tokenBudget: 500, prompt: '' }),
    recall: Object.freeze({ enabled: true, topK: 5, tokenBudget: 400, prompt: '' }),
    rules: Object.freeze({ enabled: true, tokenBudget: 300, prompt: '' }),
  }),
  reflect: Object.freeze({ prompt: '' }),
  summary: Object.freeze({
    enabled: true,
    provider: '',
    model: '',
    maxChars: 80,
    timeoutMs: 15000,
  }),
  review: Object.freeze({
    enabled: true,
    everyTurns: 10,
    provider: '',
    model: '',
    maxTranscriptChars: 24000,
    timeoutMs: 180000,
    autoWrite: true,
    writeApproval: true,
    prompt: '',
  }),
  curator: Object.freeze({
    enabled: true,
    intervalHours: 168,
    staleAfterDays: 14,
    archiveAfterDays: 30,
    backupKeep: 5,
    llmConsolidation: false,
    consolidationPrompt: '',
  }),
})

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function readBoolean(target, source, key, label) {
  if (source[key] === undefined) return
  if (typeof source[key] !== 'boolean') throw new TypeError(`${label} must be a boolean`)
  target[key] = source[key]
}

function readPrompt(target, source, key, label) {
  if (source[key] === undefined) return
  if (typeof source[key] !== 'string') throw new TypeError(`${label} must be a string`)
  target[key] = source[key]
}

function readPositiveInt(target, source, key, label) {
  if (source[key] === undefined) return
  if (!isPositiveSafeInt(source[key])) throw new TypeError(`${label} must be a positive safe integer`)
  target[key] = source[key]
}

function readPositiveNumber(target, source, key, label) {
  if (source[key] === undefined) return
  if (!isPositiveFinite(source[key])) throw new TypeError(`${label} must be a positive finite number`)
  target[key] = source[key]
}

export function resolveSettings(config) {
  const source = asObject(config)
  const settings = {
    ...DEFAULT_CONFIG,
    memory: {
      sessionSummary: { ...DEFAULT_CONFIG.memory.sessionSummary },
      recall: { ...DEFAULT_CONFIG.memory.recall },
      rules: { ...DEFAULT_CONFIG.memory.rules },
    },
    reflect: { ...DEFAULT_CONFIG.reflect },
    summary: { ...DEFAULT_CONFIG.summary },
    review: { ...DEFAULT_CONFIG.review },
    curator: { ...DEFAULT_CONFIG.curator },
  }

  for (const key of ['userCharLimit', 'workspaceCharLimit', 'skillBodySoftLimit']) {
    if (source[key] === undefined) continue
    if (!isPositiveSafeInt(source[key])) throw new TypeError(`${key} must be a positive safe integer`)
    settings[key] = source[key]
  }

  const memory = asObject(source.memory)
  for (const channel of ['sessionSummary', 'recall', 'rules']) {
    const input = asObject(memory[channel])
    readBoolean(settings.memory[channel], input, 'enabled', `memory.${channel}.enabled`)
    readPositiveInt(settings.memory[channel], input, 'tokenBudget', `memory.${channel}.tokenBudget`)
    readPrompt(settings.memory[channel], input, 'prompt', `memory.${channel}.prompt`)
  }
  if (memory.recall && memory.recall.topK !== undefined) {
    readPositiveInt(settings.memory.recall, memory.recall, 'topK', 'memory.recall.topK')
  }

  const reflect = asObject(source.reflect)
  readPrompt(settings.reflect, reflect, 'prompt', 'reflect.prompt')

  const summary = asObject(source.summary)
  readBoolean(settings.summary, summary, 'enabled', 'summary.enabled')
  readPositiveInt(settings.summary, summary, 'maxChars', 'summary.maxChars')
  readPositiveInt(settings.summary, summary, 'timeoutMs', 'summary.timeoutMs')
  const summaryProvider = summary.provider === undefined ? '' : String(summary.provider).trim()
  const summaryModel = summary.model === undefined ? '' : String(summary.model).trim()
  if (summaryProvider || summaryModel) {
    if (!summaryProvider || !summaryModel) throw new TypeError('summary.provider and summary.model must be set together, or leave both empty to follow the default model')
    settings.summary.provider = summaryProvider
    settings.summary.model = summaryModel
  }

  const review = asObject(source.review)
  readBoolean(settings.review, review, 'enabled', 'review.enabled')
  readPositiveInt(settings.review, review, 'everyTurns', 'review.everyTurns')
  readBoolean(settings.review, review, 'autoWrite', 'review.autoWrite')
  readBoolean(settings.review, review, 'writeApproval', 'review.writeApproval')
  readPrompt(settings.review, review, 'prompt', 'review.prompt')
  if (review.maxTranscriptChars !== undefined) readPositiveInt(settings.review, review, 'maxTranscriptChars', 'review.maxTranscriptChars')
  if (review.timeoutMs !== undefined) readPositiveInt(settings.review, review, 'timeoutMs', 'review.timeoutMs')
  const provider = review.provider === undefined ? '' : String(review.provider).trim()
  const model = review.model === undefined ? '' : String(review.model).trim()
  if (provider || model) {
    if (!provider || !model) throw new TypeError('review.provider and review.model must be set together, or leave both empty to follow the main model')
    settings.review.provider = provider
    settings.review.model = model
  }

  const curator = asObject(source.curator)
  readBoolean(settings.curator, curator, 'enabled', 'curator.enabled')
  if (curator.intervalHours !== undefined) {
    if (!isNonNegativeFinite(curator.intervalHours)) throw new TypeError('curator.intervalHours must be a non-negative finite number')
    settings.curator.intervalHours = curator.intervalHours
  }
  readPositiveNumber(settings.curator, curator, 'staleAfterDays', 'curator.staleAfterDays')
  readPositiveNumber(settings.curator, curator, 'archiveAfterDays', 'curator.archiveAfterDays')
  if (settings.curator.archiveAfterDays < settings.curator.staleAfterDays) {
    throw new TypeError('curator.archiveAfterDays must be greater than or equal to curator.staleAfterDays')
  }
  readPositiveInt(settings.curator, curator, 'backupKeep', 'curator.backupKeep')
  readBoolean(settings.curator, curator, 'llmConsolidation', 'curator.llmConsolidation')
  readPrompt(settings.curator, curator, 'consolidationPrompt', 'curator.consolidationPrompt')

  return settings
}
