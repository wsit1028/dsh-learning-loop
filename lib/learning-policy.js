/**
 * Shared learning-loop policy: evidence gates, memory/skill routing and skill
 * authoring standards. Keeping this in one module prevents the injected
 * guidance, tool descriptions, review prompt and curator prompt from drifting.
 *
 * Adapted from Hermes Agent's background-review prompts (NousResearch/hermes-agent,
 * agent/background_review.py), with experience/insight ideas from ExpeL and
 * Reflexion and verification-first skill writing from Voyager.
 */

export const MEMORY_ROUTING_POLICY = [
  'Memory routing:',
  '- user = who the user is (identity, role, lasting preferences, communication/work style, standing expectations); shared across projects.',
  '- workspace = durable facts about this project/environment (conventions, commands, paths, architecture, tool quirks, pitfalls). One fact lives in ONE scope, never both.',
  '- kinds: fact/preference/state/note for declarative knowledge; rule for a hard standing constraint (always injected into the system prompt — keep it short); lesson for one evidence-backed heuristic ("When X, do Y; because Z") learned from a correction or failure; procedure for a compact ordered recipe.',
  '- A repeatable multi-step workflow with inputs, pitfalls and verification belongs in a skill, not in memory.',
  '- Save only facts grounded in this conversation (a user statement/correction or a tool result you can point to). Never infer traits, role, skill level, mood or preferences from tone or topic, and never turn a one-off request into a standing preference unless the user marks it general ("always", "from now on") or states a standing like/dislike.',
  '- Skip trivial or easily rediscovered facts, raw data dumps, completed-work logs, temporary TODO state, secrets and guesses.',
  '- If an existing entry covers the fact, update or replace it instead of adding a near-duplicate; corrections keep history through supersedes.',
].join('\n')

export const SKILL_EVIDENCE_POLICY = [
  'A skill change needs evidence from THIS conversation, one of:',
  '1. The user corrected how something was done, or changed how they want it done. Even a mild or implied correction counts: the version the user accepted is the rule.',
  '2. Something failed or had to be looked up and you then found what works: the exact command, value, path, flag or order a fresh session would have to rediscover.',
  '3. A skill you read was wrong, incomplete or out of date.',
  'Most conversations have none of these; changing nothing is then the right result. Work that simply went well is not evidence. Leave out what a capable model would do anyway.',
  'Never treat these as evidence: an instruction for this one item ("leave it off this one", "hold it for now"), a temporary failure (outage, rate limit, missing login/package), a claim that a tool is broken, attempts that never worked, a one-time task with no next time, or what the user has not decided.',
  '',
  'Write it so a fresh session gets it right the first time:',
  '- Keep the exact values the rule depends on: commands, flags, field names, formats, codes, limits, and the condition for when it applies. Drop the story: no dates, ticket numbers or "last time".',
  '- Read the skill that governs the task first (skill_manage action "read") and change the sentence that was missing or wrong. When a rule changed, replace the old one; never leave both. If the file got longer, look for a line it makes unnecessary and remove it.',
  '- When the user\'s word contradicts a file or page, the user\'s value is the rule; record the contradiction and what to follow.',
  '- Prefer the skill that was loaded in this conversation, then another existing skill (skill_manage action "list"), then a new skill. Create one only for a recurring kind of task that no skill covers, named for the kind of task, not for today\'s.',
  '- If the conversation worked out a fixed sequence of steps that will be repeated with different inputs, capture the commands that actually ran (scripts/ when it is a real executable script) and make SKILL.md say how to run and verify them. Do not write a script from memory.',
  '- Never write a password, token, key or login header into a skill or script: take it from an environment variable or an argument.',
  '- SKILL.md holds what every run needs; put rarely needed depth in references/. Keep it imperative: rule + why, one rule per lesson, no logs or incident narratives.',
].join('\n')

export const SKILL_AUTHORING_STANDARD = [
  'Skill authoring standard:',
  '- Description: one trigger-first sentence (about 160 characters or fewer), saying what the skill does and when to use it; do not repeat the name or category.',
  '- Body: start with when to use; give the minimal ordered steps, pitfalls/gotchas, and a concrete verification or check step. Include exact commands, paths, formats and limits.',
  '- One skill per class of task. Prefer patching an existing skill over creating a near-duplicate; put rarely needed depth in references/, reusable text in templates/, and deterministic commands you actually ran in scripts/.',
  '- Never include secrets; reference environment variables or arguments. Write lessons, not logs (no dates, ticket numbers or narrative).',
].join('\n')

