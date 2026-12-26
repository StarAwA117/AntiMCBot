#!/usr/bin/env node
'use strict'
/**
 * Repository audit, run by CI and by `npm run audit`.
 *
 *   secrets  a token, API key, absolute home path, or xuid in source
 *   configs  a real credentials file committed
 *   deps     a dependency required but not declared, or declared and unused
 */
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const findings = []
const report = (kind, message) => findings.push({ kind, message })

function walk (dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'logs') continue
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(full, files)
    else files.push(full)
  }
  return files
}
const relative = file => path.relative(root, file)
function trackedFiles () {
  try {
    const output = require('node:child_process')
      .execSync('git ls-files -z', { cwd: root, encoding: 'buffer', stdio: ['ignore', 'pipe', 'ignore'] })
    return new Set(output.toString('utf8').split('\0').filter(Boolean).map(file => path.join(root, file)))
  } catch {
    return null
  }
}
const tracked = trackedFiles()
const text = file => {
  try { return fs.readFileSync(file, 'utf8') } catch { return '' }
}

const TOKEN = /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/
const PRIVATE_PATH = /\/(?:home|data\/data|Users)\/[A-Za-z0-9._-]+\//
const XUID = /\b\d{16}\b/
const API_KEY = /\bsk-[A-Za-z0-9]{20,}/
const inspected = tracked ?? new Set(walk(root))

for (const file of inspected) {
  if (!/\.(js|json|md|yml|yaml|ts)$/.test(file)) continue
  const body = text(file)
  const where = relative(file)
  if (TOKEN.test(body)) report('secrets', `${where}: looks like a JWT`)
  if (API_KEY.test(body)) report('secrets', `${where}: looks like an API key`)
  if (PRIVATE_PATH.test(body)) report('secrets', `${where}: contains an absolute home path`)
  if (XUID.test(body) && !where.startsWith('test')) report('secrets', `${where}: contains a 16-digit xuid-like value`)
}

if (tracked === null) {
  console.log('audit: not a git checkout — skipping the committed-credentials check')
} else {
  for (const file of tracked) {
    if (/^credentials.*\.json$/i.test(path.basename(file)) || /^credentials\.json$/i.test(file)) {
      report('configs', `${relative(file)}: credentials are committed — they never belong in the repo`)
    }
  }
}

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
const declared = new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.devDependencies ?? {})])
const used = new Set()
for (const file of walk(root)) {
  if (!file.endsWith('.js')) continue
  for (const match of text(file).matchAll(/(?<![.\w])require\(['"]([^'"]+)['"]\)/g)) {
    const specifier = match[1]
    if (/^[.#/~]|^node:/.test(specifier)) continue
    if (!/^[@A-Za-z0-9]/.test(specifier)) continue
    used.add(specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/'))
  }
}
for (const name of used) {
  if (!declared.has(name)) report('deps', `"${name}" is required but not declared in package.json`)
}
for (const name of declared) {
  if (!used.has(name)) report('deps', `"${name}" is declared but never required`)
}

if (findings.length === 0) {
  console.log(`audit: clean (${inspected.size} files inspected${tracked ? '' : ', plus everything on disk: not a git checkout'})`)
  process.exit(0)
}
for (const { kind, message } of findings) console.error(`audit: ${kind}: ${message}`)
console.error(`\naudit: ${findings.length} finding(s)`)
process.exit(1)
