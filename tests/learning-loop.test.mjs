import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'learning-loop-test-'))
const profile = path.join(root, 'profile')
const home = path.join(root, 'home')
const project = path.join(root, 'project')
fs.mkdirSync(path.join(project, '.git'), { recursive: true })
process.env.DSH_PROFILE_DIR = profile
process.env.DSH_HOME = home

const plugin = await import(pathToFileURL(path.resolve(here, '..', 'index.js')).href)
const { createPhase4Api } = await import(pathToFileURL(path.resolve(here, '..', 'lib', 'phase4-api.js')).href)
const { registerRoutes } = await import(pathToFileURL(path.resolve(here, '..', 'lib', 'routes.js')).href)
const { LEARNING_GUIDANCE, REFLECT_POLICY, CONSOLIDATION_POLICY, SKILL_EVIDENCE_POLICY } = await import(pathToFileURL(path.resolve(here, '..', 'lib', 'learning-policy.js')).href)

const defaultDataDir = path.join(profile, 'learning-loop')
const defaultStateFile = path.join(defaultDataDir, 'state.json')
const defaultPendingFile = path.join(defaultDataDir, 'pending.json')
const defaultAuditFile = path.join(defaultDataDir, 'audit.jsonl')
const defaultReviewsDir = path.join(defaultDataDir, 'reviews')
const defaultBackupsDir = path.join(defaultDataDir, 'curator-backups')
const defaultUserMemory = path.join(defaultDataDir, 'memory.jsonl')
const defaultWorkspaceMemory = path.join(project, '.dsh', 'learning', 'memory.jsonl')

function waitFor(predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const started = Date.now()
    const tick = () => {
      let ok = false
      try { ok = predicate() } catch {}
      if (ok) return resolve()
      if (Date.now() - started > timeoutMs) return reject(new Error('timed out waiting for condition'))
      setTimeout(tick, 10)
    }
    tick()
  })
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function readJsonl(file) {
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
}

function readJson(file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}

function readAudit(file = defaultAuditFile) {
  return readJsonl(file)
}

function makeMessage(text, sourceKind = 'user') {
  return { id: randomUUID(), role: 'user', content: [{ type: 'text', text }], source: sourceKind ? { kind: sourceKind } : {} }
}

function makeHarness(config = {}, options = {}) {
  const projectRoot = options.projectRoot || project
  const missing = new Set(options.missing || [])
  const state = {
    tools: new Map(),
    sections: [],
    commands: [],
    followups: [],
    listeners: new Map(),
    createdAgents: [],
    childMessages: [],
    sideErrors: [],
    cancelled: [],
    listenerErrors: [],
    transcript: { events: options.events || [] },
    agentMap: new Map(),
    onChildTurn: null,
    missing,
  }

  const emit = (eventName, ...args) => {
    for (const entry of [...(state.listeners.get(eventName) || [])]) {
      try {
        const result = (entry.listener || entry)(...args)
        if (result && typeof result.then === 'function') result.catch(error => state.listenerErrors.push(error))
      } catch (error) {
        state.listenerErrors.push(error)
      }
    }
  }
  state.emit = emit

  const agent = {
    id: 'session-1',
    model: { current: () => ({ provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'medium' }) },
    session: {
      id: 'session-1',
      header: { cwd: projectRoot },
      snapshotEvents: () => state.transcript.events,
    },
    followup(message) { state.followups.push(message) },
  }
  state.agent = agent
  state.agentMap.set(agent.id, agent)

  const toolsService = {
    register(definition) {
      assert.ok(!state.tools.has(definition.name), `duplicate tool ${definition.name}`)
      state.tools.set(definition.name, definition)
      return () => state.tools.delete(definition.name)
    },
  }
  const systemPromptService = {
    section(section) { state.sections.push(section); return () => {} },
  }
  const commandsService = {
    register(definition) { state.commands.push(definition); return () => {} },
  }
  const workingDirectoryService = {
    defaultDirectory: projectRoot,
    get(session) { return session.header.cwd },
  }
  const agentsService = {
    get(id) { return state.agentMap.get(id) },
    async create(opts) {
      const id = `bg-session-${state.createdAgents.length + 1}`
      const child = {
        id,
        messages: [],
        session: {
          id,
          header: { cwd: opts.meta && opts.meta.cwd, origin: opts.meta && opts.meta.origin, parentSession: opts.meta && opts.meta.parentSession },
          snapshotEvents: () => [],
        },
        followup(message) {
          this.messages.push(message)
          state.childMessages.push({ childId: id, message })
          queueMicrotask(async () => {
            try {
              if (state.onChildTurn) await state.onChildTurn(child, opts)
            } catch (error) {
              state.sideErrors.push(error)
            }
            emit('session/event', child.session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
          })
        },
        cancel() { state.cancelled.push(id) },
        async whenIdle() {},
      }
      const handle = { agent: child, dispose: async () => {}, options: opts }
      state.createdAgents.push({ handle, child, opts })
      state.agentMap.set(id, child)
      return handle
    },
  }
  const skillsService = undefined
  const llmService = {
    calls: [],
    listProviders() {
      return [{ id: 'deepseek', name: 'DeepSeek' }, { id: 'openai', name: 'OpenAI' }]
    },
    async listModels(provider) {
      if (provider === 'deepseek') return [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }, { id: 'deepseek-reasoner', name: 'DeepSeek Reasoner' }]
      if (provider === 'openai') return [{ id: 'gpt-4o', name: 'GPT-4o' }]
      return []
    },
  }
  const hostSettingsService = {
    rows: [],
    describe() { return this.rows },
  }
  const agentDefaultModelService = {
    selection: { provider: 'deepseek', model: 'deepseek-chat' },
    currentSelection() { return this.selection },
  }
  const webServer = {
    routes: new Map(),
    register(route) {
      if (this.routes.has(route.path)) throw new Error(`duplicate route ${route.path}`)
      this.routes.set(route.path, route)
      return () => { this.routes.delete(route.path) }
    },
  }
  const byKey = {
    tools: toolsService,
    systemPrompt: systemPromptService,
    commands: commandsService,
    agents: agentsService,
    workingDirectory: workingDirectoryService,
    skills: skillsService,
    webServer,
    llm: llmService,
    settings: hostSettingsService,
    agentDefaultModel: agentDefaultModelService,
  }
  const ctx = {
    tools: toolsService,
    systemPrompt: systemPromptService,
    commands: commandsService,
    agents: agentsService,
    skills: skillsService,
    webServer,
    llm: llmService,
    settings: hostSettingsService,
    agentDefaultModel: agentDefaultModelService,
    get(key) {
      if (missing.has(key)) return undefined
      return byKey[key]
    },
    inject(deps, callback) {
      if (deps.every(dep => !missing.has(dep) && byKey[dep])) callback(ctx)
    },
    on(event, listener, options) {
      const list = state.listeners.get(event) || []
      list.push({ listener, options })
      state.listeners.set(event, list)
      return () => {}
    },
  }
  state.ctx = ctx
  state.webServer = webServer
  state.llm = llmService
  state.hostSettings = hostSettingsService
  state.agentDefaultModel = agentDefaultModelService
  plugin.apply(ctx, config)
  return state
}

function runAs(harness, agent, toolName, args) {
  const tool = harness.tools.get(toolName)
  assert.ok(tool, `missing tool ${toolName}`)
  return tool.execute(args, { agent, signal: new AbortController().signal })
}

function run(harness, toolName, args) {
  return runAs(harness, harness.agent, toolName, args)
}

function invoke(harness, name, rawInput = '', agent = harness.agent) {
  const found = harness.commands.find(item => item.name === name)
  assert.ok(found, `missing command ${name}`)
  return found.handler({ agent, rawInput, attachments: [], signal: new AbortController().signal })
}

function turnEnd(harness, session = harness.agent.session, reason = 'completed') {
  harness.emit('session/event', session, { type: 'turn/end', data: { turn: 1, reason: { kind: reason } } })
}

function pluginMessages(decision) {
  return decision.messages.filter(message => message && message.source && message.source.kind === 'plugin:learning-loop')
}

async function runPreStep(harness, userMessages, agent = harness.agent) {
  const listeners = (harness.listeners.get('agent/pre-step') || []).map(entry => entry.listener || entry)
  assert.equal(listeners.length, 1)
  const payload = {
    agent,
    messages: userMessages,
    turn: 1,
    step: 1,
    signal: new AbortController().signal,
    modelSelection: { provider: 'deepseek', model: 'deepseek-chat' },
  }
  const base = { kind: 'enter', messages: userMessages }
  return listeners[0](payload, async () => base)
}

function entriesText(decision) {
  return pluginMessages(decision).map(message => message.content.map(block => block.text || '').join('\n')).join('\n')
}

function ageUserSkill(name, days, stateFile = defaultStateFile) {
  const state = readJson(stateFile)
  assert.ok(state, 'state.json missing')
  const entry = state.skills.find(item => item.name === name && item.scope === 'user')
  assert.ok(entry, `missing state entry ${name}`)
  const old = new Date(Date.now() - days * 86400000).toISOString()
  entry.lastUsedAt = old
  entry.updatedAt = old
  entry.createdAt = old
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n')
}

