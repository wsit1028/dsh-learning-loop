import fs from 'node:fs'
import path from 'node:path'
import {
  resolveCwd,
  skillRootsForCwd,
  readText,
  writeTextAtomic,
  nowIso,
  textForSecretScan,
  scanForSecrets,
  truncateText,
  messageOf,
} from './util.js'
import { SKILL_TOOL_POLICY } from './learning-policy.js'
import { buildSkillQualityHints } from './skill-quality.js'

const SKILL_OUTPUT = {
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      ok: { type: 'boolean' },
      message: { type: 'string' },
    },
    required: ['ok', 'message'],
  },
  render(_args, value) {
    const message = value && typeof value === 'object' && typeof value.message === 'string' ? value.message : ''
    return [{ type: 'text', text: message }]
  },
}

function memoryOutput(message) {
  return { ok: true, message }
}

function asRecord(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('arguments must be an object')
  return args
}

function isValidSkillName(name) {
  return typeof name === 'string' && name.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)
}

function requireSkillName(args) {
  const value = args.name
  if (!isValidSkillName(value)) throw new Error('name must be 1-64 characters of lowercase letters, digits, and single hyphens (kebab-case)')
  return value
}

function requireString(args, key) {
  const value = args[key]
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${key} must be a non-empty string`)
  return value
}

function requireText(args, key) {
  const value = args[key]
  if (typeof value !== 'string') throw new Error(`${key} must be a string`)
  return value
}

function optionalScope(args, fallback) {
  const value = args.scope
  if (value === undefined) return fallback
  if (value !== 'project' && value !== 'user') throw new Error('scope must be "project" or "user"')
  return value
}

function fileExists(file) {
  try { return fs.statSync(file).isFile() } catch { return false }
}

function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?(?:\n|$)/.exec(text)
  if (!match) return {}
  const block = match[1]
  const field = (key) => {
    const found = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(block)
    if (!found) return undefined
    let value = found[1].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      try { value = value.startsWith('"') ? JSON.parse(value) : value.slice(1, -1) } catch { value = value.slice(1, -1) }
    }
    return value
  }
  return { name: field('name'), description: field('description') }
}

function composeSkillFile(name, description, body) {
  const clean = String(description).replace(/\s+/g, ' ').trim()
  if (!clean) throw new Error('description must not be blank')
  if (clean.length > 1024) throw new Error('description must be at most 1024 characters')
  const text = String(body).replace(/\r\n/g, '\n').trim()
  if (!text) throw new Error('content must not be blank')
  return `---\nname: ${name}\ndescription: ${JSON.stringify(clean)}\n---\n\n${text}\n`
}

function scanManagedSkills(root, source) {
  if (!fs.existsSync(root)) return []
  const results = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) {
      const file = path.join(full, 'SKILL.md')
      if (!fileExists(file)) continue
      const meta = parseFrontmatter(readText(file))
      results.push({ name: meta.name || entry.name, description: meta.description || '', source, path: file })
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      const meta = parseFrontmatter(readText(full))
      results.push({ name: meta.name || entry.name.slice(0, -3), description: meta.description || '', source, path: full })
    }
  }
  return results
}

function supportingPath(skillDir, filePath) {
  const normalized = String(filePath).replace(/\\/g, '/')
  if (!/^(references|templates|scripts)\//.test(normalized)) {
    throw new Error('file_path must start with references/, templates/, or scripts/')
  }
  const segments = normalized.split('/')
  if (segments.some(segment => segment === '' || segment === '.' || segment === '..')) {
    throw new Error('file_path must be a plain relative path without empty, "." or ".." segments')
  }
  const base = path.resolve(skillDir)
  const target = path.resolve(base, ...segments)
  const relative = path.relative(base, target)
  if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('file_path escapes the skill directory')
  return target
}

function validateSupportingPath(filePath) {
  supportingPath('/tmp/skill-support-check', filePath)
}

function normalizeSkillArgs(action, rawArgs) {
  const args = asRecord(rawArgs)
  const name = requireSkillName(args)
  if (action === 'create') {
    const scope = optionalScope(args, 'project')
    const description = requireString(args, 'description')
    const content = requireString(args, 'content')
    composeSkillFile(name, description, content)
    return { action, name, scope, description, content }
  }
  if (action === 'patch') {
    const oldString = requireString(args, 'old_string')
    const newString = requireText(args, 'new_string')
    return { action, name, scope: optionalScope(args, undefined), old_string: oldString, new_string: newString }
  }
  if (action === 'delete') return { action, name, scope: optionalScope(args, undefined) }
  if (action === 'write_file') {
    const filePath = requireString(args, 'file_path')
    validateSupportingPath(filePath)
    return { action, name, scope: optionalScope(args, undefined), file_path: filePath, content: requireText(args, 'content') }
  }
  if (action === 'remove_file') {
    const filePath = requireString(args, 'file_path')
    validateSupportingPath(filePath)
    return { action, name, scope: optionalScope(args, undefined), file_path: filePath }
  }
  throw new Error(`unsupported skill mutation action: ${action}`)
}

function summarizeSkillMutation(args) {
  if (args.action === 'create') return `skill create ${args.name} (${args.scope}): ${truncateText(args.description, 80)}`
  if (args.action === 'write_file') return `skill write_file ${args.name}/${args.file_path}`
  if (args.action === 'remove_file') return `skill remove_file ${args.name}/${args.file_path}`
  return `skill ${args.action} ${args.name}${args.scope ? ` (${args.scope})` : ''}`
}

export function createSkillService({ settings, store, runtime }) {
  function entryForRoot(state, root, name, scope) {
    return state.skills.find(entry => entry
      && entry.name === name
      && entry.scope === scope
      && path.resolve(String(entry.root || '')) === path.resolve(root))
  }

  function skillRoots(agent) {
    return skillRootsForCwd(resolveCwd(runtime.ctx, agent), store.env)
  }

  function resolveExistingSkill(roots, name, scope) {
    const projectFile = path.join(roots.project, name, 'SKILL.md')
    const userFile = path.join(roots.user, name, 'SKILL.md')
    let chosen
    if (scope === 'project') chosen = fileExists(projectFile) ? 'project' : undefined
    else if (scope === 'user') chosen = fileExists(userFile) ? 'user' : undefined
    else chosen = fileExists(projectFile) ? 'project' : (fileExists(userFile) ? 'user' : undefined)
    if (!chosen) {
      const where = scope === 'project' ? 'the project skill root' : scope === 'user' ? 'the user skill root' : 'the project or user skill root'
      throw new Error(`Skill "${name}" was not found under ${where}. Only directory-bundle skills (<name>/SKILL.md) in the project and user roots can be changed; flat .md skills and bundled skills are read-only.`)
    }
    const root = chosen === 'project' ? roots.project : roots.user
    return { root, scope: chosen, file: path.join(root, name, 'SKILL.md'), name }
  }

  function activeRootsForCwd(cwd) {
    return skillRootsForCwd(cwd, store.env)
  }

  async function listVisibleSkills(agent) {
    const cwd = resolveCwd(runtime.ctx, agent)
    const registry = runtime.skillsService || (runtime.ctx && typeof runtime.ctx.get === 'function' ? runtime.ctx.get('skills') : undefined)
    if (registry && typeof registry.list === 'function') {
      try {
        const items = await registry.list({ cwd, scope: agent })
        return items.map(item => ({
          name: item.name,
          description: item.description,
          source: item.source,
          provider: item.provider,
        }))
      } catch {}
    }
    const roots = activeRootsForCwd(cwd)
    return [
      ...scanManagedSkills(roots.project, 'project-dsh'),
      ...scanManagedSkills(roots.user, 'user-dsh'),
    ]
  }

  async function readSkill(agent, name) {
    const cwd = resolveCwd(runtime.ctx, agent)
    const registry = runtime.skillsService || (runtime.ctx && typeof runtime.ctx.get === 'function' ? runtime.ctx.get('skills') : undefined)
    if (registry && typeof registry.get === 'function') {
      try {
        const definition = await registry.get(name, { cwd, scope: agent })
        if (definition && typeof definition.content === 'string') {
          return `Skill "${name}" (source: ${definition.source || 'unknown'})\n\n${definition.content}`
        }
      } catch {}
    }
    const roots = activeRootsForCwd(cwd)
    for (const scope of ['project', 'user']) {
      const root = scope === 'project' ? roots.project : roots.user
      const file = path.join(root, name, 'SKILL.md')
      if (fileExists(file)) return `Skill "${name}" (${scope} skill root: ${file})\n\n${readText(file)}`
      const flat = path.join(root, `${name}.md`)
      if (fileExists(flat)) return `Skill "${name}" (${scope} skill root: ${flat})\n\n${readText(flat)}`
    }
    throw new Error(`Skill "${name}" was not found. Use action "list" to see available skills.`)
  }

  function sizeAdvisory(text) {
    return text.length > settings.skillBodySoftLimit
      ? ` Warning: the skill file is ${text.length} characters, above the ${settings.skillBodySoftLimit}-character soft limit; trim it to keep loading cheap.`
      : ''
  }

  function qualityHintsFor({ name, description, content, roots }) {
    try {
      const existing = []
      for (const item of [...scanManagedSkills(roots.project, 'project-dsh'), ...scanManagedSkills(roots.user, 'user-dsh')]) {
        if (item && item.name && item.name !== name) existing.push({ name: item.name, description: item.description || '' })
      }
      return buildSkillQualityHints({ name, description, content, existing })
    } catch {
      return []
    }
  }

  function withHints(message, hints) {
    if (!hints || hints.length === 0) return message
    return `${message}\n\nAuthoring hints (advisory):\n${hints.map(hint => `- ${hint}`).join('\n')}`
  }

  function scheduleSummary(payload) {
    try {
      const summaryService = runtime.summaryService
      if (summaryService && typeof summaryService.scheduleSkillSummary === 'function') summaryService.scheduleSkillSummary(payload)
    } catch (error) {
      console.warn(`[learning-loop] could not schedule skill summary: ${messageOf(error)}`)
    }
  }

  function recordRead(roots, name) {
    try {
      store.updateState(state => {
        const entry = entryForRoot(state, roots.project, name, 'project') || entryForRoot(state, roots.user, name, 'user')
        if (entry) entry.viewCount = (entry.viewCount || 0) + 1
      })
    } catch (error) {
      console.warn(`[learning-loop] could not record skill view "${name}": ${messageOf(error)}`)
    }
  }

  function applyMutation(rawArgs, context = {}) {
    const args = normalizeSkillArgs(rawArgs.action, rawArgs)
    const cwd = context.cwd || process.cwd()
    const origin = context.origin || 'foreground'
    const actorId = context.actorId || ''
    const restriction = context.restriction
    if (restriction === 'managed-user') {
      if (args.action === 'create') throw new Error('Skill consolidation may only patch or delete tracked user skills; creating skills is disabled.')
      args.scope = 'user'
    }
    const hits = scanForSecrets(textForSecretScan('skill', args))
    if (hits.length > 0) {
      store.appendAudit({ kind: 'skill', action: 'blocked-secret', actor: actorId, origin, target: args.name, summary: hits.join(',') })
      throw new Error(`Blocked: credential-like content detected (${hits.join(', ')}); nothing was saved.`)
    }
    const roots = activeRootsForCwd(cwd)

    if (args.action === 'create') {
      const root = args.scope === 'project' ? roots.project : roots.user
      const file = path.join(root, args.name, 'SKILL.md')
      return store.withStateLock(() => {
        const state = store.loadState()
        if (fs.existsSync(file)) {
          throw new Error(`Skill "${args.name}" already exists in the ${args.scope} root (${file}). Use action "patch" to update it.`)
        }
        const flat = path.join(root, `${args.name}.md`)
        if (fs.existsSync(flat)) {
          throw new Error(`A flat skill file already exists at ${flat}. Choose another name or edit it with the file tools.`)
        }
        const existingEntry = entryForRoot(state, root, args.name, args.scope)
        if (existingEntry && existingEntry.state === 'archived') {
          throw new Error(`Managed skill "${args.name}" is archived. Restore or forget it before creating a new skill with the same name.`)
        }
        if (existingEntry) state.skills = state.skills.filter(item => item !== existingEntry)
        const text = composeSkillFile(args.name, args.description, args.content)
        writeTextAtomic(file, text)
        const stamp = nowIso()
        state.skills.push({
          name: args.name,
          scope: args.scope,
          root,
          managed: true,
          createdBy: origin,
          summary: String(args.description).replace(/\s+/g, ' ').trim(),
          createdAt: stamp,
          updatedAt: stamp,
          lastUsedAt: null,
          useCount: 0,
          viewCount: 0,
          patchCount: 0,
          pinned: false,
          locked: false,
          state: 'active',
          archivedAt: null,
        })
        store.saveState(state)
        store.appendAudit({ kind: 'skill', action: 'create', actor: actorId, origin, target: args.name, scope: args.scope, path: file })
        scheduleSummary({ name: args.name, scope: args.scope, root, file, text })
        const hints = qualityHintsFor({ name: args.name, description: args.description, content: args.content, roots })
        return withHints(`Created ${args.scope} skill "${args.name}" at ${file}.${sizeAdvisory(text)} The catalog updates on the next model step.`, hints)
      })
    }

    return store.withStateLock(() => {
      const state = store.loadState()
      const found = resolveExistingSkill(roots, args.name, args.scope)
      const entry = entryForRoot(state, found.root, args.name, found.scope)
      if (restriction === 'managed-user') {
        if (!entry) throw new Error(`Skill "${args.name}" is not a tracked user skill; consolidation may only change tracked user skills.`)
        if (entry.pinned || entry.locked) throw new Error(`Skill "${args.name}" is protected (pinned or locked) and cannot be changed by consolidation.`)
      }
      if (entry && entry.locked) {
        throw new Error(`Skill "${args.name}" is locked by /curator lock. Run /curator unlock ${args.name} before changing it.`)
      }
      if (args.action === 'delete' && entry && entry.pinned) {
        throw new Error(`Skill "${args.name}" is pinned by /curator pin. Run /curator unpin ${args.name} before deleting it.`)
      }

      if (args.action === 'patch') {
        const current = readText(found.file)
        const matches = current.split(args.old_string).length - 1
        if (matches === 0) throw new Error(`old_string was not found in ${found.file}. Read the skill first and copy an exact substring.`)
        if (matches > 1) throw new Error(`old_string occurs ${matches} times in ${found.file}; choose a longer substring that occurs once.`)
        const next = current.split(args.old_string).join(args.new_string)
        const text = next.endsWith('\n') ? next : next + '\n'
        writeTextAtomic(found.file, text)
        if (entry) {
          entry.patchCount = (entry.patchCount || 0) + 1
          entry.updatedAt = nowIso()
          entry.lastUsedAt = entry.updatedAt
          if (entry.state === 'stale') entry.state = 'active'
        }
        store.saveState(state)
        store.appendAudit({ kind: 'skill', action: 'patch', actor: actorId, origin, target: args.name, scope: found.scope, path: found.file })
        if (entry) scheduleSummary({ name: args.name, scope: found.scope, root: found.root, file: found.file, text })
        const meta = parseFrontmatter(text)
        const bodyMatch = /^---\r?\n[\s\S]*?\r?\n---\r?\n?/.exec(text)
        const body = bodyMatch ? text.slice(bodyMatch[0].length).trim() : text
        const hints = qualityHintsFor({ name: args.name, description: meta.description || '', content: body, roots })
        return withHints(`Patched ${found.scope} skill "${args.name}" (${found.file}).${sizeAdvisory(text)}`, hints)
      }

      if (args.action === 'delete') {
        const directory = path.dirname(found.file)
        fs.rmSync(directory, { recursive: true, force: true })
        if (entry) state.skills = state.skills.filter(item => item !== entry)
        store.saveState(state)
        store.appendAudit({ kind: 'skill', action: 'delete', actor: actorId, origin, target: args.name, scope: found.scope, path: found.file })
        return `Deleted ${found.scope} skill "${args.name}" (${directory}). The catalog updates on the next model step.`
      }

      const target = supportingPath(path.dirname(found.file), args.file_path)
      if (args.action === 'write_file') {
        writeTextAtomic(target, args.content)
        if (entry) {
          entry.patchCount = (entry.patchCount || 0) + 1
          entry.updatedAt = nowIso()
          entry.lastUsedAt = entry.updatedAt
          if (entry.state === 'stale') entry.state = 'active'
        }
        store.saveState(state)
        store.appendAudit({ kind: 'skill', action: 'write_file', actor: actorId, origin, target: args.name, scope: found.scope, path: target })
        return `Wrote ${args.file_path} under skill "${args.name}" (${target}).`
      }

      if (args.action === 'remove_file') {
        if (!fs.existsSync(target)) throw new Error(`File "${args.file_path}" was not found under skill "${args.name}".`)
        fs.rmSync(target, { force: true })
        if (entry) {
          entry.patchCount = (entry.patchCount || 0) + 1
          entry.updatedAt = nowIso()
          entry.lastUsedAt = entry.updatedAt
          if (entry.state === 'stale') entry.state = 'active'
        }
        store.saveState(state)
        store.appendAudit({ kind: 'skill', action: 'remove_file', actor: actorId, origin, target: args.name, scope: found.scope, path: target })
        return `Removed ${args.file_path} from skill "${args.name}".`
      }

      throw new Error(`unsupported skill mutation action: ${args.action}`)
    })
  }

  function recordToolCall(session, event) {
    if (!event.data || event.data.name !== 'skill') return
    let args
    try { args = JSON.parse(event.data.arguments || '{}') } catch { return }
    const name = args && args.name
    if (!isValidSkillName(name)) return
    try {
      const cwd = resolveCwd(runtime.ctx, undefined, session)
      const roots = skillRootsForCwd(cwd, store.env)
      store.updateState(state => {
        const entry = entryForRoot(state, roots.project, name, 'project') || entryForRoot(state, roots.user, name, 'user')
        if (!entry) return
        entry.useCount = (entry.useCount || 0) + 1
        entry.lastUsedAt = nowIso()
        if (entry.state === 'stale') entry.state = 'active'
      })
    } catch (error) {
      console.warn(`[learning-loop] could not record skill usage: ${messageOf(error)}`)
    }
  }

  function tool() {
    return {
      name: 'skill_manage',
      host: 'independent',
      description:
        'Manage reusable procedural skills stored as SKILL.md directory bundles. Actions: list, read, create, patch, delete, write_file, remove_file. '
        + 'list shows the skills visible to this agent (optional query filters by name/description/source, use it before creating to find an existing skill to patch). read returns a skill\'s full text. '
        + 'create appends a new skill under the project skill root (.dsh/skills) by default, or the user skill root (~/.dsh/skills) with scope "user"; supply a kebab-case name, a trigger-first one-line description, and the body as content. '
        + 'patch replaces one exact, unique substring (old_string -> new_string); read before patching. delete removes a skill directory. '
        + 'write_file/remove_file add or remove supporting files under references/, templates/, or scripts/. '
        + 'Only project and user skills can be changed; bundled skills are read-only. Prefer reading and patching an existing skill over creating near-duplicates; create only for a recurring kind of task that no skill covers, and only when the conversation provides evidence (a user correction, a failure you actually fixed, or a wrong/incomplete skill). '
        + 'Skills created for the user are tracked by /curator: pinned skills cannot be deleted, locked skills cannot be changed. '
        + 'Writes from a background review side agent are staged for user approval by default and can be disabled with review.autoWrite. Writes are immediate for the foreground agent and become visible on the next model step.\n\n'
        + SKILL_TOOL_POLICY,
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['list', 'read', 'create', 'patch', 'delete', 'write_file', 'remove_file'], description: 'The operation to perform.' },
          name: { type: 'string', description: 'Skill name in kebab-case (lowercase letters, digits, single hyphens). Required except for list.' },
          query: { type: 'string', description: 'For list: optional case-insensitive filter over skill name, description, and source.' },
          scope: { type: 'string', enum: ['project', 'user'], description: 'Where the skill lives. create defaults to project. patch/delete/write_file/remove_file search project then user when omitted. read/list ignore scope.' },
          description: { type: 'string', description: 'For create: one trigger-first sentence saying what the skill does and when to use it (about 160 characters or fewer).' },
          content: { type: 'string', description: 'For create: the skill body (Markdown, without frontmatter) — "When to use", minimal steps, pitfalls, and a concrete verification step. For write_file: the file text.' },
          old_string: { type: 'string', description: 'For patch: the exact text to replace. It must occur exactly once in SKILL.md.' },
          new_string: { type: 'string', description: 'For patch: the replacement text; may be empty to delete the matched text.' },
          file_path: { type: 'string', description: 'For write_file/remove_file: a path starting with references/, templates/, or scripts/.' },
        },
        required: ['action'],
      },
      output: SKILL_OUTPUT,
      async execute(rawArgs, exec) {
        const args = asRecord(rawArgs)
        const action = requireString(args, 'action')
        const agent = exec.agent
        if (!agent) throw new Error('skill_manage requires a live agent session')
        const cwd = resolveCwd(runtime.ctx, agent)

        if (action === 'list') {
          const query = typeof args.query === 'string' ? args.query.trim() : ''
          let items = await listVisibleSkills(agent)
          if (query) {
            const needle = query.toLowerCase()
            items = items.filter(item => `${item.name || ''} ${item.description || ''} ${item.source || ''}`.toLowerCase().includes(needle))
          }
          if (items.length === 0) return memoryOutput(query ? `No skills match "${query}".` : 'No skills are available.')
          const shown = items.slice(0, 100)
          const lines = shown.map(item => `- ${item.name}: ${item.description || '(no description)'}${item.source ? ` [${item.source}]` : ''}`)
          const more = items.length > shown.length ? `\n… ${items.length - shown.length} more not shown.` : ''
          return memoryOutput(`${query ? `Matching skills (${items.length})` : `Available skills (${items.length})`}:\n${lines.join('\n')}${more}`)
        }

        if (action === 'read') {
          const name = requireSkillName(args)
          if (runtime.consolidationSessions && runtime.consolidationSessions.has(agent.id)) {
            const state = store.loadState()
            const roots = skillRoots(agent)
            if (!entryForRoot(state, roots.user, name, 'user')) {
              throw new Error(`Skill "${name}" is not a tracked user skill; consolidation may only read tracked user skills.`)
            }
          }
          const output = await readSkill(agent, name)
          recordRead(skillRoots(agent), name)
          return memoryOutput(output)
        }

        if (['create', 'patch', 'delete', 'write_file', 'remove_file'].includes(action)) {
          const normalized = normalizeSkillArgs(action, args)
          const consolidating = !!(runtime.consolidationSessions && runtime.consolidationSessions.has(agent.id))
          if (consolidating) {
            if (action === 'create') throw new Error('Skill consolidation may only patch or delete tracked user skills; creating skills is disabled.')
            const state = store.loadState()
            const roots = skillRoots(agent)
            const entry = entryForRoot(state, roots.user, normalized.name, 'user')
            if (!entry) throw new Error(`Skill "${normalized.name}" is not a tracked user skill; consolidation may only change tracked user skills.`)
            if (entry.pinned || entry.locked) throw new Error(`Skill "${normalized.name}" is protected (pinned or locked) and cannot be changed by consolidation.`)
            normalized.scope = 'user'
          }
          const gate = runtime.gate
          if (!gate) throw new Error('learning-loop write gate is unavailable')
          const outcome = gate.mutate({
            kind: 'skill',
            args: normalized,
            cwd,
            agentId: agent.id,
            summary: summarizeSkillMutation(normalized),
            ...(consolidating ? { restriction: 'managed-user' } : {}),
          })
          return memoryOutput(outcome.message)
        }

        throw new Error('action must be one of list, read, create, patch, delete, write_file, remove_file')
      },
    }
  }

  return {
    tool,
    applyMutation,
    normalizeSkillArgs,
    recordToolCall,
    readSkill,
    listVisibleSkills,
    skillRoots,
    activeRootsForCwd,
    resolveExistingSkill,
    entryForRoot,
    summarizeSkillMutation,
  }
}
