/**
 * Advisory skill-authoring checks. These never block a write; they surface
 * concrete hints in the write result so the model can repair its own skill on
 * the next step (evidence-gated, trigger-first, verification-first).
 */

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'your', 'you', 'are', 'can', 'will', 'not',
  'but', 'all', 'any', 'its', 'has', 'have', 'how', 'why', 'what', 'does', 'doing', 'use', 'used', 'using',
  'when', 'skill', 'whenever', 'about', 'then', 'than', 'them', 'they', 'their', 'there', 'here', 'also',
  'a', 'an', 'to', 'of', 'in', 'on', 'or', 'is', 'be', 'by', 'it', 'as', 'at', 'if',
])

function tokenSet(text) {
  const lower = String(text || '').toLowerCase()
  const tokens = new Set()
  for (const match of lower.matchAll(/[a-z0-9]{3,}/g)) {
    const token = match[0]
    if (!STOP_WORDS.has(token)) tokens.add(token)
  }
  for (const run of lower.match(/[\u3400-\u9fff]+/g) || []) {
    if (run.length === 1) tokens.add(run)
    else for (let index = 0; index < run.length - 1; index++) tokens.add(run.slice(index, index + 2))
  }
  return tokens
}

function similarity(left, right) {
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const token of left) if (right.has(token)) shared += 1
  return shared / (left.size + right.size - shared)
}

/**
 * @param {{ name: string, description: string, content: string, existing?: Array<{ name: string, description: string }> }} input
 * @returns {string[]} advisory hints, most important first
 */
export function buildSkillQualityHints({ name, description, content, existing = [] }) {
  const hints = []
  const cleanDescription = String(description || '').replace(/\s+/g, ' ').trim()
  const body = String(content || '')

  if (cleanDescription.length > 160) {
    hints.push(`Description is ${cleanDescription.length} characters; keep it to one short, trigger-first sentence (about 160 characters or fewer) so the skill index shows all of it.`)
  }
  if (cleanDescription && !/(use when|use this|used when|when |for |helps|enables|guides|handles|使用|用于|适用|当|帮助|指导|处理)/i.test(cleanDescription)) {
    hints.push('Start the description with what the skill does and when to use it (for example "Use when ...").')
  }
  if (!/(^|\n)#{1,6}\s+/.test(body)) {
    hints.push('Add short Markdown headings (When to use / Steps / Pitfalls / Verification) so the skill is easy to scan.')
  } else if (!/(when to use|when to|use when|何时使用|适用场景|什么时候用)/i.test(body)) {
    hints.push('Add a short "When to use" section near the top so a future session can decide whether to load the skill.')
  }
  if (!/(verif|check|test|validate|confirm|assert|验证|检查|测试|确认|核对)/i.test(body)) {
    hints.push('Add a concrete verification or check step so a future run can tell whether the task succeeded.')
  }
  if (/\b20\d{2}[-/]\d{1,2}[-/]\d{1,2}\b/.test(body) || /\b(?:ticket|issue)\s*#?\d+\b/i.test(body)) {
    hints.push('Write lessons, not logs: drop dates, ticket numbers and incident narratives; keep the rule and the condition it applies to.')
  }
  if (body.length > 12000) {
    hints.push(`The body is ${body.length} characters; keep SKILL.md lean and move rarely needed depth into references/.`)
  }

  const mine = tokenSet(cleanDescription)
  if (mine.size >= 2) {
    const similar = (Array.isArray(existing) ? existing : [])
      .filter(item => item && typeof item.name === 'string' && item.name !== name && typeof item.description === 'string' && item.description.trim())
      .map(item => ({ name: item.name, score: similarity(mine, tokenSet(item.description)) }))
      .filter(item => item.score >= 0.6)
      .sort((left, right) => right.score - left.score)
      .slice(0, 3)
    if (similar.length > 0) {
      hints.push(`Similar existing skill${similar.length > 1 ? 's' : ''}: ${similar.map(item => `"${item.name}"`).join(', ')}. Consider reading and patching that skill instead of creating a near-duplicate.`)
    }
  }
  return hints
}
