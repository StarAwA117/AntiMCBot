#!/usr/bin/env node
'use strict'
/**
 * Dependency audit, with a line drawn where we can actually act.
 *
 * `npm audit` reports the whole tree, and almost all of it arrives through `bedrock-protocol` →
 * `prismarine-auth` → `axios`/`uuid`, or through `raknet-native`'s build tooling. Those cannot be
 * fixed from this repository, and a check that fails forever is a check someone turns off.
 *
 * So: a vulnerability in something **we** depend on directly fails the job. Anything deeper is
 * printed with the path that leads to it, so it is visible without being a false alarm.
 */
const { execFileSync } = require('node:child_process')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const pkg = require(path.join(root, 'package.json'))
const direct = new Set(Object.keys(pkg.dependencies ?? {}))

function audit () {
  try {
    const output = execFileSync('npm', ['audit', '--omit=dev', '--json'], {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    })
    return JSON.parse(output)
  } catch (failure) {
    // npm exits non-zero when it has findings, but still prints the report on stdout.
    try {
      return JSON.parse(failure.stdout ?? '{}')
    } catch {
      console.error(`dep-audit: npm audit did not return JSON: ${String(failure.message).split('\n')[0]}`)
      process.exit(1)
    }
  }
}

const report = audit()
const vulnerabilities = report.vulnerabilities ?? {}
const names = Object.keys(vulnerabilities)

if (names.length === 0) {
  console.log('dep-audit: clean')
  process.exit(0)
}

const severityRank = { info: 0, low: 1, moderate: 2, high: 3, critical: 4 }
/**
 * A direct dependency is only "ours" when its own advisory is about it, not when it merely carries
 * a child's: `bedrock-nethernet-client` is listed as vulnerable purely because `bedrock-protocol`
 * is, and that is the inherited case wearing a direct name.
 */
const ours = names.filter(name => {
  if (!direct.has(name)) return false
  const via = vulnerabilities[name].via ?? []
  return via.some(item => typeof item !== 'string')
})
const inherited = names.filter(name => !direct.has(name))

for (const name of inherited) {
  const entry = vulnerabilities[name]
  const via = (entry.via ?? []).map(item => (typeof item === 'string' ? item : item.title)).filter(Boolean)
  console.log(`dep-audit: inherited: ${name} (${entry.severity})${via.length ? ` — ${via[0]}` : ''}`)
}

if (inherited.length > 0) {
  console.log(`dep-audit: ${inherited.length} finding(s) come from dependencies we do not control ` +
    '(bedrock-protocol, prismarine-auth, raknet-native). Track them upstream.')
}

if (ours.length === 0) {
  console.log('dep-audit: none of them are in a direct dependency')
  process.exit(0)
}

for (const name of ours) {
  const entry = vulnerabilities[name]
  console.error(`dep-audit: direct: ${name} (${entry.severity}) — range ${entry.range}`)
}
const worst = Math.max(...ours.map(name => severityRank[vulnerabilities[name].severity] ?? 0))
console.error(`dep-audit: ${ours.length} direct finding(s), worst severity ${Object.keys(severityRank)[worst]}`)
process.exit(worst >= severityRank.moderate ? 1 : 0)