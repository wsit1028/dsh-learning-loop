#!/usr/bin/env node
/**
 * Release checks that do not need any dependency:
 *  - manifest, export targets, package files and locale metadata
 *  - bundle patch and Client module identity match the package name
 *  - syntax-check every shipped source module and test script
 *
 * Runs on Node.js 20+ and is the body of `npm run check`.
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const failures = []
let checks = 0

const pass = () => { checks += 1 }
const check = (condition, message) => {
  pass()
  if (!condition) failures.push(message)
}
const readText = relative => fs.readFileSync(path.join(root, relative), 'utf8')
const readJson = relative => JSON.parse(readText(relative))
const exists = relative => fs.existsSync(path.join(root, relative))

function collectJavaScript(relativeDir) {
  const absolute = path.join(root, relativeDir)
  if (!fs.existsSync(absolute)) return []
  const found = []
  for (const entry of fs.readdirSync(absolute, { withFileTypes: true })) {
    const relative = path.posix.join(relativeDir, entry.name)
    if (entry.isDirectory()) found.push(...collectJavaScript(relative))
    else if (/\.(?:js|mjs|cjs)$/.test(entry.name)) found.push(relative)
  }
  return found.sort()
}

let pkg
try {
  pkg = readJson('package.json')
  pass()
} catch (error) {
  console.error(`[FAIL] package.json: ${error.message}`)
  process.exit(1)
}

// ---------------------------------------------------------------- manifest
check(/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(String(pkg.name || '')), 'package.json name must be an unscoped package name or @scope/name')
check(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(String(pkg.version || '')), 'package.json version must be SemVer')
check(pkg.type === 'module', 'package.json type must be "module"')
check(pkg.license === 'MIT', 'package.json license must be MIT')
check(typeof pkg.description === 'string' && pkg.description.trim().length > 20, 'package.json description is missing or too short')
check(typeof pkg.engines?.node === 'string' && pkg.engines.node.length > 0, 'package.json engines.node is missing')
check(typeof pkg.engines?.dsh === 'string' && pkg.engines.dsh.length > 0, 'package.json engines.dsh is missing')
check(pkg.repository?.url === 'git+https://github.com/wsit1028/dsh-learning-loop.git', 'package.json repository.url does not match the public repository')
check(typeof pkg.homepage === 'string' && pkg.homepage.includes('github.com/wsit1028/dsh-learning-loop'), 'package.json homepage does not point at the public repository')
check(typeof pkg.bugs?.url === 'string' && pkg.bugs.url.endsWith('/issues'), 'package.json bugs.url is missing')
check(pkg.dsh?.bundle?.patch === './cordis.patch.yml', 'package.json dsh.bundle.patch must point at ./cordis.patch.yml')
check(pkg.dsh?.client?.platform === 'web', 'package.json dsh.client.platform must be "web"')
check(typeof pkg.scripts?.check === 'string' && typeof pkg.scripts?.test === 'string' && typeof pkg.scripts?.verify === 'string', 'package.json must define check, test and verify scripts')
check(pkg.scripts?.prepublishOnly === 'npm run verify', 'package.json prepublishOnly must run npm run verify')

// ---------------------------------------------------------- required files
const requiredFiles = [
  'index.js',
  'client.js',
  'cordis.patch.yml',
  'icon.svg',
  'LICENSE',
  'README.md',
  'README.zh.md',
  'CHANGELOG.md',
  'SECURITY.md',
  'CONTRIBUTING.md',
  'locale/en.json',
  'locale/zh.json',
  'docs/DETAIL.md',
  'docs/DETAIL.zh.md',
  'docs/PHASE4.md',
  'docs/HERMES-FUSION.md',
  'docs/preview.svg',
  'scripts/check.mjs',
  'tests/learning-loop.test.mjs',
  '.github/workflows/ci.yml',
]
for (const file of requiredFiles) check(exists(file), `missing required file: ${file}`)

// ----------------------------------------------------------------- exports
const exportsField = pkg.exports
check(exportsField && typeof exportsField === 'object' && typeof exportsField['.'] === 'string', 'package.json exports["."] is missing')
for (const [key, target] of Object.entries(exportsField || {})) {
  if (typeof target !== 'string') {
    failures.push(`exports["${key}"] must map to a file path`)
    pass()
    continue
  }
  check(target.startsWith('./'), `exports["${key}"] must be relative (./...)`)
  if (target.includes('*')) {
    const directory = path.posix.dirname(target)
    check(fs.existsSync(path.join(root, directory)) && fs.readdirSync(path.join(root, directory)).length > 0, `exports["${key}"] wildcard target has no files: ${target}`)
  } else {
    check(exists(target), `exports["${key}"] target does not exist: ${target}`)
  }
}

// ------------------------------------------------------------ package files
const listedFiles = Array.isArray(pkg.files) ? pkg.files : []
check(listedFiles.length > 0, 'package.json files[] is empty')
for (const entry of listedFiles) {
  if (entry.includes('*')) {
    const directory = path.posix.dirname(entry)
    check(fs.existsSync(path.join(root, directory)), `package.json files[] wildcard has no directory: ${entry}`)
  } else {
    check(exists(entry), `package.json files[] entry does not exist: ${entry}`)
  }
}
for (const shipped of ['index.js', 'client.js', 'lib', 'cordis.patch.yml', 'locale/*.json', 'docs', 'icon.svg', 'README.md', 'README.zh.md', 'CHANGELOG.md', 'SECURITY.md', 'CONTRIBUTING.md', 'LICENSE']) {
  check(listedFiles.includes(shipped), `package.json files[] must include ${shipped}`)
}

// ---------------------------------------------------------------- locales
for (const localeFile of ['locale/en.json', 'locale/zh.json']) {
  try {
    const localeDoc = readJson(localeFile)
    pass()
    check(typeof localeDoc.meta?.title === 'string' && localeDoc.meta.title.trim().length > 0, `${localeFile} is missing meta.title`)
    check(typeof localeDoc.meta?.description === 'string' && localeDoc.meta.description.trim().length > 0, `${localeFile} is missing meta.description`)
    check(typeof localeDoc.meta?.detail === 'string' && exists(localeDoc.meta.detail), `${localeFile} meta.detail does not point at a packaged file`)
  } catch (error) {
    check(false, `${localeFile} is not valid JSON: ${error.message}`)
  }
}

// --------------------------------------------------------- identity wiring
const patch = readText('cordis.patch.yml')
const escapedName = String(pkg.name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
check(/^\s*-\s+id:\s*learning-loop\s*$/m.test(patch), 'cordis.patch.yml is missing the learning-loop row')
check(new RegExp(`^\\s*name:\\s*['"]?${escapedName}['"]?\\s*$`, 'm').test(patch), 'cordis.patch.yml row name must match package.json name')

const clientSource = readText('client.js')
const clientId = /window\.__ModuleLoader__\.load\(\{\s*id:\s*['"]([^'"]+)['"]/.exec(clientSource)?.[1]
check(clientId === pkg.name, `client.js module id must match package.json name (found ${clientId || 'none'}, expected ${pkg.name})`)

// ------------------------------------------------------------ JS syntax
const sources = ['index.js', 'client.js', ...collectJavaScript('lib'), ...collectJavaScript('scripts'), ...collectJavaScript('tests')]
for (const source of sources) {
  const result = spawnSync(process.execPath, ['--check', path.join(root, source)], { encoding: 'utf8', windowsHide: true })
  pass()
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || `exit ${result.status}`).trim().split(/\r?\n/).slice(0, 6).join(' | ')
    failures.push(`syntax check failed: ${source}: ${detail}`)
  }
}

if (failures.length > 0) {
  console.error(`\n${failures.length} release check(s) failed:`)
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}

console.log(`Release checks passed: ${checks} checks, ${sources.length} JavaScript files syntax-checked.`)
