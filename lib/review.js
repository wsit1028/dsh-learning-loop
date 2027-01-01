import {
  resolveCwd,
  contentToText,
  makeUserMessage,
  messageOf,
  truncateText,
  nowIso,
} from './util.js'
import { PLUGIN_SOURCE_KIND } from './inject.js'
import { REFLECT_POLICY, REVIEW_POLICY } from './learning-policy.js'

function settleWithin(promise, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve(false)
    }, timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    Promise.resolve(promise).then(
      () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(true)
      },
      () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve(false)
      },
    )
  })
}

function buildTranscript(session, maxChars) {
  const lines = []
  let events = []
  try {
    if (session && typeof session.snapshotEvents === 'function') events = session.snapshotEvents()
  } catch {}
  if (!events || events.length === 0) {
    try {
      if (session && typeof session.deriveMessages === 'function') {
        for (const message of session.deriveMessages()) {
          if (message && (message.role === 'user' || message.role === 'assistant')) {
            if (message.role === 'user' && message.source && message.source.kind && message.source.kind !== 'user') continue
            const text = contentToText(message.content)
            if (text.trim()) lines.push(`[${message.role}]\n${text.trim()}`)
          }
        }
      }
    } catch {}
  } else {
    for (const event of events) {
      if (!event || typeof event !== 'object') continue
      if (event.type === 'user/message') {
        const source = event.data && event.data.source
        if (source && source.kind && source.kind !== 'user') continue
        const text = contentToText(event.data && event.data.content)
        if (text.trim()) lines.push(`[user]\n${text.trim()}`)
      } else if (event.type === 'assistant/message') {
        const message = event.data && event.data.message
        const text = contentToText(message && message.content)
        if (text.trim()) lines.push(`[assistant]\n${text.trim()}`)
      } else if (event.type === 'tool/call') {
        const data = event.data || {}
        let args = data.arguments
        if (typeof args === 'string' && args.length > 400) args = args.slice(0, 400) + '…'
        lines.push(`[tool call] ${data.name || '?'} ${args || ''}`.trim())
      } else if (event.type === 'tool/result') {
        const text = contentToText(event.data && event.data.message && event.data.message.content)
        if (text.trim()) lines.push(`[tool result]\n${text.trim().slice(0, 500)}`)
      }
    }
  }
  let transcript = lines.join('\n\n')
  if (transcript.length > maxChars) transcript = '[Earlier transcript omitted]\n\n' + transcript.slice(transcript.length - maxChars)
  return transcript || '(No conversation transcript is available.)'
}

function summarizeSession(session, toolNames) {
  const actions = []
  let summary = ''
  try {
    const events = session && typeof session.snapshotEvents === 'function' ? session.snapshotEvents() : []
    for (const event of events) {
      if (!event || typeof event !== 'object') continue
      if (event.type === 'tool/call' && event.data && toolNames.includes(event.data.name)) {
        let parsed = {}
        try { parsed = JSON.parse(event.data.arguments) || {} } catch {}
        const action = { tool: event.data.name }
        if (typeof parsed.action === 'string') action.action = parsed.action
        if (typeof parsed.target === 'string') action.target = parsed.target
        if (typeof parsed.kind === 'string') action.kind = parsed.kind
        if (typeof parsed.name === 'string') action.name = parsed.name
        if (typeof parsed.id === 'string') action.id = parsed.id
        if (typeof parsed.file_path === 'string') action.file_path = parsed.file_path
        if (typeof parsed.query === 'string') action.query = parsed.query
        actions.push(action)
      } else if (event.type === 'assistant/message') {
        const message = event.data && event.data.message
        const text = contentToText(message && message.content)
        if (text.trim()) summary = text.trim().slice(-1500)
      }
    }
  } catch {}
  return { actions, summary }
}

