'use strict'
/**
 * Room command permissions, learned from two server packets:
 *
 *   update_abilities    our own player permission / command permission
 *   available_commands  every command with the permission level it demands
 *
 * `kick` demands `gamedirectors`; a normal member has `normal` and cannot run it.
 */
const PERMISSION_RANK = {
  visitor: 0,
  any: 0,
  normal: 0,
  member: 0,
  gamedirectors: 1,
  operator: 1,
  admin: 2,
  automation: 2,
  host: 3,
  owner: 4,
  internal: 5
}

function permissionKey (value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z]/g, '')
}

function permissionRank (value) {
  return PERMISSION_RANK[permissionKey(value)] ?? 0
}

class PermissionState {
  constructor () {
    this.selfEntityId = null
    this.permissionLevel = null
    this.commandPermission = null
    this.commandRank = null
    this.availableCommands = new Map()
    this.commandsReceived = false
    this.pendingAbilities = new Map()
  }

  get known () {
    return this.commandRank != null && this.commandsReceived
  }

  onStartGame (params) {
    this.selfEntityId = params?.entity_id != null ? String(params.entity_id) : null
    const parked = this.selfEntityId != null ? this.pendingAbilities.get(this.selfEntityId) : null
    if (parked) this.onUpdateAbilities(parked)
  }

  onUpdateAbilities (params) {
    if (!params) return
    const id = params.entity_unique_id != null ? String(params.entity_unique_id) : null
    if (id == null) return
    if (this.selfEntityId == null || id !== this.selfEntityId) {
      if (this.selfEntityId == null) this.pendingAbilities.set(id, params)
      return
    }
    this.permissionLevel = permissionKey(params.permission_level) || null
    this.commandPermission = permissionKey(params.command_permission) || null
    const command = permissionRank(this.commandPermission)
    const playerOp = this.permissionLevel === 'operator' || this.permissionLevel === 'custom' ? 1 : 0
    this.commandRank = Math.max(command, playerOp)
  }

  onAvailableCommands (params) {
    const entries = params?.command_data ?? params?.commands ?? []
    const map = new Map()
    for (const entry of Array.isArray(entries) ? entries : []) {
      const name = String(entry?.name ?? '').toLowerCase()
      if (!name) continue
      map.set(name, permissionKey(entry.permission_level) || 'any')
    }
    if (map.size > 0) {
      this.availableCommands = map
      this.commandsReceived = true
    }
  }

  /** Can the bot run `command`? `ok` is false when not permitted or permission data is missing. */
  canRun (command) {
    const name = String(command ?? '').trim().replace(/^\//, '').split(/\s+/)[0]?.toLowerCase() ?? ''
    if (!name) return { ok: false, known: this.known, reason: 'empty command' }
    if (!this.known) return { ok: false, known: false, reason: 'permission info not received yet' }
    if (!this.availableCommands.has(name)) {
      return { ok: false, known: true, missing: true, reason: `this room does not offer /${name}` }
    }
    const required = this.availableCommands.get(name)
    if (permissionRank(required) <= this.commandRank) {
      return { ok: true, known: true, required, have: this.commandPermission }
    }
    return {
      ok: false,
      known: true,
      required,
      have: this.commandPermission,
      reason: `/${name} needs ${required}, bot has ${this.commandPermission ?? 'normal'}`
    }
  }

  info () {
    return {
      permissionLevel: this.permissionLevel,
      commandPermission: this.commandPermission,
      rank: this.commandRank
    }
  }
}

module.exports = { PermissionState, PERMISSION_RANK, permissionKey, permissionRank }