async function withFreshEnv(label, fn) {
  const previous = { profile: process.env.DSH_PROFILE_DIR, home: process.env.DSH_HOME }
  const base = path.join(root, label)
  const freshProfile = path.join(base, 'profile')
  const freshHome = path.join(base, 'home')
  const freshProject = path.join(base, 'project')
  fs.mkdirSync(path.join(freshProject, '.git'), { recursive: true })
  process.env.DSH_PROFILE_DIR = freshProfile
  process.env.DSH_HOME = freshHome
  try {
    return await fn({ profile: freshProfile, home: freshHome, project: freshProject, dataDir: path.join(freshProfile, 'learning-loop') })
  } finally {
    if (previous.profile === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previous.profile
    if (previous.home === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previous.home
  }
}

function makeRouteRequest(method, url, options = {}) {
  const chunks = []
  if (options.body !== undefined) chunks.push(Buffer.from(options.body))
  const request = Readable.from(chunks)
  request.method = method
  request.url = url
  request.headers = { ...(options.headers || {}) }
  return request
}

function makeRouteResponse() {
  let finish
  const done = new Promise(resolve => { finish = resolve })
  return {
    statusCode: null,
    headers: {},
    chunks: [],
    writableEnded: false,
    done,
    writeHead(status, headers) {
      this.statusCode = status
      this.headers = headers || {}
    },
    end(data) {
      if (data !== undefined) this.chunks.push(Buffer.isBuffer(data) ? data : Buffer.from(String(data)))
      this.writableEnded = true
      finish()
    },
  }
}

async function callRoute(webServer, method, pathname, options = {}) {
  const route = webServer.routes.get(pathname)
  assert.ok(route, `missing route ${pathname}`)
  const request = makeRouteRequest(method, pathname + (options.query || ''), options)
  const response = makeRouteResponse()
  await route.handler(request, response)
  await response.done
  const text = Buffer.concat(response.chunks).toString('utf8')
  return {
    status: response.statusCode,
    headers: response.headers,
    text,
    json: text ? JSON.parse(text) : null,
    route,
  }
}

try {
  // ------------------------------------------------------------ registration
  const h = makeHarness()
  assert.deepEqual([...h.tools.keys()].sort(), ['memory', 'skill_manage'])
  assert.deepEqual(h.commands.map(item => item.name).sort(), ['curator', 'reflect'])
  assert.deepEqual(h.sections.map(item => item.name).sort(), ['learning-loop:guidance', 'learning-loop:rules'])
  assert.ok(!h.sections.some(item => item.name === 'learning-loop:memory'), 'full memory content section must be gone')

  const degraded = makeHarness({}, { missing: ['commands', 'systemPrompt', 'skills', 'webServer'] })
  assert.deepEqual([...degraded.tools.keys()].sort(), ['memory', 'skill_manage'])
  assert.equal(degraded.commands.length, 0)
  assert.equal(degraded.sections.length, 0)

  // ------------------------------------------------------------ structured memory
  let result = await run(h, 'memory', { action: 'add', target: 'user', content: 'Prefers concise answers.', kind: 'preference', tags: ['style'], importance: 0.8 })
  const prefId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
  assert.ok(prefId)
  let userRecords = readJsonl(defaultUserMemory)
  assert.equal(userRecords.length, 1)
  assert.equal(userRecords[0].id, prefId)
  assert.equal(userRecords[0].scope, 'user')
  assert.equal(userRecords[0].kind, 'preference')
  assert.deepEqual(userRecords[0].tags, ['style'])
  assert.ok(userRecords[0].createdAt)
  assert.ok(Object.prototype.hasOwnProperty.call(userRecords[0], 'lastUsedAt'))
  assert.ok(Array.isArray(userRecords[0].supersedes))
  await assert.rejects(run(h, 'memory', { action: 'add', target: 'user', content: 'Prefers concise answers.' }), /already exists/)

  result = await run(h, 'memory', { action: 'add', target: 'workspace', content: 'Use pnpm for deployment.', tags: ['deployment'] })
  const pnpmId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
  assert.ok(pnpmId)
  assert.equal(readJsonl(defaultWorkspaceMemory).length, 1)

  const longText = 'Deployment runbook: ' + 'step '.repeat(80) + 'END'
  result = await run(h, 'memory', { action: 'add', target: 'workspace', content: longText, kind: 'procedure', tags: ['runbook'] })
  const longId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
  assert.ok(longId)
  result = await run(h, 'memory', { action: 'search', query: 'runbook', topK: 3 })
  assert.match(result.message, new RegExp(`\\[${longId}\\]`))
  assert.ok(!result.message.includes('END'), 'search results must be truncated summaries, not full text')
  result = await run(h, 'memory', { action: 'get', id: longId })
  assert.ok(result.message.includes('END'))
  assert.match(result.message, /kind=procedure/)
  assert.equal(readJsonl(defaultWorkspaceMemory).find(item => item.id === longId).useCount, 1)

  result = await run(h, 'memory', { action: 'update', id: longId, content: 'Deployment runbook v2: concise.' })
  const longV2 = /mem_[a-z0-9]+/.exec(result.message)?.[0]
  assert.ok(longV2 && longV2 !== longId)
  assert.match(result.message, /superseding/)
  const workspaceRecords = readJsonl(defaultWorkspaceMemory)
  assert.equal(workspaceRecords.find(item => item.id === longId).supersededBy, longV2)
  assert.deepEqual(workspaceRecords.find(item => item.id === longV2).supersedes, [longId])
  result = await run(h, 'memory', { action: 'search', query: 'runbook', topK: 5 })
  assert.match(result.message, new RegExp(`\\[${longV2}\\]`))
  assert.ok(!result.message.includes(`[${longId}]`))
  result = await run(h, 'memory', { action: 'get', id: longId })
  assert.match(result.message, new RegExp(`supersededBy=${longV2}`))
  assert.ok(result.message.includes('Deployment runbook:'))

  result = await run(h, 'memory', { action: 'replace', target: 'workspace', old_text: 'pnpm', content: 'Use npm for deployment.' })
  const npmId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
  assert.ok(npmId && npmId !== pnpmId)
  assert.match(result.message, new RegExp(`superseding ${pnpmId}`))
  await assert.rejects(run(h, 'memory', { action: 'replace', target: 'workspace', old_text: 'not-found', content: 'x' }), /No active memory entry contains old_text/)

  result = await run(h, 'memory', { action: 'remove', id: prefId })
  assert.match(result.message, /soft-deleted/)
  userRecords = readJsonl(defaultUserMemory)
  assert.ok(userRecords.find(item => item.id === prefId).deletedAt)
  result = await run(h, 'memory', { action: 'read', target: 'user' })
  assert.ok(!result.message.includes(`[${prefId}]`))
  result = await run(h, 'memory', { action: 'get', id: prefId })
  assert.match(result.message, /deletedAt=/)

  const secret = 'api_key=sk-' + 'A'.repeat(24)
  await assert.rejects(run(h, 'memory', { action: 'add', target: 'user', content: secret }), /credential-like content/)
  assert.equal(readJsonl(defaultUserMemory).some(item => item.content.includes(secret)), false)

  result = await run(h, 'memory', { action: 'add', target: 'user', content: 'Always answer in Chinese.', kind: 'rule', tags: ['language'] })
  const ruleId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
  const rulesSection = h.sections.find(item => item.name === 'learning-loop:rules')
  const rulesText = rulesSection.text({ session: h.agent.session, agent: h.agent })
  assert.match(rulesText, /learning-loop auto-injected context/)
  assert.match(rulesText, new RegExp(ruleId))
  assert.match(rulesText, /Always answer in Chinese\./)

  // fresh-profile capacity and legacy migration
  await withFreshEnv('fresh-memory', async ({ profile: fp, project: fpProject, dataDir }) => {
    fs.mkdirSync(dataDir, { recursive: true })
    fs.writeFileSync(path.join(dataDir, 'USER.md'), 'Legacy first entry.\n\nLegacy second entry.\n')
    const fresh = makeHarness({ userCharLimit: 40 }, { projectRoot: fpProject })
    const listed = await run(fresh, 'memory', { action: 'read', target: 'user' })
    assert.match(listed.message, /Legacy first entry\./)
    const migrated = readJsonl(path.join(dataDir, 'memory.jsonl'))
    assert.equal(migrated.length, 2)
    assert.ok(migrated.every(item => item.origin === 'migration' && item.kind === 'fact'))
    await assert.rejects(run(fresh, 'memory', { action: 'add', target: 'user', content: 'x'.repeat(100) }), /over the 40-character limit/)
  })

  // ------------------------------------------------------------ pre-step injection
  await run(h, 'memory', { action: 'add', target: 'user', content: 'Prefers short answers about alpha deployments.', kind: 'preference', tags: ['alpha'] })
  await run(h, 'memory', { action: 'add', target: 'workspace', content: 'Alpha deployment uses blue-green rollout.', kind: 'fact', tags: ['alpha', 'deployment'] })
  await run(h, 'memory', { action: 'add', target: 'workspace', content: 'Beta analytics uses duckdb.', kind: 'fact', tags: ['beta'] })

  const decision1 = await runPreStep(h, [makeMessage('How should I deploy alpha?')])
  const injected1 = pluginMessages(decision1)
  assert.ok(injected1.length >= 1)
  const text1 = entriesText(decision1)
  assert.match(text1, /learning-loop auto-injected context/)
  assert.ok(injected1.every(message => message.role === 'user' && message.source.kind === 'plugin:learning-loop' && message.source.form === 'recall' && message.id))
  assert.match(text1, /Memory summary/)
  assert.match(text1, /\[mem_[a-z0-9]+\]/)
  assert.ok(text1.length < 4000, 'injection must stay bounded')
  assert.ok([...readJsonl(defaultWorkspaceMemory), ...readJsonl(defaultUserMemory)].some(item => (item.useCount || 0) > 0), 'injected entries must record access counts')

  const decision2 = await runPreStep(h, [makeMessage('How should I deploy alpha?')])
  assert.equal(pluginMessages(decision2).length, 0, 'summary and recall must not repeat already injected entries')

  const newEntry = await run(h, 'memory', { action: 'add', target: 'workspace', content: 'Alpha deployment rollback uses snapshots.', tags: ['alpha'] })
  const newId = /mem_[a-z0-9]+/.exec(newEntry.message)?.[0]
  const decision3 = await runPreStep(h, [makeMessage('How should I deploy alpha?')])
  const text3 = entriesText(decision3)
  assert.match(text3, new RegExp(`\\[${newId}\\]`))
  assert.match(text3, /score=/)
  assert.equal(pluginMessages(decision3).length, 1)

  const custom = makeHarness({
    memory: {
      sessionSummary: { enabled: false },
      recall: { enabled: true, prompt: 'CUSTOM RECALL {{entries}}' },
      rules: { prompt: 'CUSTOM RULES {{entries}}' },
    },
  })
  const customDecision = await runPreStep(custom, [makeMessage('alpha deployment')])
  const customText = entriesText(customDecision)
  assert.match(customText, /CUSTOM RECALL/)
  assert.match(customText, /\[mem_[a-z0-9]+\]/)
  assert.ok(!customText.includes('Memory summary'))
  const customRules = custom.sections.find(item => item.name === 'learning-loop:rules').text({ session: custom.agent.session, agent: custom.agent })
  assert.match(customRules, /CUSTOM RULES/)
  assert.match(customRules, /Always answer in Chinese\./)

  const summaryOnly = makeHarness({
    memory: {
      sessionSummary: { enabled: true, prompt: 'CUSTOM SUMMARY {{entries}}' },
      recall: { enabled: false },
      rules: { enabled: false },
    },
  })
  const summaryDecision = await runPreStep(summaryOnly, [makeMessage('alpha deployment')])
  assert.match(entriesText(summaryDecision), /CUSTOM SUMMARY/)
  assert.equal(summaryOnly.sections.find(item => item.name === 'learning-loop:rules').text({ session: summaryOnly.agent.session, agent: summaryOnly.agent }), '')

  const tinyBudget = makeHarness({ memory: { sessionSummary: { enabled: false }, recall: { tokenBudget: 25 } } })
  const tinyDecision = await runPreStep(tinyBudget, [makeMessage('alpha deployment')])
  assert.ok(pluginMessages(tinyDecision).length <= 1)
  assert.ok(entriesText(tinyDecision).length <= 500)

  const reflectMessage = await invoke(h, 'reflect', 'focus on memory quality')
  assert.equal(reflectMessage.kind, 'success')
  assert.equal(h.followups.length, 1)
  assert.equal(typeof h.followups[0].id, 'string')
  assert.equal(h.followups[0].role, 'user')
  assert.equal(h.followups[0].source.kind, 'user')
  assert.match(h.followups[0].content[0].text, /Focus: focus on memory quality/)

  // ------------------------------------------------------------ skills & curator
  const c = makeHarness({ review: { enabled: false }, curator: { intervalHours: 0, staleAfterDays: 1, archiveAfterDays: 2, backupKeep: 5, llmConsolidation: false } })
  result = await run(c, 'skill_manage', { action: 'create', name: 'demo-skill', description: 'Demo reusable workflow', content: '# Steps\n1. Do it.' })
  assert.match(result.message, /Created project skill "demo-skill"/)
  const skillFile = path.join(project, '.dsh', 'skills', 'demo-skill', 'SKILL.md')
  assert.match(fs.readFileSync(skillFile, 'utf8'), /^---\nname: demo-skill\ndescription: "Demo reusable workflow"\n---\n/)
  assert.match((await run(c, 'skill_manage', { action: 'list' })).message, /demo-skill: Demo reusable workflow/)
  assert.match((await run(c, 'skill_manage', { action: 'read', name: 'demo-skill' })).message, /1\. Do it\./)
  await run(c, 'skill_manage', { action: 'patch', name: 'demo-skill', old_string: 'Do it.', new_string: 'Do it twice.' })
  await run(c, 'skill_manage', { action: 'write_file', name: 'demo-skill', file_path: 'references/notes.md', content: 'note text' })
  assert.equal(fs.existsSync(path.join(project, '.dsh', 'skills', 'demo-skill', 'references', 'notes.md')), true)
  await assert.rejects(run(c, 'skill_manage', { action: 'write_file', name: 'demo-skill', file_path: 'references/../../escape.md', content: 'x' }), /plain relative path/)
  await run(c, 'skill_manage', { action: 'remove_file', name: 'demo-skill', file_path: 'references/notes.md' })
  await assert.rejects(run(c, 'skill_manage', { action: 'create', name: 'Bad_Name', description: 'x', content: 'y' }), /kebab-case/)
  await run(c, 'skill_manage', { action: 'delete', name: 'demo-skill' })
  assert.equal(fs.existsSync(skillFile), false)

  await run(c, 'skill_manage', { action: 'create', name: 'cur-demo', description: 'Curator lifecycle demo', content: 'Body.', scope: 'user' })
  const curDir = path.join(home, 'skills', 'cur-demo')
  assert.equal(fs.existsSync(path.join(curDir, 'SKILL.md')), true)
  c.emit('session/event', c.agent.session, { type: 'tool/call', data: { name: 'skill', arguments: JSON.stringify({ name: 'cur-demo' }) } })
  assert.equal(readJson(defaultStateFile).skills.find(item => item.name === 'cur-demo').useCount, 1)
  await run(c, 'skill_manage', { action: 'read', name: 'cur-demo' })
  assert.equal(readJson(defaultStateFile).skills.find(item => item.name === 'cur-demo').viewCount, 1)

  assert.match((await invoke(c, 'curator', 'status')).text, /Learning loop curator/)
  assert.match((await invoke(c, 'curator', 'list')).text, /cur-demo \[user\]/)
  ageUserSkill('cur-demo', 3)
  const dry = await invoke(c, 'curator', 'run --dry-run')
  assert.match(dry.text, /Dry run: 1 change/)
  assert.match(dry.text, /cur-demo: active → archived/)
  assert.equal(fs.existsSync(path.join(curDir, 'SKILL.md')), true)
  assert.equal(readJson(defaultStateFile).skills.find(item => item.name === 'cur-demo').state, 'active')
  const archived = await invoke(c, 'curator', 'run')
  assert.match(archived.text, /cur-demo: active → archived/)
  assert.equal(fs.existsSync(curDir), false)
  assert.equal(fs.existsSync(path.join(home, 'skills', '.archive', 'cur-demo', 'SKILL.md')), true)
  assert.equal(readJson(defaultStateFile).skills.find(item => item.name === 'cur-demo').state, 'archived')
  assert.ok((await invoke(c, 'curator', 'restore cur-demo')).text.includes('Restored skill "cur-demo"'))
  assert.equal(fs.existsSync(path.join(curDir, 'SKILL.md')), true)

  await run(c, 'skill_manage', { action: 'create', name: 'pin-demo', description: 'Pinned demo', content: 'Body.', scope: 'user' })
  ageUserSkill('pin-demo', 3)
  assert.match((await invoke(c, 'curator', 'pin pin-demo')).text, /pinned=true/)
  assert.equal((await invoke(c, 'curator', 'run')).kind, 'success')
  assert.equal(fs.existsSync(path.join(home, 'skills', 'pin-demo')), true)
  await assert.rejects(run(c, 'skill_manage', { action: 'delete', name: 'pin-demo' }), /pinned/)
  await invoke(c, 'curator', 'unpin pin-demo')
  await run(c, 'skill_manage', { action: 'delete', name: 'pin-demo', scope: 'user' })

  await run(c, 'skill_manage', { action: 'create', name: 'lock-demo', description: 'Locked demo', content: 'Original body.', scope: 'user' })
  assert.match((await invoke(c, 'curator', 'lock lock-demo')).text, /locked=true/)
  await assert.rejects(run(c, 'skill_manage', { action: 'patch', name: 'lock-demo', old_string: 'Original', new_string: 'Changed' }), /locked/)
  await assert.rejects(run(c, 'skill_manage', { action: 'delete', name: 'lock-demo' }), /locked/)
  await invoke(c, 'curator', 'unlock lock-demo')
  await run(c, 'skill_manage', { action: 'patch', name: 'lock-demo', old_string: 'Original', new_string: 'Changed' })
  assert.match(fs.readFileSync(path.join(home, 'skills', 'lock-demo', 'SKILL.md'), 'utf8'), /Changed body\./)
  await run(c, 'skill_manage', { action: 'delete', name: 'lock-demo' })

  await run(c, 'skill_manage', { action: 'create', name: 'vanish-demo', description: 'Vanished demo', content: 'Body.', scope: 'user' })
  fs.rmSync(path.join(home, 'skills', 'vanish-demo'), { recursive: true, force: true })
  await run(c, 'skill_manage', { action: 'create', name: 'vanish-demo', description: 'Recreated demo', content: 'New body.', scope: 'user' })
  await run(c, 'skill_manage', { action: 'delete', name: 'vanish-demo' })

  await run(c, 'skill_manage', { action: 'create', name: 'forget-demo', description: 'Forget demo', content: 'Body.', scope: 'user' })
  ageUserSkill('forget-demo', 3)
  await invoke(c, 'curator', 'run')
  assert.match((await invoke(c, 'curator', 'forget forget-demo')).text, /Stopped tracking "forget-demo"/)
  assert.equal(readJson(defaultStateFile).skills.some(item => item.name === 'forget-demo'), false)
  assert.equal(fs.existsSync(path.join(home, 'skills', '.archive', 'forget-demo')), true)

  await run(c, 'skill_manage', { action: 'create', name: 'rb-demo', description: 'Rollback demo', content: 'Body.', scope: 'user' })
  const backupResult = await invoke(c, 'curator', 'backup')
  const backupId = /Backup (\S+) created/.exec(backupResult.text)?.[1]
  assert.ok(backupId)
  ageUserSkill('rb-demo', 3)
  await invoke(c, 'curator', 'run')
  assert.equal(fs.existsSync(path.join(home, 'skills', 'rb-demo')), false)
  const rollbackResult = await invoke(c, 'curator', 'rollback ' + backupId)
  assert.match(rollbackResult.text, /Rolled back to backup/)
  assert.equal(fs.existsSync(path.join(home, 'skills', 'rb-demo', 'SKILL.md')), true)
  assert.equal(readJson(defaultStateFile).skills.find(item => item.name === 'rb-demo').state, 'active')

  assert.match((await invoke(c, 'curator', 'memory')).text, /Memory status/)
  assert.match((await invoke(c, 'curator', 'audit 5')).text, /curator|memory|skill|review/)
  assert.match((await invoke(c, 'curator', 'reviews')).text, /Pending writes|No background review records yet/)
  assert.equal((await invoke(c, 'curator', 'nonsense')).kind, 'error')

  // ------------------------------------------------------------ review, staging, audit
  const transcript = [
    { type: 'user/message', data: { content: [{ type: 'text', text: 'Please remember: my validation drink is lapsang.' }], source: { kind: 'user' } } },
    { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'Noted.' }] } } },
  ]
  const r = makeHarness({ review: { everyTurns: 2, enabled: true, timeoutMs: 2000 } }, { events: transcript })
  r.onChildTurn = async (child) => {
    const memoryResult = await runAs(r, child, 'memory', { action: 'add', target: 'user', content: 'Review-staged preference: prefers tabs.', kind: 'preference', tags: ['review'] })
    const skillResult = await runAs(r, child, 'skill_manage', { action: 'create', name: 'review-staged-skill', description: 'Staged by review', content: 'Body.', scope: 'user' })
    r.sideResults = [memoryResult, skillResult]
  }
  turnEnd(r)
  await delay(30)
  assert.equal(r.createdAgents.length, 0)
  turnEnd(r)
  await waitFor(() => r.createdAgents.length === 1 && readJson(defaultPendingFile) && readJson(defaultPendingFile).items.length >= 2)
  const reviewCall = r.createdAgents[0]
  assert.equal(reviewCall.opts.meta.origin, 'side')
  assert.equal(reviewCall.opts.meta.parentSession, 'session-1')
  assert.equal(reviewCall.opts.meta.cwd, project)
  assert.deepEqual(reviewCall.opts.agentOptions, { provider: 'deepseek', model: 'deepseek-chat', reasoningEffort: 'medium' })
  let restrictions = []
  reviewCall.opts.setup({ tools: { restrict(filter) { restrictions.push(filter) } } }, reviewCall.child)
  assert.deepEqual(restrictions, [{ allow: ['memory', 'skill_manage'] }])
  const reviewPromptText = reviewCall.child.messages[0].content[0].text
  assert.match(reviewPromptText, /Automated background review/)
  assert.match(reviewPromptText, /lapsang/)
  assert.match(reviewPromptText, /A skill change needs evidence from THIS conversation/)
  assert.match(reviewPromptText, /kind "lesson"/)
  assert.match(reviewPromptText, /Read the skill that governs the task first/)
  assert.match(reviewPromptText, /Nothing to save\./)
  assert.equal(typeof reviewCall.child.messages[0].id, 'string')
  assert.equal(reviewCall.child.messages[0].role, 'user')
  assert.equal(reviewCall.child.messages[0].source.kind, 'plugin:learning-loop')
  assert.ok(r.sideResults.every(item => /Staged for user approval/.test(item.message)))
  assert.equal(readJsonl(defaultUserMemory).some(item => item.content.includes('Review-staged preference')), false)
  assert.equal(fs.existsSync(path.join(home, 'skills', 'review-staged-skill', 'SKILL.md')), false)
  let pending = readJson(defaultPendingFile)
  assert.equal(pending.items.length, 2)
  const reviewRecord = readJson(path.join(defaultReviewsDir, fs.readdirSync(defaultReviewsDir).filter(name => name.endsWith('.json')).sort().reverse()[0]))
  assert.equal(reviewRecord.kind, 'review')
  assert.equal(reviewRecord.outcome, 'completed')
  assert.match((await invoke(r, 'curator', 'pending')).text, /Pending writes \(2\)/)
  assert.match((await invoke(r, 'curator', 'reviews')).text, /Pending writes \(2\)/)
  assert.match((await invoke(c, 'curator', 'pending')).text, /Pending writes/)
  // approve staged memory and skill writes
  const pendingMemory = pending.items.find(item => item.kind === 'memory')
  const pendingSkill = pending.items.find(item => item.kind === 'skill')
  assert.match((await invoke(r, 'curator', `approve ${pendingMemory.id}`)).text, /Approved/)
  assert.equal(readJsonl(defaultUserMemory).some(item => item.content.includes('Review-staged preference')), true)
  assert.equal(readJson(defaultPendingFile).items.length, 1)
  assert.match((await invoke(r, 'curator', `approve ${pendingSkill.id}`)).text, /Approved/)
  assert.equal(fs.existsSync(path.join(home, 'skills', 'review-staged-skill', 'SKILL.md')), true)
  assert.equal(readJson(defaultPendingFile).items.length, 0)
  assert.ok(readAudit().some(record => record.action === 'approved' && record.pendingId === pendingMemory.id))

  // recursion guard: a side session turn/end must not start another review
  r.emit('session/event', reviewCall.child.session, { type: 'turn/end', data: { turn: 2, reason: { kind: 'completed' } } })
  await delay(30)
  assert.equal(r.createdAgents.length, 1)

  // rejection
  const rejectH = makeHarness({ review: { everyTurns: 1, enabled: true, timeoutMs: 2000 } })
  rejectH.onChildTurn = async (child) => {
    await runAs(rejectH, child, 'memory', { action: 'add', target: 'user', content: 'Review-rejected preference.' })
  }
  turnEnd(rejectH)
  await waitFor(() => rejectH.createdAgents.length === 1 && (readJson(defaultPendingFile)?.items.length || 0) === 1)
  const rejectId = readJson(defaultPendingFile).items[0].id
  assert.match((await invoke(rejectH, 'curator', `reject ${rejectId}`)).text, /Rejected pending write/)
  assert.equal(readJson(defaultPendingFile).items.length, 0)
  assert.equal(readJsonl(defaultUserMemory).some(item => item.content.includes('Review-rejected preference')), false)
  assert.ok(readAudit().some(record => record.action === 'rejected' && record.pendingId === rejectId))

  // review.autoWrite=false blocks side writes entirely
  const blockedH = makeHarness({ review: { everyTurns: 1, enabled: true, autoWrite: false, timeoutMs: 2000 } })
  blockedH.onChildTurn = async (child) => {
    await runAs(blockedH, child, 'memory', { action: 'add', target: 'user', content: 'Should be blocked by autoWrite.' })
  }
  turnEnd(blockedH)
  await waitFor(() => blockedH.createdAgents.length === 1 && blockedH.sideErrors.length >= 1)
  assert.match(blockedH.sideErrors[0].message, /automatic writes are disabled/)
  assert.equal((readJson(defaultPendingFile)?.items.length || 0), 0)
  assert.equal(readJsonl(defaultUserMemory).some(item => item.content.includes('Should be blocked')), false)
  assert.ok(readAudit().some(record => record.action === 'blocked-auto-write'))

  // writeApproval=false applies side writes immediately
  const directH = makeHarness({ review: { everyTurns: 1, enabled: true, writeApproval: false, timeoutMs: 2000 } })
  directH.onChildTurn = async (child) => {
    await runAs(directH, child, 'memory', { action: 'add', target: 'user', content: 'Review-applied preference.' })
  }
  turnEnd(directH)
  await waitFor(() => directH.createdAgents.length === 1 && readJsonl(defaultUserMemory).some(item => item.content.includes('Review-applied preference')))
  assert.equal((readJson(defaultPendingFile)?.items.length || 0), 0)
  assert.equal(readJsonl(defaultUserMemory).some(item => item.content.includes('Review-applied preference')), true)

  // secret scanning blocks staged side writes
  const secretH = makeHarness({ review: { everyTurns: 1, enabled: true, timeoutMs: 2000 } })
  secretH.onChildTurn = async (child) => {
    await runAs(secretH, child, 'memory', { action: 'add', target: 'user', content: 'credential: api_key=sk-' + 'B'.repeat(24) })
  }
  turnEnd(secretH)
  await waitFor(() => secretH.createdAgents.length === 1 && secretH.sideErrors.length >= 1)
  assert.match(secretH.sideErrors[0].message, /credential-like content/)
  assert.equal((readJson(defaultPendingFile)?.items.length || 0), 0)
  assert.ok(readAudit().some(record => record.action === 'blocked-secret'))

  // configurable review prompt, provider/model override, and reflect prompt
  const overrideH = makeHarness({ review: { everyTurns: 1, provider: 'openrouter', model: 'cheap/model', prompt: 'CUSTOM REVIEW {{transcript}}' }, reflect: { prompt: 'CUSTOM REFLECT' } }, { events: transcript })
  turnEnd(overrideH)
  await waitFor(() => overrideH.createdAgents.length === 1)
  assert.deepEqual(overrideH.createdAgents[0].opts.agentOptions, { provider: 'openrouter', model: 'cheap/model' })
  assert.match(overrideH.createdAgents[0].child.messages[0].content[0].text, /^CUSTOM REVIEW/)
  assert.match(overrideH.createdAgents[0].child.messages[0].content[0].text, /lapsang/)
  await invoke(overrideH, 'reflect', 'focus text')
  assert.match(overrideH.followups[0].content[0].text, /^CUSTOM REFLECT/)
  assert.match(overrideH.followups[0].content[0].text, /Focus: focus text/)

  const disabledH = makeHarness({ review: { everyTurns: 1, enabled: false } })
  turnEnd(disabledH)
  await delay(30)
  assert.equal(disabledH.createdAgents.length, 0)

  // curator consolidation: restricted to tracked user skills, staged, backup first
  const consH = makeHarness({ review: { enabled: false }, curator: { intervalHours: 0, staleAfterDays: 1, archiveAfterDays: 2, backupKeep: 10, llmConsolidation: false, consolidationPrompt: 'CUSTOM CONSOLIDATION' } })
  await run(consH, 'skill_manage', { action: 'create', name: 'consol-demo', description: 'Consolidation demo', content: 'Original consolidation body.', scope: 'user' })
  const backupsBefore = fs.existsSync(defaultBackupsDir) ? fs.readdirSync(defaultBackupsDir).length : 0
  consH.onChildTurn = async (child) => {
    let createError = null
    try { await runAs(consH, child, 'skill_manage', { action: 'create', name: 'should-not-create', description: 'x', content: 'y', scope: 'user' }) } catch (error) { createError = error }
    assert.match(createError.message, /consolidation may only patch or delete|creating skills is disabled/)
    const patch = await runAs(consH, child, 'skill_manage', { action: 'patch', name: 'consol-demo', old_string: 'Original consolidation', new_string: 'Updated consolidation' })
    assert.match(patch.message, /Staged for user approval/)
  }
  const consolidateResult = await invoke(consH, 'curator', 'consolidate')
  assert.equal(consolidateResult.kind, 'success')
  await waitFor(() => consH.createdAgents.length === 1 && (readJson(defaultPendingFile)?.items.length || 0) === 1)
  const consolidationCall = consH.createdAgents[0]
  let consolidationRestrictions = []
  consolidationCall.opts.setup({ tools: { restrict(filter) { consolidationRestrictions.push(filter) } } }, consolidationCall.child)
  assert.deepEqual(consolidationRestrictions, [{ allow: ['skill_manage'] }])
  assert.match(consolidationCall.child.messages[0].content[0].text, /scheduled maintenance of a user-scope skill library/)
  assert.match(consolidationCall.child.messages[0].content[0].text, /CUSTOM CONSOLIDATION/)
  const consPending = readJson(defaultPendingFile).items[0]
  assert.equal(consPending.restriction, 'managed-user')
  assert.equal(fs.existsSync(defaultBackupsDir) && fs.readdirSync(defaultBackupsDir).length > backupsBefore, true)
  assert.equal(fs.readFileSync(path.join(home, 'skills', 'consol-demo', 'SKILL.md'), 'utf8').includes('Original consolidation'), true)
  await invoke(consH, 'curator', `approve ${consPending.id}`)
  assert.match(fs.readFileSync(path.join(home, 'skills', 'consol-demo', 'SKILL.md'), 'utf8'), /Updated consolidation/)

  // ------------------------------------------------------------ Phase 4 API skeleton
  const api = createPhase4Api({
    runtime: {},
    store: {
      loadState: () => ({ skills: [{ name: 'a', scope: 'user', state: 'active', pinned: false, locked: false, useCount: 1, viewCount: 2, patchCount: 3, lastUsedAt: null, archivedAt: null }], curator: { paused: false, lastRunAt: null } }),
      loadPending: () => ({ version: 1, items: [] }),
      listReviewRecords: () => [],
      listAudit: () => [],
    },
    services: {
      memory: {
        status: () => ({ totalActive: 1, user: {}, workspace: {} }),
        search: () => [],
        summarizeContent: () => '',
        loadVisibleRecords: () => [],
      },
      curator: {},
      gate: { pendingList: () => [], approve() {}, approveAll() {}, reject() {}, rejectAll() {} },
    },
  })
  assert.equal(api.version, 1)
  assert.deepEqual(api.describe().userActions.sort(), ['approveAllPending', 'approvePending', 'rejectAllPending', 'rejectPending', 'resetSettings', 'updateSettings'])
  assert.equal(api.snapshot().skills.length, 1)
  assert.equal(api.skills().length, 1)
  assert.equal(api.memoryGet('missing'), null)
  assert.equal(api.memorySearch('q').length, 0)

  // ------------------------------------------------------------ Phase 4 routes and panel API
  await withFreshEnv('routes', async ({ project: routeProject, dataDir: routeDataDir }) => {
    const routeCwd = fs.realpathSync(routeProject)
    const rh = makeHarness(
      { review: { everyTurns: 1, enabled: true, timeoutMs: 2000 } },
      {
        projectRoot: routeProject,
        events: [{ type: 'user/message', data: { content: [{ type: 'text', text: 'Route test transcript.' }], source: { kind: 'user' } } }],
      },
    )
    const webServer = rh.webServer
    const API = '/learning-loop/api'
    const pendingFile = path.join(routeDataDir, 'pending.json')
    const memoryFile = path.join(routeDataDir, 'memory.jsonl')
    const jsonHeaders = { 'content-type': 'application/json' }

    const routePaths = [
      `${API}/snapshot`, `${API}/workspaces`, `${API}/memory/status`, `${API}/memory/search`, `${API}/memory/get`,
      `${API}/pending`, `${API}/pending/approve`, `${API}/pending/reject`, `${API}/reviews`, `${API}/audit`, `${API}/skills`,
      `${API}/settings`, `${API}/settings/reset`, `${API}/models`,
    ]
    assert.deepEqual([...webServer.routes.keys()].sort(), [...routePaths].sort())
    for (const route of webServer.routes.values()) {
      assert.equal(route.kind, 'exact')
      assert.equal(route.auth, 'required', 'every route must keep the host authorization gate')
      assert.equal(typeof route.handler, 'function')
    }

    let res = await callRoute(webServer, 'GET', `${API}/snapshot`)
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    let snapshot = res.json.snapshot
    assert.equal(snapshot.settings.review.writeApproval, true)
    assert.equal(snapshot.settings.review.autoWrite, true)
    assert.equal(snapshot.workspaces.length, 1)
    assert.equal(snapshot.workspaces[0].path, routeCwd)
    assert.equal(snapshot.workspaces[0].id, '__default__')
    assert.equal(snapshot.cwd, routeCwd)
    assert.equal(snapshot.settings.memory.recall.enabled, true)
    assert.deepEqual(snapshot.pending, [])
    assert.deepEqual(snapshot.reviews, [])

    res = await callRoute(webServer, 'POST', `${API}/snapshot`)
    assert.equal(res.status, 405)
    assert.equal(res.headers.allow, 'GET')
    assert.equal(res.json.ok, false)
    res = await callRoute(webServer, 'GET', `${API}/snapshot`, { query: '?workspaceId=missing' })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'GET', `${API}/snapshot`, { query: '?cwd=' + encodeURIComponent(root) })
    assert.equal(res.status, 403)
    res = await callRoute(webServer, 'GET', `${API}/snapshot`, { query: '?cwd=' + encodeURIComponent(path.join(root, 'missing-dir')) })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'GET', `${API}/snapshot`, { query: '?cwd=' + encodeURIComponent(routeProject) })
    assert.equal(res.status, 200)
    assert.equal(res.json.snapshot.cwd, routeCwd)
    res = await callRoute(webServer, 'GET', `${API}/workspaces`)
    assert.equal(res.status, 200)
    assert.equal(res.json.workspaces.length, 1)

    const added = await run(rh, 'memory', { action: 'add', target: 'workspace', content: 'Route test workspace fact: deploys on Tuesdays.', kind: 'fact', tags: ['routes'] })
    const addedId = /mem_[a-z0-9]+/.exec(added.message)?.[0]
    assert.ok(addedId)
    await run(rh, 'memory', { action: 'add', target: 'user', content: 'Route test user preference: concise summaries.', kind: 'preference', tags: ['routes', 'style'] })

    res = await callRoute(webServer, 'GET', `${API}/memory/search`, { query: '?workspaceId=__default__&q=' + encodeURIComponent('Tuesdays') })
    assert.equal(res.status, 200)
    assert.equal(res.json.results.length, 1)
    assert.equal(res.json.results[0].id, addedId)
    assert.equal(res.json.cwd, routeCwd)
    res = await callRoute(webServer, 'GET', `${API}/memory/search`, { query: '?q=&target=user' })
    assert.equal(res.status, 200)
    assert.ok(res.json.results.length >= 1)
    assert.ok(res.json.results.every(item => item.scope === 'user'))
    res = await callRoute(webServer, 'GET', `${API}/memory/search`, { query: '?target=user&kind=preference&topK=1' })
    assert.equal(res.status, 200)
    assert.equal(res.json.results.length, 1)
    res = await callRoute(webServer, 'GET', `${API}/memory/search`, { query: '?kind=bogus' })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'GET', `${API}/memory/search`, { query: '?target=everyone' })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'GET', `${API}/memory/search`, { query: '?topK=0' })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'GET', `${API}/memory/search`, { query: '?q=' + 'x'.repeat(501) })
    assert.equal(res.status, 400)

    res = await callRoute(webServer, 'GET', `${API}/memory/get`, { query: `?id=${addedId}` })
    assert.equal(res.status, 200)
    assert.equal(res.json.record.content, 'Route test workspace fact: deploys on Tuesdays.')
    assert.equal(res.json.record.useCount, 0, 'UI reads must not mutate access counters')
    res = await callRoute(webServer, 'GET', `${API}/memory/get`, { query: '?id=missing' })
    assert.equal(res.status, 404)
    res = await callRoute(webServer, 'GET', `${API}/memory/get`, { query: '?id=' + encodeURIComponent('../state') })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'GET', `${API}/memory/status`)
    assert.equal(res.status, 200)
    assert.equal(res.json.status.totalActive, 2)
    res = await callRoute(webServer, 'GET', `${API}/memory/status`, { query: '?workspaceId=missing' })
    assert.equal(res.status, 400)

    await run(rh, 'skill_manage', { action: 'create', name: 'route-test-skill', description: 'Route test skill', content: 'Body for route tests.', scope: 'user' })
    res = await callRoute(webServer, 'GET', `${API}/skills`)
    assert.equal(res.status, 200)
    assert.ok(res.json.skills.some(skill => skill.name === 'route-test-skill'))

    // Stage two background writes, then approve one and reject one through the routes.
    rh.onChildTurn = async (child) => {
      await runAs(rh, child, 'memory', { action: 'add', target: 'user', content: 'Route staged first preference.', kind: 'preference', tags: ['route-staged'] })
      await runAs(rh, child, 'memory', { action: 'add', target: 'user', content: 'Route staged second preference.', kind: 'preference', tags: ['route-staged'] })
    }
    turnEnd(rh)
    await waitFor(() => rh.createdAgents.length === 1 && (readJson(pendingFile)?.items.length || 0) === 2)

    res = await callRoute(webServer, 'GET', `${API}/snapshot`)
    assert.equal(res.json.snapshot.pending.length, 2)
    assert.equal(Object.prototype.hasOwnProperty.call(res.json.snapshot.pending[0], 'args'), false, 'snapshot carries summaries only')
    res = await callRoute(webServer, 'GET', `${API}/pending`)
    assert.equal(res.status, 200)
    assert.equal(res.json.items.length, 2)
    const staged = res.json.items
    assert.ok(staged[0].args)
    assert.equal(staged[0].args.content, 'Route staged first preference.')
    assert.equal(staged[0].cwd, routeProject)
    assert.deepEqual(staged[0].args.tags, ['route-staged'])

    res = await callRoute(webServer, 'GET', `${API}/reviews`)
    assert.equal(res.status, 200)
    assert.equal(res.json.reviews.length, 1)
    assert.equal(res.json.reviews[0].kind, 'review')
    assert.equal(res.json.reviews[0].outcome, 'completed')
    res = await callRoute(webServer, 'GET', `${API}/reviews`, { query: '?limit=0' })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'GET', `${API}/reviews`, { query: '?limit=abc' })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'GET', `${API}/audit`, { query: '?limit=5' })
    assert.equal(res.status, 200)
    assert.ok(res.json.entries.length > 0 && res.json.entries.length <= 5)
    assert.ok(res.json.entries.some(entry => entry.kind === 'memory'))
    res = await callRoute(webServer, 'GET', `${API}/audit`, { query: '?limit=0' })
    assert.equal(res.status, 400)

    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { headers: jsonHeaders, body: JSON.stringify({ id: staged[0].id }) })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.result.ok, true)
    assert.equal(res.json.pending.length, 1)
    assert.ok(readJsonl(memoryFile).some(record => record.content === 'Route staged first preference.'))
    assert.ok(readJsonl(path.join(routeDataDir, 'audit.jsonl')).some(record => record.action === 'approved' && record.pendingId === staged[0].id))

    res = await callRoute(webServer, 'POST', `${API}/pending/reject`, { headers: jsonHeaders, body: JSON.stringify({ id: staged[1].id }) })
    assert.equal(res.status, 200)
    assert.equal(res.json.pending.length, 0)
    assert.equal(readJsonl(memoryFile).some(record => record.content === 'Route staged second preference.'), false)
    assert.ok(readJsonl(path.join(routeDataDir, 'audit.jsonl')).some(record => record.action === 'rejected' && record.pendingId === staged[1].id))
    const routeWorkspaceMemory = path.join(routeCwd, '.dsh', 'learning', 'memory.jsonl')
    assert.ok(readJsonl(routeWorkspaceMemory).some(record => record.id === addedId))

    // Validation and body limits on user actions.
    res = await callRoute(webServer, 'GET', `${API}/pending/approve`)
    assert.equal(res.status, 405)
    assert.equal(res.headers.allow, 'POST')
    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { body: JSON.stringify({ id: staged[0].id }) })
    assert.equal(res.status, 415)
    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ id: staged[0].id }) })
    assert.equal(res.status, 415)
    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { headers: jsonHeaders, body: '{bad json' })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { headers: jsonHeaders, body: '[]' })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { headers: jsonHeaders, body: JSON.stringify({}) })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { headers: jsonHeaders, body: JSON.stringify({ id: '../state' }) })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { headers: jsonHeaders, body: JSON.stringify({ id: staged[0].id }) })
    assert.equal(res.status, 409)
    res = await callRoute(webServer, 'POST', `${API}/pending/reject`, { headers: jsonHeaders, body: JSON.stringify({ id: 'pend_missing' }) })
    assert.equal(res.status, 409)
    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { headers: jsonHeaders, body: JSON.stringify({ id: 'pend_x', all: true }) })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { headers: jsonHeaders, body: JSON.stringify({ id: 'pend_big', padding: 'x'.repeat(70000) }) })
    assert.equal(res.status, 413)
    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, {
      headers: { ...jsonHeaders, 'content-length': String(70000) },
      body: '{}',
    })
    assert.equal(res.status, 413)

    // Batch stage: two identical memories and one distinct memory. approve-all
    // applies the first and third, keeps the duplicate failure pending, then
    // reject-all clears the remainder.
    rh.onChildTurn = async (child) => {
      await runAs(rh, child, 'memory', { action: 'add', target: 'user', content: 'Route batch duplicate preference.' })
      await runAs(rh, child, 'memory', { action: 'add', target: 'user', content: 'Route batch duplicate preference.' })
      await runAs(rh, child, 'memory', { action: 'add', target: 'user', content: 'Route batch distinct preference.' })
    }
    turnEnd(rh)
    await waitFor(() => rh.createdAgents.length === 2 && (readJson(pendingFile)?.items.length || 0) === 3)

    res = await callRoute(webServer, 'POST', `${API}/pending/approve`, { headers: jsonHeaders, body: JSON.stringify({ all: true }) })
    assert.equal(res.status, 200)
    assert.equal(res.json.all, true)
    assert.equal(res.json.results.length, 3)
    assert.equal(res.json.results.filter(entry => entry.ok).length, 2)
    assert.equal(res.json.results.filter(entry => !entry.ok).length, 1)
    assert.match(res.json.results.find(entry => !entry.ok).message, /already exists/i)
    assert.equal(res.json.pending.length, 1)
    assert.equal(readJsonl(memoryFile).filter(record => record.content === 'Route batch duplicate preference.').length, 1)
    assert.equal(readJson(pendingFile).items.length, 1)

    res = await callRoute(webServer, 'POST', `${API}/pending/reject`, { headers: jsonHeaders, body: JSON.stringify({ all: true }) })
    assert.equal(res.status, 200)
    assert.equal(res.json.all, true)
    assert.equal(res.json.ids.length, 1)
    assert.equal(res.json.pending.length, 0)
    assert.equal(readJson(pendingFile).items.length, 0)
    assert.equal(readJsonl(memoryFile).some(record => record.content === 'Route batch distinct preference.'), true)

    // Route registration is transactional and its disposer is idempotent.
    const fakeRoutes = new Map()
    let failPath = `${API}/workspaces`
    const fakeServer = {
      register(route) {
        if (route.path === failPath) throw new Error('route collision')
        fakeRoutes.set(route.path, route)
        return () => { fakeRoutes.delete(route.path) }
      },
    }
    assert.throws(() => registerRoutes({ webServer: fakeServer, uiApi: { snapshot() {}, workspaces() { return [] } } }), /route collision/)
    assert.equal(fakeRoutes.size, 0, 'a failed registration must not leave earlier routes behind')
    failPath = ''
    const dispose = registerRoutes({ webServer: fakeServer, uiApi: { snapshot() {}, workspaces() { return [] } } })
    assert.equal(fakeRoutes.size, 14)
    dispose()
    dispose()
    assert.equal(fakeRoutes.size, 0)
  })

  // ------------------------------------------------------------ Phase 4 settings (M5)
  await withFreshEnv('settings', async ({ project: settingsProject, dataDir: settingsDataDir }) => {
    const sh = makeHarness(
      { review: { everyTurns: 1, enabled: true, timeoutMs: 2000 } },
      {
        projectRoot: settingsProject,
        events: [{ type: 'user/message', data: { content: [{ type: 'text', text: 'Settings test transcript.' }], source: { kind: 'user' } } }],
      },
    )
    const webServer = sh.webServer
    const API = '/learning-loop/api'
    const settingsFile = path.join(settingsDataDir, 'settings.json')
    const pendingFile = path.join(settingsDataDir, 'pending.json')
    const userMemoryFile = path.join(settingsDataDir, 'memory.jsonl')
    const jsonHeaders = { 'content-type': 'application/json' }

    let res = await callRoute(webServer, 'GET', `${API}/settings`)
    assert.equal(res.status, 200)
    assert.equal(res.json.settings.review.everyTurns, 1)
    assert.equal(res.json.settings.review.writeApproval, true)
    assert.equal(res.json.meta.hasOverrides, false)
    assert.equal(res.json.meta.file, settingsFile)
    assert.equal(res.json.meta.warning, null)
    assert.equal(fs.existsSync(settingsFile), false)
    const base = res.json.settings

    res = await callRoute(webServer, 'GET', `${API}/models`)
    assert.equal(res.status, 200)
    assert.equal(res.json.available, true)
    assert.deepEqual(res.json.groups.map(group => group.id), ['deepseek', 'openai'])
    assert.deepEqual(res.json.groups[0].models.map(model => model.id), ['deepseek-chat', 'deepseek-reasoner'])
    assert.equal(res.json.groups[1].models[0].name, 'GPT-4o')
    assert.deepEqual(res.json.failures, [])

    res = await callRoute(webServer, 'POST', `${API}/settings`, { headers: jsonHeaders, body: JSON.stringify({ settings: base }) })
    assert.equal(res.status, 405)
    assert.equal(res.headers.allow, 'GET, PUT')
    res = await callRoute(webServer, 'GET', `${API}/settings/reset`)
    assert.equal(res.status, 405)
    assert.equal(res.headers.allow, 'POST')
    res = await callRoute(webServer, 'PUT', `${API}/settings`, { body: JSON.stringify({ settings: base }) })
    assert.equal(res.status, 415)
    res = await callRoute(webServer, 'PUT', `${API}/settings`, { headers: jsonHeaders, body: '{}' })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'PUT', `${API}/settings`, { headers: jsonHeaders, body: JSON.stringify({ settings: 'nope' }) })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'PUT', `${API}/settings`, {
      headers: jsonHeaders,
      body: JSON.stringify({ settings: { ...base, review: { ...base.review, everyTurns: 0 } } }),
    })
    assert.equal(res.status, 400)
    assert.match(res.json.error, /between 1 and 1000/)
    res = await callRoute(webServer, 'PUT', `${API}/settings`, {
      headers: jsonHeaders,
      body: JSON.stringify({ settings: { ...base, mystery: true } }),
    })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'PUT', `${API}/settings`, {
      headers: jsonHeaders,
      body: JSON.stringify({ settings: { ...base, review: { ...base.review, provider: 'deepseek', model: '' } } }),
    })
    assert.equal(res.status, 400)
    res = await callRoute(webServer, 'PUT', `${API}/settings`, {
      headers: jsonHeaders,
      body: JSON.stringify({ settings: { ...base, curator: { ...base.curator, staleAfterDays: 40, archiveAfterDays: 30 } } }),
    })
    assert.equal(res.status, 400)
    assert.equal(fs.existsSync(settingsFile), false, 'invalid settings must not be persisted')
    res = await callRoute(webServer, 'GET', `${API}/settings`)
    assert.equal(res.json.settings.review.everyTurns, 1)

    const next = JSON.parse(JSON.stringify(base))
    next.review.writeApproval = false
    next.review.everyTurns = 2
    next.review.maxTranscriptChars = 12345
    next.memory.sessionSummary.enabled = false
    next.memory.recall.topK = 7
    next.memory.recall.tokenBudget = 321
    next.curator.staleAfterDays = 10
    next.curator.archiveAfterDays = 45
    next.skillBodySoftLimit = 30000
    next.userCharLimit = 1500
    res = await callRoute(webServer, 'PUT', `${API}/settings`, { headers: jsonHeaders, body: JSON.stringify({ settings: next }) })
    assert.equal(res.status, 200)
    assert.equal(res.json.ok, true)
    assert.equal(res.json.settings.review.writeApproval, false)
    assert.equal(res.json.settings.review.everyTurns, 2)
    assert.equal(res.json.meta.hasOverrides, true)
    assert.ok(res.json.meta.updatedAt)
    const storedSettings = readJson(settingsFile)
    assert.equal(storedSettings.version, 1)
    assert.equal(storedSettings.overrides.review.writeApproval, false)
    assert.equal(storedSettings.overrides.review.everyTurns, 2)
    assert.equal(storedSettings.overrides.memory.recall.topK, 7)
    assert.equal(storedSettings.overrides.review.prompt, undefined, 'unchanged fields are not written as overrides')
    assert.equal(Object.prototype.hasOwnProperty.call(storedSettings.overrides, 'reflect'), false)

    res = await callRoute(webServer, 'GET', `${API}/snapshot`)
    assert.equal(res.json.snapshot.settings.review.writeApproval, false)
    assert.equal(res.json.snapshot.settings.review.everyTurns, 2)
    assert.equal(res.json.snapshot.memory.channels.sessionSummary.enabled, false)
    assert.equal(res.json.snapshot.memory.channels.recall.topK, 7)
    assert.equal(res.json.snapshot.memory.channels.recall.tokenBudget, 321)
    assert.equal(res.json.snapshot.memory.charLimits.user, 1500)

    // Live effect: the new interval delays the trigger, and turning approval off lets background writes apply directly.
    sh.onChildTurn = async (child) => {
      await runAs(sh, child, 'memory', { action: 'add', target: 'user', content: 'Settings live test: background write applies directly.' })
    }
    turnEnd(sh)
    await delay(40)
    assert.equal(sh.createdAgents.length, 0, 'everyTurns=2 must not trigger a review after one turn')
    turnEnd(sh)
    await waitFor(() => sh.createdAgents.length === 1 && readJsonl(userMemoryFile).some(record => record.content === 'Settings live test: background write applies directly.'))
    assert.equal((readJson(pendingFile)?.items.length || 0), 0, 'writeApproval=false must apply background writes directly')
    assert.equal(readJsonl(userMemoryFile).find(record => record.content.startsWith('Settings live test')).origin, 'side')

    // A freshly applied plugin instance loads the same overlay.
    const reloaded = makeHarness({ review: { enabled: false } }, { projectRoot: settingsProject })
    res = await callRoute(reloaded.webServer, 'GET', `${API}/settings`)
    assert.equal(res.status, 200)
    assert.equal(res.json.settings.review.everyTurns, 2)
    assert.equal(res.json.settings.review.writeApproval, false)
    assert.equal(res.json.settings.memory.recall.topK, 7)
    assert.equal(res.json.meta.hasOverrides, true)

    // Reset removes the overlay and returns to the configuration values.
    res = await callRoute(webServer, 'POST', `${API}/settings/reset`, { headers: jsonHeaders, body: '{}' })
    assert.equal(res.status, 200)
    assert.equal(res.json.settings.review.everyTurns, 1)
    assert.equal(res.json.settings.review.writeApproval, true)
    assert.equal(res.json.settings.memory.recall.topK, 5)
    assert.equal(res.json.meta.hasOverrides, false)
    assert.equal(fs.existsSync(settingsFile), false)
    res = await callRoute(webServer, 'GET', `${API}/snapshot`)
    assert.equal(res.json.snapshot.settings.review.everyTurns, 1)
    assert.equal(res.json.snapshot.settings.review.writeApproval, true)
    res = await callRoute(webServer, 'POST', `${API}/settings/reset`, { headers: jsonHeaders, body: '{}' })
    assert.equal(res.status, 200)
    res = await callRoute(webServer, 'PUT', `${API}/settings`, {
      headers: { ...jsonHeaders, 'content-length': String(600000) },
      body: '{}',
    })
    assert.equal(res.status, 413)

    const noCatalog = makeHarness({ review: { enabled: false } }, { projectRoot: settingsProject, missing: ['llm'] })
    res = await callRoute(noCatalog.webServer, 'GET', `${API}/models`)
    assert.equal(res.status, 200)
    assert.equal(res.json.available, false)
    assert.deepEqual(res.json.groups, [])
    assert.match(res.json.error, /unavailable/)
  })

  // Corrupt panel settings are ignored without blocking activation and are replaced by the next save.
  await withFreshEnv('settings-corrupt', async ({ project: corruptProject, dataDir: corruptDataDir }) => {
    fs.mkdirSync(corruptDataDir, { recursive: true })
    const corruptFile = path.join(corruptDataDir, 'settings.json')
    fs.writeFileSync(corruptFile, '{ not json')
    const ch = makeHarness({ review: { enabled: false } }, { projectRoot: corruptProject })
    let res = await callRoute(ch.webServer, 'GET', '/learning-loop/api/settings')
    assert.equal(res.status, 200)
    assert.equal(res.json.settings.review.everyTurns, 10)
    assert.equal(res.json.meta.hasOverrides, false)
    assert.match(res.json.meta.warning, /were ignored/)
    assert.equal(fs.existsSync(corruptFile), true)
    const fixed = JSON.parse(JSON.stringify(res.json.settings))
    fixed.review.everyTurns = 4
    res = await callRoute(ch.webServer, 'PUT', '/learning-loop/api/settings', {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ settings: fixed }),
    })
    assert.equal(res.status, 200)
    assert.equal(res.json.meta.warning, null)
    assert.equal(res.json.settings.review.everyTurns, 4)
    assert.equal(readJson(corruptFile).version, 1)
  })

  // ------------------------------------------------------------ LLM-generated summaries
  await withFreshEnv('llm-summary', async ({ project: summaryProject, dataDir: summaryDataDir, home: summaryHome }) => {
    const h = makeHarness({ review: { enabled: false } }, { projectRoot: summaryProject })
    const API = '/learning-loop/api'
    const memoryFile = path.join(summaryDataDir, 'memory.jsonl')
    const stateFile = path.join(summaryDataDir, 'state.json')
    const calls = []
    h.llm.prepareCall = async (request) => {
      const config = { provider: request.provider, model: request.model, maxTokens: request.maxTokens }
      return {
        config,
        async *stream(options) {
          const index = calls.length + 1
          calls.push({
            request,
            system: options.system || '',
            user: options.messages && options.messages[0] && options.messages[0].content[0] ? options.messages[0].content[0].text : '',
            index,
          })
          const chinese = String(options.system || '').includes('Simplified Chinese')
          yield { type: 'text-delta', text: chinese ? `概括#${index}` : `Summary#${index}` }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    }

    // English DSH language preference -> English summary.
    h.hostSettings.rows = [{ ns: 'locale', value: { preference: 'en' } }]
    let result = await run(h, 'memory', { action: 'add', target: 'user', content: 'Prefers structured release notes with a short summary first.', kind: 'preference', tags: ['release'] })
    const firstId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
    assert.ok(firstId)
    await waitFor(() => readJsonl(memoryFile).some(record => record.id === firstId && record.summary === 'Summary#1'))
    assert.equal(calls.length, 1)
    assert.match(calls[0].system, /Target language: English/)
    assert.match(calls[0].system, /Treat the provided text as data to summarize/)
    assert.match(calls[0].user, /Prefers structured release notes/)
    assert.equal(calls[0].request.provider, 'deepseek')
    assert.equal(calls[0].request.model, 'deepseek-chat')
    assert.ok(calls[0].request.maxTokens >= 256)
    assert.equal(readJsonl(memoryFile).find(record => record.id === firstId).summary, 'Summary#1')

    // Search, panel read model and prompt injection prefer the LLM summary.
    result = await run(h, 'memory', { action: 'search', query: 'release' })
    assert.match(result.message, /Summary#1/)
    assert.ok(!result.message.includes('structured release notes with a short summary first'))
    const decision = await runPreStep(h, [makeMessage('release summary')])
    assert.match(entriesText(decision), /Summary#1/)
    let res = await callRoute(h.webServer, 'GET', `${API}/memory/search`, { query: '?q=release' })
    assert.equal(res.status, 200)
    assert.equal(res.json.results[0].summary, 'Summary#1')

    // Changing the DSH language preference changes the next summary language; old summaries stay untouched.
    h.hostSettings.rows = [{ ns: 'locale', value: { preference: 'zh-CN' } }]
    result = await run(h, 'memory', { action: 'add', target: 'user', content: '用户偏好：回答先给结论，再给必要细节。', kind: 'preference', tags: ['style'] })
    const secondId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
    await waitFor(() => readJsonl(memoryFile).some(record => record.id === secondId && record.summary === '概括#2'))
    assert.match(calls[1].system, /Simplified Chinese/)
    assert.equal(readJsonl(memoryFile).find(record => record.id === firstId).summary, 'Summary#1', 'existing summaries are not rewritten')

    // Skill create: initial description is stored immediately, then the LLM summary replaces the frontmatter description.
    result = await run(h, 'skill_manage', { action: 'create', name: 'llm-summary-skill', description: '原始描述：模型写的技能简介', content: '# Skill\n\nUse this skill for release note summaries.', scope: 'user' })
    assert.match(result.message, /Created user skill/)
    const skillFile = path.join(summaryHome, 'skills', 'llm-summary-skill', 'SKILL.md')
    await waitFor(() => {
      const entry = readJson(stateFile).skills.find(item => item.name === 'llm-summary-skill')
      return entry && entry.summary === '概括#3' && fs.readFileSync(skillFile, 'utf8').includes('description: "概括#3"')
    })
    assert.match(calls[2].user, /llm-summary-skill/)
    assert.match(calls[2].user, /release note summaries/)
    assert.match(fs.readFileSync(skillFile, 'utf8'), /^---\nname: llm-summary-skill\ndescription: "概括#3"\n---\n\n# Skill/)
    result = await run(h, 'skill_manage', { action: 'list' })
    assert.match(result.message, /llm-summary-skill: 概括#3/)
    res = await callRoute(h.webServer, 'GET', `${API}/snapshot`)
    assert.equal(res.json.snapshot.skills.find(skill => skill.name === 'llm-summary-skill').summary, '概括#3')

    // Skill patch regenerates the summary from the new body.
    result = await run(h, 'skill_manage', { action: 'patch', name: 'llm-summary-skill', old_string: 'Use this skill for release note summaries.', new_string: 'Use this skill for concise English release notes.', scope: 'user' })
    assert.match(result.message, /Patched user skill/)
    await waitFor(() => {
      const entry = readJson(stateFile).skills.find(item => item.name === 'llm-summary-skill')
      return entry && entry.summary === '概括#4' && fs.readFileSync(skillFile, 'utf8').includes('description: "概括#4"')
    })
    assert.match(calls[3].user, /concise English release notes/)
    assert.match(fs.readFileSync(skillFile, 'utf8'), /description: "概括#4"/)

    // A dedicated summary provider/model and maxChars are applied live from panel settings.
    res = await callRoute(h.webServer, 'GET', `${API}/settings`)
    assert.equal(res.status, 200)
    assert.equal(res.json.settings.summary.enabled, true)
    assert.equal(res.json.settings.summary.maxChars, 80)
    const nextSettings = JSON.parse(JSON.stringify(res.json.settings))
    nextSettings.summary.provider = 'openai'
    nextSettings.summary.model = 'gpt-4o'
    nextSettings.summary.maxChars = 60
    res = await callRoute(h.webServer, 'PUT', `${API}/settings`, { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ settings: nextSettings }) })
    assert.equal(res.status, 200)
    result = await run(h, 'memory', { action: 'add', target: 'user', content: 'Prefers dark mode in the editor.', kind: 'preference' })
    const thirdId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
    await waitFor(() => readJsonl(memoryFile).some(record => record.id === thirdId && record.summary === '概括#5'))
    assert.equal(calls[4].request.provider, 'openai')
    assert.equal(calls[4].request.model, 'gpt-4o')
    assert.equal(calls[4].request.maxTokens, 360)

    // Disabling summary generation skips new calls and leaves the local fallback in place.
    res = await callRoute(h.webServer, 'GET', `${API}/settings`)
    const disabledSettings = JSON.parse(JSON.stringify(res.json.settings))
    disabledSettings.summary.enabled = false
    res = await callRoute(h.webServer, 'PUT', `${API}/settings`, { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ settings: disabledSettings }) })
    assert.equal(res.status, 200)
    result = await run(h, 'memory', { action: 'add', target: 'user', content: 'Fallback summary should remain the original text.', kind: 'preference' })
    const fourthId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
    await waitFor(() => readJsonl(memoryFile).some(record => record.id === fourthId))
    await delay(60)
    assert.equal(calls.length, 5)
    assert.equal(readJsonl(memoryFile).find(record => record.id === fourthId).summary, null)
    result = await run(h, 'memory', { action: 'search', query: 'Fallback summary' })
    assert.match(result.message, /Fallback summary should remain the original text/)

    // Enabled again, but the model call fails: the write still succeeds and no summary is stored.
    res = await callRoute(h.webServer, 'GET', `${API}/settings`)
    const enabledSettings = JSON.parse(JSON.stringify(res.json.settings))
    enabledSettings.summary.enabled = true
    res = await callRoute(h.webServer, 'PUT', `${API}/settings`, { headers: { 'content-type': 'application/json' }, body: JSON.stringify({ settings: enabledSettings }) })
    assert.equal(res.status, 200)
    h.llm.prepareCall = async () => { throw new Error('simulated summary outage') }
    result = await run(h, 'memory', { action: 'add', target: 'user', content: 'Write survives a failing summary model.', kind: 'fact' })
    const fifthId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
    await waitFor(() => readJsonl(memoryFile).some(record => record.id === fifthId))
    await delay(80)
    assert.equal(readJsonl(memoryFile).find(record => record.id === fifthId).summary, null)
    assert.equal(readJsonl(memoryFile).find(record => record.id === fifthId).content, 'Write survives a failing summary model.')
  })

  // ------------------------------------------------------------ Hermes-style learning policy upgrades
  await withFreshEnv('hermes-fusion', async ({ project: fusionProject, dataDir: fusionDataDir, home: fusionHome }) => {
    const h = makeHarness({ review: { enabled: false } }, { projectRoot: fusionProject })
    const guidance = h.sections.find(item => item.name === 'learning-loop:guidance').text
    assert.match(guidance, /kind "lesson"/)
    assert.match(guidance, /A skill change needs evidence from this conversation/)
    assert.match(guidance, /one fact lives in one scope/i)
    assert.match(LEARNING_GUIDANCE, /Write lessons, not logs/)
    assert.match(REFLECT_POLICY, /kind "lesson"/)
    assert.match(SKILL_EVIDENCE_POLICY, /Most conversations have none of these/)
    assert.match(CONSOLIDATION_POLICY, /Write lessons, not logs/)

    // /reflect uses the shared evidence-gated policy and keeps the user's focus.
    const reflectResult = await invoke(h, 'reflect', 'deployment corrections')
    assert.equal(reflectResult.kind, 'success')
    const reflectText = h.followups[h.followups.length - 1].content[0].text
    assert.match(reflectText, /A skill change needs evidence from THIS conversation/)
    assert.match(reflectText, /kind "lesson"/)
    assert.match(reflectText, /Focus: deployment corrections/)

    // Lesson memory kind is first-class and recalled by the memory tool.
    let result = await run(h, 'memory', { action: 'add', target: 'user', content: 'When a dependency install fails, check the lockfile before clearing node_modules.', kind: 'lesson', tags: ['debugging'] })
    const lessonId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
    assert.ok(lessonId)
    const lessonRecord = readJsonl(path.join(fusionDataDir, 'memory.jsonl')).find(record => record.id === lessonId)
    assert.equal(lessonRecord.kind, 'lesson')
    result = await run(h, 'memory', { action: 'search', query: 'lockfile', topK: 3 })
    assert.match(result.message, new RegExp(`\\[${lessonId}\\]`))
    assert.match(result.message, /\(lesson; user;/)
    result = await run(h, 'memory', { action: 'read', target: 'user' })
    assert.match(result.message, new RegExp(`\\[${lessonId}\\]`))

    // One fact belongs in one scope: the same content cannot be duplicated into another scope.
    await assert.rejects(
      run(h, 'memory', { action: 'add', target: 'workspace', content: 'When a dependency install fails, check the lockfile before clearing node_modules.' }),
      /already exists in the user scope/,
    )
    result = await run(h, 'memory', { action: 'add', target: 'workspace', content: 'Workspace-only release convention: tag builds with v-prefixed semver.' })
    const workspaceEntryId = /mem_[a-z0-9]+/.exec(result.message)?.[0]
    await assert.rejects(
      run(h, 'memory', { action: 'update', id: workspaceEntryId, content: 'When a dependency install fails, check the lockfile before clearing node_modules.' }),
      /already exists in the user scope/,
    )
    await assert.rejects(
      run(h, 'memory', { action: 'add', target: 'user', content: 'Workspace-only release convention: tag builds with v-prefixed semver.' }),
      /already exists in the workspace scope/,
    )

    // Skill create returns advisory authoring hints instead of blocking.
    const longDescription = 'This is an intentionally long skill description that exceeds the recommended index budget so the authoring hint fires for models that write overly detailed one-line summaries instead of a trigger-first sentence.'
    result = await run(h, 'skill_manage', { action: 'create', name: 'sparse-demo', description: longDescription, content: 'Do the thing.', scope: 'user' })
    assert.match(result.message, /Created user skill "sparse-demo"/)
    assert.match(result.message, /Authoring hints \(advisory\):/)
    assert.match(result.message, /keep it to one short, trigger-first sentence/)
    assert.match(result.message, /Add short Markdown headings/)
    assert.match(result.message, /concrete verification or check step/)
    let state = readJson(path.join(fusionDataDir, 'state.json'))
    assert.equal(state.skills.find(item => item.name === 'sparse-demo').createdBy, 'foreground')
    assert.equal(fs.existsSync(path.join(fusionHome, 'skills', 'sparse-demo', 'SKILL.md')), true)

    // A well-formed skill creates cleanly; a near-duplicate description suggests patching it instead.
    result = await run(h, 'skill_manage', {
      action: 'create', name: 'release-notes', scope: 'user',
      description: 'Use when preparing concise release notes for a deployment.',
      content: '# When to use\nUse before publishing a production release.\n\n## Steps\n1. Summarize user-visible changes.\n2. List only material risks.\n\n## Verification\nCheck that the notes match the tagged build.',
    })
    assert.match(result.message, /Created user skill "release-notes"/)
    assert.ok(!result.message.includes('Authoring hints (advisory):'), 'a well-formed skill should not receive hints')

    result = await run(h, 'skill_manage', {
      action: 'create', name: 'release-notes-two', scope: 'user',
      description: 'Use when preparing concise deployment release notes.',
      content: '# When to use\nUse before publishing.\n\n## Steps\n1. Summarize changes.\n\n## Verification\nCheck the build.',
    })
    assert.match(result.message, /Similar existing skill/)
    assert.match(result.message, /"release-notes"/)
    assert.match(result.message, /instead of creating a near-duplicate/)

    // list supports an optional query so a model can find the skill it should patch.
    result = await run(h, 'skill_manage', { action: 'list', query: 'release notes' })
    assert.match(result.message, /Matching skills \(2\)/)
    assert.match(result.message, /release-notes: Use when preparing concise release notes/)
    assert.match(result.message, /release-notes-two: Use when preparing concise deployment release notes/)
    assert.ok(!result.message.includes('sparse-demo'))
    result = await run(h, 'skill_manage', { action: 'list', query: 'does-not-exist' })
    assert.match(result.message, /No skills match "does-not-exist"/)

    // Patching still reports advisory hints when the skill remains under-specified.
    result = await run(h, 'skill_manage', { action: 'patch', name: 'sparse-demo', old_string: 'Do the thing.', new_string: 'Do the thing twice.' })
    assert.match(result.message, /Patched user skill "sparse-demo"/)
    assert.match(result.message, /Authoring hints \(advisory\):/)
  })

  console.log('learning-loop tests passed')
} finally {
  fs.rmSync(root, { recursive: true, force: true })
}