export function createReviewService({ settings, store, runtime, skillService }) {
  const turnWaiters = new Map()
  const turnCounts = new Map()
  const activeReviewParents = new Set()
  let activeReviewCount = 0

  function resolveReviewSelection(parent) {
    if (settings.review.provider && settings.review.model) {
      return { provider: settings.review.provider, model: settings.review.model }
    }
    try {
      const current = parent && parent.model && typeof parent.model.current === 'function' ? parent.model.current() : undefined
      if (current && current.provider && current.model) {
        const selection = { provider: current.provider, model: current.model }
        if (current.reasoningEffort !== undefined) selection.reasoningEffort = current.reasoningEffort
        return selection
      }
    } catch {}
    return undefined
  }

  function waitForTurnEnd(sessionId, timeoutMs) {
    return new Promise((resolve) => {
      let settled = false
      const list = turnWaiters.get(sessionId) || []
      const remove = () => {
        const current = turnWaiters.get(sessionId)
        if (!current) return
        const index = current.indexOf(resolver)
        if (index >= 0) current.splice(index, 1)
        if (current.length === 0) turnWaiters.delete(sessionId)
      }
      const resolver = (reasonKind) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        remove()
        resolve({ timedOut: false, reasonKind: reasonKind || null })
      }
      const timer = setTimeout(() => {
        if (settled) return
        settled = true
        remove()
        resolve({ timedOut: true, reasonKind: null })
      }, timeoutMs)
      if (typeof timer.unref === 'function') timer.unref()
      list.push(resolver)
      turnWaiters.set(sessionId, list)
    })
  }

  function resolveTurnWaiters(sessionId, reasonKind) {
    const list = turnWaiters.get(sessionId)
    if (!list || list.length === 0) return
    for (const resolver of [...list]) resolver(reasonKind)
  }

  async function runSideAgent(parent, prompt, allowedTools, timeoutMs, options = {}) {
    const agents = runtime.agentsService || (runtime.ctx && typeof runtime.ctx.get === 'function' ? runtime.ctx.get('agents') : undefined)
    if (!agents || typeof agents.create !== 'function') throw new Error('the agents service is unavailable')
    const selection = resolveReviewSelection(parent)
    const handle = await agents.create({
      meta: { cwd: resolveCwd(runtime.ctx, parent), origin: 'side', parentSession: parent.id },
      ...(selection ? { agentOptions: selection } : {}),
      setup: (agentCtx) => {
        agentCtx.tools.restrict({ allow: allowedTools })
      },
    })
    const child = handle.agent
    runtime.backgroundSessionIds.add(child.id)
    if (options.consolidation) runtime.consolidationSessions.add(child.id)
    let timedOut = false
    let turnEndReason = null
    try {
      const wait = waitForTurnEnd(child.id, timeoutMs)
      try {
        child.followup(makeUserMessage(prompt, { kind: PLUGIN_SOURCE_KIND, form: 'instructions' }))
      } catch (error) {
        try { child.cancel({ kind: 'parent' }) } catch {}
        throw error
      }
      const outcome = await wait
      timedOut = outcome.timedOut
      turnEndReason = outcome.reasonKind || null
      if (timedOut) {
        try { child.cancel({ kind: 'parent' }) } catch {}
      }
      await settleWithin(child.whenIdle(), 10000)
      const summary = summarizeSession(child.session, allowedTools)
      return { childSessionId: child.id, timedOut, turnEndReason, ...summary }
    } finally {
      runtime.backgroundSessionIds.delete(child.id)
      runtime.consolidationSessions.delete(child.id)
      await settleWithin(handle.dispose(), 10000)
    }
  }

  function buildReviewPrompt(transcript) {
    const base = [
      'Automated background review after a completed turn.',
      REVIEW_POLICY,
    ].join('\n\n')
    const custom = String(settings.review.prompt || '').trim()
    const header = custom ? (custom.includes('{{transcript}}') ? custom.replaceAll('{{transcript}}', transcript) : `${custom}\n\n--- Conversation transcript ---\n${transcript}`) : `${base}\n\n--- Conversation transcript ---\n${transcript}`
    return header
  }

  function buildReflectPrompt(focus) {
    const custom = String(settings.reflect.prompt || '').trim()
    const base = custom || REFLECT_POLICY
    return focus ? `${base}\n\nFocus: ${focus}` : base
  }

  async function runAutoReview(parent) {
    if (!parent || !parent.id) return
    if (activeReviewParents.has(parent.id) || activeReviewCount >= 1) return
    activeReviewParents.add(parent.id)
    activeReviewCount += 1
    const startedAt = nowIso()
    const started = Date.now()
    let record = { kind: 'review', trigger: 'auto', parentSessionId: parent.id, startedAt }
    try {
      const transcript = buildTranscript(parent.session, settings.review.maxTranscriptChars)
      const prompt = buildReviewPrompt(transcript)
      const result = await runSideAgent(parent, prompt, ['memory', 'skill_manage'], settings.review.timeoutMs)
      record = {
        ...record,
        reviewSessionId: result.childSessionId,
        outcome: result.timedOut ? 'timeout' : (result.turnEndReason === 'completed' ? 'completed' : `turn-${result.turnEndReason || 'unknown'}`),
        durationMs: Date.now() - started,
        actions: result.actions,
        summary: result.summary,
      }
    } catch (error) {
      record = { ...record, outcome: 'error', durationMs: Date.now() - started, error: messageOf(error) }
    } finally {
      store.writeReviewRecord(record)
      store.appendAudit({ kind: 'review', action: 'auto-review', parentSessionId: parent.id, outcome: record.outcome, actions: Array.isArray(record.actions) ? record.actions.length : 0 })
      activeReviewParents.delete(parent.id)
      activeReviewCount -= 1
    }
  }

  function handleSessionEvent(session, event) {
    try {
      if (!session || !event || typeof event !== 'object') return
      if (event.type === 'tool/call') {
        skillService.recordToolCall(session, event)
        return
      }
      if (event.type !== 'turn/end') return
      const reason = event.data && event.data.reason && event.data.reason.kind
      resolveTurnWaiters(session.id, reason)
      if (reason !== 'completed') return
      if (runtime.backgroundSessionIds.has(session.id)) return
      const header = session.header || {}
      if (header.origin === 'subagent' || header.origin === 'side' || header.parentSession) return
      const agents = runtime.agentsService || (runtime.ctx && typeof runtime.ctx.get === 'function' ? runtime.ctx.get('agents') : undefined)
      const agent = agents && typeof agents.get === 'function' ? agents.get(session.id) : undefined
      if (!agent) return
      const count = (turnCounts.get(session.id) || 0) + 1
      turnCounts.set(session.id, count)
      try { if (runtime.curator) runtime.curator.maybeAutoCurator(agent) } catch (error) { console.warn(`[learning-loop] auto curator scheduling failed: ${messageOf(error)}`) }
      if (settings.review.enabled && count % settings.review.everyTurns === 0) {
        void runAutoReview(agent)
      }
    } catch (error) {
      console.warn(`[learning-loop] session event handling failed: ${messageOf(error)}`)
    }
  }

  function handleAgentDisposed(payload) {
    const id = payload && payload.agent && payload.agent.id
    if (id) turnCounts.delete(id)
    if (runtime.inject && typeof runtime.inject.forgetSession === 'function' && id) runtime.inject.forgetSession(id)
  }

  return {
    runAutoReview,
    runSideAgent,
    buildReviewPrompt,
    buildReflectPrompt,
    resolveReviewSelection,
    handleSessionEvent,
    handleAgentDisposed,
    buildTranscript,
  }
}
