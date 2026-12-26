#!/usr/bin/env node
'use strict'
/**
 * AntiMCBot — join a Minecraft Bedrock room as a player, ask the host for OP every 5 seconds,
 * and once granted, kick any account that sends an external anonymous `/me` message.
 *
 *   npm start
 *   node main
 *
 * Flow: sign in and cache the Minecraft token in credentials.json -> ask for the host gamertag
 * with readline -> join -> run AntiBot.
 */
const path = require('node:path')
const readline = require('node:readline/promises')
const { createAuthflow } = require('bedrock-nethernet-client/src/auth')
const { createClient } = require('bedrock-nethernet-client')
const { XboxClient } = require('prismarine-xbox-services')
const { AntiBot } = require('./lib/antibot')

const VERSION = process.env.MC_VERSION ?? '1.26.70'
const CREDENTIALS = process.env.ANTIBOT_CREDENTIALS
  ? path.resolve(process.env.ANTIBOT_CREDENTIALS)
  : path.join(__dirname, 'credentials.json')
const TITLE = { titleId: '896928775', scid: '4fc10100-5f7a-4470-899b-280835760c07', templateName: 'MinecraftLobby' }

const consoleLog = line => console.log(`< ${String(line).replace(/§./g, '')}`)

async function askHost () {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
  try {
    for (;;) {
      const answer = (await rl.question('Host gamertag: ')).trim().replace(/^"|"$/g, '')
      if (answer.length > 0) return answer
      console.log('A gamertag is required.')
    }
  } finally {
    rl.close()
  }
}

async function gamertagOf (xbox, xuid) {
  const response = await xbox.request('GET',
    `https://profile.xboxlive.com/users/xuid(${xuid})/profile/settings?settings=Gamertag,GameDisplayName`,
    { contractVersion: '2' })
  const settings = Object.fromEntries((response.profileUsers?.[0]?.settings ?? []).map(v => [v.id, v.value]))
  return settings.Gamertag ?? settings.GameDisplayName ?? null
}

async function main () {
  consoleLog('AntiBot | Signing in to Xbox Live...')
  const authflow = createAuthflow({
    credentials: CREDENTIALS,
    onMsaCode: info => consoleLog(`AntiBot | Sign in at ${info.verification_uri} with code ${info.user_code}`)
  })

  // Acquire/cache the Minecraft services token before asking which room to join.
  try {
    await authflow.getMinecraftBedrockServicesToken({ version: VERSION })
    consoleLog('AntiBot | Minecraft token ready.')
  } catch (failure) {
    console.error(`AntiBot | Sign-in failed: ${failure.message}`)
    process.exitCode = 1
    return
  }

  const hostName = await askHost()
  const xbox = new XboxClient(authflow, TITLE)

  let client
  try {
    client = createClient({
      hostName,
      credentials: CREDENTIALS,
      version: VERSION,
      autoInitPlayer: false,
      authflow
    })
  } catch (failure) {
    console.error(`AntiBot | Cannot join "${hostName}": ${failure.message}`)
    process.exitCode = 1
    return
  }

  const antibot = new AntiBot({
    client,
    gamertagOf: xuid => gamertagOf(xbox, xuid),
    log: consoleLog
  })
  antibot.attach()

  // Own xuid is known from the profile/session; fetch it up front too so the first echoed /me is
  // never mistaken for a stranger.
  xbox.getProfile('me').then(profile => {
    antibot.setSelfXuid(profile?.xuid)
  }).catch(() => {})
  client.on('session', profile => antibot.setSelfXuid(profile?.xuid))

  let joined = false
  let failed = false
  client.on('start_game', () => {
    if (joined) return
    joined = true
    consoleLog(`AntiBot | Joined the room of "${hostName}".`)
  })
  client.on('error', error => {
    failed = true
    console.error(`AntiBot | Error: ${error?.message ?? error}`)
    antibot.stop()
    if (!joined) process.exitCode = 1
    try { client.close('error') } catch { /* already closed */ }
  })
  client.on('close', () => {
    antibot.stop()
    if (!joined && !failed) {
      console.error(`AntiBot | The room closed before the world arrived.`)
      process.exitCode = 1
    }
  })
  const shutdown = () => {
    antibot.stop()
    try { client.close('shutdown') } catch { /* already closed */ }
    setTimeout(() => process.exit(process.exitCode ?? 0), 150)
  }
  process.on('SIGINT', shutdown)
  process.on('SIGTERM', shutdown)
}

main().catch(failure => {
  console.error(`AntiBot | ${failure?.message ?? failure}`)
  process.exitCode = 1
})
