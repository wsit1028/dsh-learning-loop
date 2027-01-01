import path from 'node:path'
import { resolveSettings } from './lib/config.js'
import { createStore } from './lib/store.js'
import { createMemoryService } from './lib/memory.js'
import { createSkillService } from './lib/skills.js'
import { createGate } from './lib/gate.js'
import { createReviewService } from './lib/review.js'
import { createCuratorService } from './lib/curator.js'
import { createInjectionService } from './lib/inject.js'
import { createPhase4Api } from './lib/phase4-api.js'
import { registerRoutes } from './lib/routes.js'
import { createSettingsManager } from './lib/settings-manager.js'
import { createSummaryService } from './lib/llm-summary.js'
import { makeUserMessage, messageOf } from './lib/util.js'

export const name = 'learning-loop'

const CURATOR_HINT = 'status | list | run [--dry-run] | pause | resume | pin <skill> | unpin <skill> | lock <skill> | unlock <skill> | restore <skill> | forget <skill> | backup | backups | rollback [id] | consolidate | reviews | pending | approve <id|all> | reject <id|all> | audit [n] | memory'

export function apply(ctx, config) {
  let baseSettings
  try {
    baseSettings = resolveSettings(config)
  } catch (error) {
    console.warn(`[learning-loop] invalid configuration: ${messageOf(error)}; plugin not activated`)
    return
  }

  function part(label, fn) {
    try {
      return fn()
    } catch (error) {
      console.warn(`[learning-loop] ${label} failed and was degraded: ${messageOf(error)}`)
      return undefined
    }
  }

  function lazy(deps, label, callback) {
    if (typeof ctx.inject === 'function') {
      try {
        ctx.inject(deps, (scoped) => {
          part(label, () => callback(scoped))
        })
      } catch (error) {
        part(label, () => { throw error })
      }
      return
    }
    if (deps.every(dep => typeof ctx.get === 'function' && ctx.get(dep))) {
      part(label, () => callback(ctx))
    }
  }

  const env = { ...process.env }
  const runtime = {
    ctx,
    env,
    backgroundSessionIds: new Set(),
    consolidationSessions: new Set(),
    agentsService: undefined,
    skillsService: undefined,
    webServer: undefined,
  }

  const store = part('store', () => createStore({ env }))
  if (!store) return
  runtime.store = store
  const settingsManager = part('settings-manager', () => createSettingsManager({
    base: baseSettings,
    file: path.join(store.dataDir, 'settings.json'),
  }))
  if (!settingsManager) {
    console.warn('[learning-loop] settings manager failed; panel settings are unavailable and configuration values stay active')
  }
  const settings = settingsManager ? settingsManager.current : baseSettings
  runtime.settings = settings
  runtime.settingsManager = settingsManager
  runtime.summaryService = part('summary-service', () => createSummaryService({ runtime, settings, store }))

  const memoryService = part('memory-service', () => createMemoryService({ settings, store, runtime }))
  const skillService = part('skill-service', () => createSkillService({ settings, store, runtime }))
  const gate = part('write-gate', () => createGate({
    settings,
    store,
    runtime,
    services: { memory: memoryService, skill: skillService },
  }))
  runtime.memory = memoryService
  runtime.skills = skillService
  runtime.gate = gate
  if (!gate || !memoryService || !skillService) {
    console.warn('[learning-loop] a core service failed; some capabilities will be unavailable')
    if (!gate) return
  }

  const reviewService = part('review-service', () => createReviewService({ settings, store, runtime, skillService }))
  const curatorService = part('curator-service', () => createCuratorService({
    settings,
    store,
    runtime,
    memoryService,
    skillService,
    reviewService,
    gate,
  }))
  runtime.review = reviewService
  runtime.curator = curatorService
  const injectionService = part('injection-service', () => createInjectionService({ settings, store, runtime, memoryService }))
  runtime.inject = injectionService
  runtime.uiApi = part('phase4-api', () => createPhase4Api({
    runtime,
    store,
    settings,
    settingsManager,
    services: { memory: memoryService, skill: skillService, curator: curatorService, review: reviewService, gate },
  }))

  if (memoryService) {
    lazy(['tools'], 'memory-tool', (scoped) => {
      part('memory-tool-register', () => scoped.tools.register(memoryService.tool()))
    })
  }
  if (skillService) {
    lazy(['tools'], 'skill-tool', (scoped) => {
      part('skill-tool-register', () => scoped.tools.register(skillService.tool()))
    })
  }
  if (injectionService) {
    lazy(['systemPrompt'], 'prompt-sections', (scoped) => {
      part('prompt-sections-register', () => injectionService.registerPromptSections(scoped))
    })
  }
  lazy(['agents'], 'agents-service', (scoped) => {
    runtime.agentsService = scoped.agents
  })
  lazy(['skills'], 'skills-service', (scoped) => {
    runtime.skillsService = scoped.skills
  })
  lazy(['commands'], 'commands', (scoped) => {
    if (reviewService) {
      part('reflect-command', () => {
        scoped.commands.register({
          name: 'reflect',
          description: 'Review this session and save durable memory or skill lessons. / 审查本次会话，保存长期记忆或技能经验。',
          input: { hint: '[focus]' },
          handler(invocation) {
            try {
              const focus = typeof invocation.rawInput === 'string' ? invocation.rawInput.trim() : ''
              const prompt = reviewService.buildReflectPrompt(focus)
              invocation.agent.followup(makeUserMessage(prompt, { kind: 'user' }))
              return {
                kind: 'success',
                text: 'Reflection queued as a new turn. The agent will review this session and may save durable memory or skill lessons. / 已排队一次反思轮次：Agent 会审查本次会话，并视情况保存记忆或技能经验。',
              }
            } catch (error) {
              return { kind: 'error', text: `Could not queue reflection: ${messageOf(error)}` }
            }
          },
        })
      })
    }
    if (curatorService) {
      part('curator-command', () => {
        scoped.commands.register({
          name: 'curator',
          description: 'Inspect and maintain learning-loop skills and memory: status, run, pin, lock, pending, approve, reject, reviews, memory, audit. / 查看并维护学习闭环技能库与记忆。',
          input: { hint: CURATOR_HINT },
          handler: (invocation) => curatorService.handleCuratorCommand(invocation),
        })
      })
    }
  })
  lazy(['webServer'], 'webServer', (scoped) => {
    runtime.webServer = scoped.webServer
    if (!runtime.uiApi) return
    const install = () => part('routes', () => registerRoutes({ webServer: scoped.webServer, uiApi: runtime.uiApi }))
    if (typeof scoped.effect === 'function') {
      scoped.effect(() => {
        const dispose = install()
        return () => { if (typeof dispose === 'function') dispose() }
      }, 'learning-loop: routes')
    } else {
      runtime.disposeRoutes = install()
    }
  })
  lazy(['workspaceRegistry'], 'workspace-registry', (scoped) => {
    runtime.workspaceRegistry = scoped.workspaceRegistry
  })
  lazy(['workingDirectory'], 'working-directory', (scoped) => {
    runtime.workingDirectory = scoped.workingDirectory
  })
  lazy(['llm'], 'llm-service', (scoped) => {
    runtime.llm = scoped.llm
  })
  lazy(['agentDefaultModel'], 'agent-default-model', (scoped) => {
    runtime.agentDefaultModel = scoped.agentDefaultModel
  })
  lazy(['settings'], 'host-settings-service', (scoped) => {
    runtime.hostSettings = scoped.settings
  })

  part('events', () => {
    if (typeof ctx.on !== 'function') return
    if (reviewService) {
      ctx.on('session/event', (session, event) => {
        try {
          reviewService.handleSessionEvent(session, event)
        } catch (error) {
          console.warn(`[learning-loop] session/event failed: ${messageOf(error)}`)
        }
      })
      ctx.on('agent/disposed', (payload) => {
        try {
          reviewService.handleAgentDisposed(payload)
          if (injectionService) injectionService.forgetSession(payload && payload.agent && payload.agent.id)
        } catch (error) {
          console.warn(`[learning-loop] agent/disposed failed: ${messageOf(error)}`)
        }
      })
    }
    if (injectionService) {
      ctx.on('agent/pre-step', injectionService.preStepHandler(), { prepend: true })
    }
  })
}
