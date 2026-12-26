'use strict'
/**
 * AntiBot core.
 *
 * Lifecycle:
 *   1. After `start_game`, wait for `update_abilities` + `available_commands` (1.26.70 sends both
 *      within ~1s). If the bot can run `kick`, announce `AntiBot is running` (§a).
 *   2. Otherwise send the `/me` OP request notice every 5 seconds (§c) until OP is granted.
 *   3. While the bot has OP, any external anonymous `/me` text packet that is not from this bot
 *      and not a normal player's own `/me` gets `kick`ed and announced (§b).
 */
const { randomUUID } = require('node:crypto')
const { PermissionState } = require('./permissions')
const { classifyText, isAnonymousShape } = require('./detect')
const { messages } = require('./messages')

const OP_REQUEST_MS = 5000
const PERMISSION_FALLBACK_MS = 2500

function oneLine (value) {
  return String(value ?? '').replace(/\r?\n/g, ' | ')
}

class AntiBot {
  /**
   * @param {{ client: object, gamertagOf?: (xuid: string) => Promise<string|null>,
   *          log?: (line: string) => void, intervalMs?: number, fallbackMs?: number,
   *          permissionState?: PermissionState }} options
   */
  constructor (options) {
    this.client = options.client
    this.gamertagOf = options.gamertagOf ?? (async () => null)
    this.log = options.log ?? (() => {})
    this.intervalMs = options.intervalMs ?? OP_REQUEST_MS
    this.fallbackMs = options.fallbackMs ?? PERMISSION_FALLBACK_MS
    this.permissions = options.permissionState ?? new PermissionState()

    this.selfXuids = new Set()
    this.players = new Map() // xuid -> username from player_list
    this.gamertags = new Map()
    this.kickedAt = new Map()

    this.joined = false
    this.hasOp = false
    this.requestTimer = null
    this.fallbackTimer = null
    this.stopped = false
  }

  /** Register all packet handlers on the client. */
  attach () {
    const client = this.client
    if (client.profile?.xuid) this.selfXuids.add(String(client.profile.xuid))
    client.on('session', profile => {
      if (profile?.xuid) this.selfXuids.add(String(profile.xuid))
    })
    client.on('start_game', params => {
      this.permissions.onStartGame(params)
      this.joined = true
      this.#evaluatePermission()
      clearTimeout(this.fallbackTimer)
      this.fallbackTimer = setTimeout(() => {
        if (!this.stopped && !this.permissions.known) this.#startRequestingOp()
      }, this.fallbackMs)
      this.fallbackTimer.unref?.()
    })
    client.on('update_abilities', params => {
      this.permissions.onUpdateAbilities(params)
      this.#evaluatePermission()
    })
    client.on('available_commands', params => {
      this.permissions.onAvailableCommands(params)
      this.#evaluatePermission()
    })
    client.on('player_list', params => this.#learnPlayers(params))
    client.on('text', params => {
      this.onText(params).catch(failure => this.log(`text handler failed: ${failure.message}`))
    })
    return this
  }

  setSelfXuid (xuid) {
    if (xuid != null && String(xuid) !== '' && String(xuid) !== '0') this.selfXuids.add(String(xuid))
  }

  stop () {
    this.stopped = true
    clearInterval(this.requestTimer)
    clearTimeout(this.fallbackTimer)
    this.requestTimer = null
    this.fallbackTimer = null
  }

  // ------------------------------------------------------------------ permission / OP loop

  #evaluatePermission () {
    if (this.stopped || !this.joined) return
    if (!this.permissions.known) return
    const check = this.permissions.canRun('kick')
    const op = check.ok === true
    if (op === this.hasOp) {
      if (!op && !this.requestTimer) this.#startRequestingOp()
      return
    }
    this.hasOp = op
    if (op) {
      this.#stopRequestingOp()
      this.#announce(messages.running)
    } else {
      this.#startRequestingOp()
    }
  }

  #startRequestingOp () {
    if (this.stopped || this.requestTimer) return
    this.#sendMe(messages.requestOp)
    this.requestTimer = setInterval(() => this.#sendMe(messages.requestOp), this.intervalMs)
    this.requestTimer.unref?.()
  }

  #stopRequestingOp () {
    clearInterval(this.requestTimer)
    this.requestTimer = null
  }

  // ------------------------------------------------------------------ incoming packets

  #learnPlayers (params) {
    const records = params?.records?.records ?? params?.records ?? []
    for (const record of Array.isArray(records) ? records : []) {
      const name = record?.username
      const xuid = record?.xbox_user_id != null ? String(record.xbox_user_id) : null
      if (!name || !xuid || xuid === '0') continue
      if (record.type === 'remove') this.players.delete(xuid)
      else this.players.set(xuid, name)
    }
  }

  async #gamertag (xuid) {
    if (this.players.has(xuid)) return this.players.get(xuid)
    if (this.gamertags.has(xuid)) return this.gamertags.get(xuid)
    try {
      const name = await this.gamertagOf(xuid)
      if (name) this.gamertags.set(xuid, name)
      return name ?? null
    } catch (failure) {
      this.log(`gamertag lookup failed for ${xuid}: ${failure.message}`)
      return null
    }
  }

  /**
   * Classify and (when it is a confirmed external anonymous message) kick the sender.
   * @param {object} params decoded `text` packet
   */
  async onText (params) {
    if (!this.hasOp) return null
    if (!this.permissions.canRun('kick').ok) return null
    if (!isAnonymousShape(params)) return null

    const xuid = String(params.xuid)
    if (this.selfXuids.has(xuid)) return { kind: 'own', xuid }

    const gamertag = await this.#gamertag(xuid)
    const result = classifyText(params, { selfXuids: this.selfXuids, gamertag })
    if (result.kind !== 'resolved-anonymous') {
      if (result.kind === 'unresolved') this.log(`anonymous packet from unresolved xuid ${xuid}`)
      return result
    }

    const lastKick = this.kickedAt.get(xuid) ?? 0
    if (Date.now() - lastKick < 10_000) return { ...result, kind: 'recently-kicked' }
    this.kickedAt.set(xuid, Date.now())
    this.kick(result.name)
    return result
  }

  /** Kick by name (selector when the gamertag has spaces), then announce it in the room. */
  kick (name) {
    const target = /\s/.test(name) ? `@a[name="${String(name).replace(/"/g, '\\"')}"]` : name
    this.#command(`kick ${target} AntiBot`)
    this.#announce(messages.kicked(name))
  }

  // ------------------------------------------------------------------ outbound

  #command (command) {
    try {
      this.client.queue('command_request', {
        command,
        origin: { type: 'automationplayer', uuid: randomUUID(), request_id: randomUUID(), player_entity_id: 0n },
        internal: false,
        version: 'latest'
      })
      return true
    } catch (failure) {
      this.log(`send failed for /${command}: ${failure.message}`)
      return false
    }
  }

  #sendMe (message) {
    return this.#command(`me ${oneLine(message)}`)
  }

  #announce (message) {
    this.log(message)
    return this.#sendMe(message)
  }
}

module.exports = { AntiBot, OP_REQUEST_MS, PERMISSION_FALLBACK_MS }