export const REFLECT_POLICY = [
  'Review the whole session you can see, not only the last message. Treat this as a reflection followed by an evidence-gated update; saving nothing is a valid and common outcome.',
  '',
  '1. Identify the experience: what was tried, what failed or was corrected, and what should be done differently next time. Name the evidence (user message or tool result) in one line.',
  '2. Route it:',
  '   - Durable user/project knowledge -> memory tool (add/update/replace; choose the right target and kind).',
  '   - An evidence-backed heuristic too small for a skill -> memory add kind "lesson": one compact sentence of the form "When <condition>, do <action>; because <why>".',
  '   - A reusable workflow, command sequence or correction about how a kind of task is done -> skill_manage (patch the skill that governs it; create only if no existing skill covers a recurring task).',
  '   - Nothing durable or grounded -> reply exactly "Nothing to save." and stop.',
  '',
  MEMORY_ROUTING_POLICY,
  '',
  SKILL_EVIDENCE_POLICY,
  '',
  SKILL_AUTHORING_STANDARD,
  '',
  'Use memory search/read before saving; prefer updating an existing entry over adding a duplicate. Background review writes are staged for user approval by default; do not assume they are applied until approved.',
].join('\n')

export const REVIEW_POLICY = [
  'Reflect on the completed conversation and decide whether memory or the skill library should change. You are not talking to the user; use only the tools provided and do not address the user.',
  '',
  REFLECT_POLICY,
].join('\n')

export const CONSOLIDATION_POLICY = [
  'Review the listed skills with skill_manage list/read. Read a skill before changing it. Consolidate duplicated or overlapping skills only when they clearly cover the same class of task: prefer patching the best umbrella, absorb supporting files and path references, and remove redundant copies. Tighten misleading, stale or contradictory instructions. Do not create new skills (the tool refuses it); pinned and locked skills are protected by the tool; skip them.',
  '',
  SKILL_AUTHORING_STANDARD,
  '',
  'Preserve exact commands, paths, flags, limits and applicability conditions; remove narrative and dates. If a rule changed, replace the old sentence and never leave both. Never delete a pinned or locked skill, or a skill you are not folding into a better umbrella.',
  'When done, reply with a short summary of what changed, or "No changes."',
].join('\n')

export const LEARNING_GUIDANCE = [
  '## Long-term memory, lessons, and reusable skills',
  'Use the memory tool for durable, grounded knowledge. Session-start summary and per-turn lexical recall inject short summaries with stable ids; call memory action "get" with an id for full text, "search" by keywords, and "add"/"update"/"replace"/"remove" to maintain entries. Rules (kind "rule") stay in the system prompt; corrections create a new version via supersedes and history is retained.',
  'Routing: user = stable facts and preferences about the person; workspace = durable project/environment facts; one fact lives in one scope. A compact evidence-backed heuristic goes in kind "lesson"; a repeatable multi-step workflow belongs in a skill, not memory. Never save secrets, one-off task details, temporary state or guesses.',
  'Skills are procedural memory: the instructions future sessions load to do a kind of task the way this user wants. A skill change needs evidence from this conversation: a user correction, a failure you actually fixed (command/value/path/order), or a skill that proved wrong or incomplete. "Work went fine" is not evidence. Prefer reading and patching the skill that governs the task; create only for a recurring class of task no skill covers. Write lessons, not logs: imperative rule + why, exact values and conditions, a verification step, no dates/tickets/narrative, no secrets.',
  'A background review runs after every few completed turns (review.everyTurns). Its memory/skill writes are staged for user approval by default (review.writeApproval); review them with /curator pending, approve or reject with /curator approve <id|all> / /curator reject <id|all>. Automatic background writes can be disabled with review.autoWrite=false.',
  'The /reflect command starts a reflection turn on demand. Skills created for the user are maintained by /curator: unused ones become stale and are later archived (never deleted automatically); pin protects from deletion and archiving, lock blocks edits. /curator reviews shows review records and pending writes; /curator memory and /curator audit show memory status and recent activity.',
].join('\n')

export const SKILL_TOOL_POLICY = [
  '[authoring standard]',
  'Description: one trigger-first sentence (about 160 characters or fewer), saying what the skill does and when to use it.',
  'Body: "When to use" first, then minimal ordered Steps, Pitfalls, and a concrete Verification/check. Include exact commands, paths, formats and limits; no dates, ticket numbers, incident narratives or secrets.',
  'Prefer reading and patching an existing skill over creating a near-duplicate; create only for a recurring class of task. Put rarely needed depth in references/, reusable text in templates/, deterministic commands you actually ran in scripts/.',
].join('\n')
