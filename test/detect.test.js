'use strict'
const { describe, test } = require('node:test')
const assert = require('node:assert')
const { isAnonymousShape, isNormalPlayerMe, classifyText } = require('../lib/detect')
const { PermissionState, permissionRank, permissionKey } = require('../lib/permissions')
const { messages } = require('../lib/messages')

const SELF = '1000000000000001'
const PLAYER = '1000000000000002'

const text = overrides => ({
  needs_translation: false,
  category: 'authored',
  type: 'chat',
  source_name: '',
  message: '* 外部 hello',
  xuid: PLAYER,
  platform_chat_id: '',
  has_filtered_message: false,
  ...overrides
})

describe('anonymous external packet shape', () => {
  test('chat + authored + empty source/platform + xuid + "* " prefix', () => {
    assert.strictEqual(isAnonymousShape(text()), true)
    assert.strictEqual(isAnonymousShape(text({ needs_translation: true })), true, 'needs_translation is not part of the shape')
  })

  test('normal chat packets and system lines are not candidates', () => {
    assert.strictEqual(isAnonymousShape(text({ type: 'translation' })), false)
    assert.strictEqual(isAnonymousShape(text({ category: 'message_only' })), false)
    assert.strictEqual(isAnonymousShape(text({ source_name: 'StarAwA10001' })), false)
    assert.strictEqual(isAnonymousShape(text({ platform_chat_id: 'abcdef' })), false)
    assert.strictEqual(isAnonymousShape(text({ xuid: '' })), false)
    assert.strictEqual(isAnonymousShape(text({ xuid: '0' })), false)
    assert.strictEqual(isAnonymousShape(text({ message: 'hello' })), false)
  })

  test('classification excludes self, empty xuid, and normal player /me', () => {
    assert.strictEqual(classifyText(text({ xuid: SELF }), { selfXuids: [SELF], gamertag: 'Bot' }).kind, 'own')
    assert.strictEqual(classifyText(text({ xuid: '' }), {}).kind, 'not-candidate')
    assert.strictEqual(classifyText(text({ message: '* StarAwA10001 1' }), { gamertag: 'StarAwA10001' }).kind, 'resolved-normal')
    assert.strictEqual(classifyText(text({ message: '* 外部 ad' }), { gamertag: 'SixJarl5805' }).kind, 'resolved-anonymous')
    assert.strictEqual(classifyText(text(), {}).kind, 'unresolved')
  })

  test('gamertags with spaces match as a full prefix', () => {
    assert.strictEqual(isNormalPlayerMe('* stp cat hello there', 'stp cat'), true)
    assert.strictEqual(isNormalPlayerMe('* stp catfish hello', 'stp cat'), false)
  })
})

describe('room permission state', () => {
  const abilities = overrides => ({
    entity_unique_id: -4294966326n,
    permission_level: 'member',
    command_permission: 'normal',
    ...overrides
  })
  const commands = {
    command_data: [
      { name: 'kick', permission_level: 'gamedirectors' },
      { name: 'me', permission_level: 'any' }
    ]
  }

  test('unknown until both update_abilities and available_commands arrive', () => {
    const state = new PermissionState()
    assert.strictEqual(state.known, false)
    assert.strictEqual(state.canRun('kick').ok, false)
    assert.strictEqual(state.canRun('kick').known, false)
    state.onStartGame({ entity_id: -4294966326n })
    state.onAvailableCommands(commands)
    state.onUpdateAbilities(abilities())
    assert.strictEqual(state.known, true)
    assert.strictEqual(state.canRun('kick').ok, false)
    assert.match(state.canRun('kick').reason, /gamedirectors/)
    assert.strictEqual(state.canRun('me x').ok, true)
  })

  test('operator/automation may kick; another entity is ignored', () => {
    const state = new PermissionState()
    state.onStartGame({ entity_id: -4294966326n })
    state.onUpdateAbilities(abilities())
    state.onAvailableCommands(commands)
    state.onUpdateAbilities(abilities({ entity_unique_id: 42n, command_permission: 'host' }))
    assert.strictEqual(state.canRun('kick').ok, false)
    state.onUpdateAbilities(abilities({ permission_level: 'operator', command_permission: 'automation' }))
    assert.strictEqual(state.canRun('kick').ok, true)
    assert.strictEqual(state.info().rank, 2)
  })

  test('a missing command is named; rank names normalize', () => {
    const state = new PermissionState()
    state.onStartGame({ entity_id: 1n })
    state.onUpdateAbilities(abilities({ entity_unique_id: 1n, permission_level: 'operator', command_permission: 'automation' }))
    state.onAvailableCommands(commands)
    assert.match(state.canRun('frobnicate').reason, /does not offer/)
    assert.strictEqual(permissionKey('GameDirectors'), 'gamedirectors')
    assert.strictEqual(permissionRank('Admin'), 2)
  })
})

describe('AntiBot messages', () => {
  test('English mcwsloader style, colour by state', () => {
    assert.ok(messages.requestOp.startsWith('§cAntiBot | §fPermission > §i'))
    assert.ok(messages.running.startsWith('§aAntiBot | §fSystem > §i'))
    assert.ok(messages.permissionDenied.startsWith('§cAntiBot | §fError > §i'))
    assert.ok(messages.kicked('SixJarl5805').startsWith('§bAntiBot | §fKick > §i'))
    assert.match(messages.kicked('SixJarl5805'), /Kicked SixJarl5805/)
  })
})
