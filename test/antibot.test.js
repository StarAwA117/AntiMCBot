'use strict'
const { describe, test } = require('node:test')
const assert = require('node:assert')
const { EventEmitter } = require('node:events')
const { AntiBot } = require('../lib/antibot')
const { messages } = require('../lib/messages')

const SELF = '1000000000000001'
const HOST = '1000000000000002'
const SPAMMER = '1000000000000003'
const ENTITY = -4294966326n

class FakeClient extends EventEmitter {
  constructor () {
    super()
    this.queue = this.queue.bind(this)
    this.queued = []
    this.profile = { name: 'Bot', xuid: SELF }
  }

  queue (name, params) {
    this.queued.push({ name, params })
  }

  commandRequest (command) {
    return { name: 'command_request', params: { command } }
  }
}

const abilities = (permission, command) => ({
  entity_unique_id: ENTITY,
  permission_level: permission,
  command_permission: command
})

const commands = {
  command_data: [
    { name: 'kick', permission_level: 'gamedirectors' },
    { name: 'me', permission_level: 'any' }
  ]
}

const text = overrides => ({
  type: 'chat',
  category: 'authored',
  source_name: '',
  platform_chat_id: '',
  message: '* 外部 hello',
  xuid: SPAMMER,
  ...overrides
})

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
const flush = () => new Promise(resolve => setImmediate(resolve))

function makeAntiBot (options = {}) {
  const client = new FakeClient()
  const logs = []
  const antibot = new AntiBot({
    client,
    log: line => logs.push(line),
    gamertagOf: options.gamertagOf ?? (async xuid => (xuid === SPAMMER ? 'SixJarl5805' : null)),
    intervalMs: 20,
    fallbackMs: 5,
    ...options
  }).attach()
  return { client, antibot, logs }
}

function grantOp (client) {
  client.emit('update_abilities', abilities('operator', 'automation'))
}

function denyOp (client) {
  client.emit('update_abilities', abilities('member', 'normal'))
}

describe('AntiBot', () => {
  test('asks for OP every interval until granted, then announces running and stops asking', async () => {
    const { client, antibot } = makeAntiBot()
    client.emit('start_game', { entity_id: ENTITY })
    client.emit('available_commands', commands)
    denyOp(client)

    await wait(75)
    const requests = client.queued.filter(entry => entry.params.command === `me ${messages.requestOp}`)
    assert.ok(requests.length >= 2, `expected repeated OP requests, got ${requests.length}`)
    assert.ok(!client.queued.some(entry => entry.params.command.includes('AntiBot is running')))

    grantOp(client)
    await flush()
    const running = client.queued.filter(entry => entry.params.command === `me ${messages.running}`)
    assert.strictEqual(running.length, 1, 'running is announced once on grant')
    const before = client.queued.length
    await wait(70)
    assert.strictEqual(client.queued.length, before, 'no more OP requests after OP')
    antibot.stop()
  })

  test('if already OP on join, never asks for OP and announces running', async () => {
    const { client, antibot } = makeAntiBot()
    client.emit('start_game', { entity_id: ENTITY })
    client.emit('available_commands', commands)
    grantOp(client)
    await flush()
    assert.ok(!client.queued.some(entry => entry.params.command === `me ${messages.requestOp}`))
    assert.strictEqual(client.queued.filter(entry => entry.params.command === `me ${messages.running}`).length, 1)
    antibot.stop()
  })

  test('with OP: kicks external anonymous sender, ignores self and normal player /me', async () => {
    const { client, antibot } = makeAntiBot()
    client.emit('start_game', { entity_id: ENTITY })
    client.emit('available_commands', commands)
    client.emit('update_abilities', abilities('operator', 'automation'))
    client.emit('player_list', {
      records: [
        { type: 'add', username: 'Bot', xbox_user_id: SELF },
        { type: 'add', username: 'StarAwA10001', xbox_user_id: HOST },
        { type: 'add', username: 'SixJarl5805', xbox_user_id: SPAMMER }
      ]
    })
    client.queued.length = 0

    // own echo
    client.emit('text', text({ xuid: SELF, message: '* 外部 anon-probe: test' }))
    // normal player's /me
    client.emit('text', text({ xuid: HOST, message: '* StarAwA10001 1' }))
    // command block / zamed mob: xuid empty
    client.emit('text', text({ xuid: '', message: '* 外部 1' }))
    await flush()
    assert.strictEqual(client.queued.length, 0, 'no false positive kick')

    // actual external anonymous message
    client.emit('text', text({ xuid: SPAMMER, message: '* External buy stuff' }))
    await flush()
    const commandsSent = client.queued.filter(entry => entry.name === 'command_request').map(entry => entry.params.command)
    assert.deepStrictEqual(commandsSent, [
      'kick SixJarl5805 AntiBot',
      `me ${messages.kicked('SixJarl5805')}`
    ])
    antibot.stop()
  })

  test('does not kick before OP; detects after OP arrives later', async () => {
    const { client, antibot } = makeAntiBot()
    client.emit('start_game', { entity_id: ENTITY })
    client.emit('available_commands', commands)
    denyOp(client)
    client.emit('player_list', { records: [{ type: 'add', username: 'SixJarl5805', xbox_user_id: SPAMMER }] })
    client.emit('text', text({ xuid: SPAMMER }))
    await flush()
    assert.ok(!client.queued.some(entry => entry.params.command.startsWith('kick ')), 'no kick without OP')

    grantOp(client)
    client.queued.length = 0
    client.emit('text', text({ xuid: SPAMMER }))
    await flush()
    assert.strictEqual(client.queued[0].params.command, 'kick SixJarl5805 AntiBot')
    antibot.stop()
  })

  test('uses a selector for gamertags with spaces and resolves via gamertagOf fallback', async () => {
    const spaces = '1000000000000004'
    const { client, antibot } = makeAntiBot({
      gamertagOf: async xuid => (xuid === spaces ? 'stp cat' : null)
    })
    client.emit('start_game', { entity_id: ENTITY })
    client.emit('available_commands', commands)
    grantOp(client)
    client.queued.length = 0
    client.emit('text', text({ xuid: spaces, message: '* 外部 hi' }))
    await flush()
    assert.strictEqual(client.queued[0].params.command, 'kick @a[name="stp cat"] AntiBot')
    antibot.stop()
  })

  test('unresolved xuid is not kicked, and a second kick is rate-limited', async () => {
    const unknown = '1000000000000005'
    const { client, antibot } = makeAntiBot({ gamertagOf: async () => null })
    client.emit('start_game', { entity_id: ENTITY })
    client.emit('available_commands', commands)
    grantOp(client)
    client.queued.length = 0
    client.emit('text', text({ xuid: unknown }))
    await flush()
    assert.strictEqual(client.queued.length, 0, 'cannot kick a name we do not know')

    const { client: client2, antibot: antibot2 } = makeAntiBot()
    client2.emit('start_game', { entity_id: ENTITY })
    client2.emit('available_commands', commands)
    grantOp(client2)
    client2.queued.length = 0
    client2.emit('text', text({ xuid: SPAMMER }))
    await flush()
    client2.emit('text', text({ xuid: SPAMMER }))
    await flush()
    assert.strictEqual(client2.queued.filter(entry => entry.params.command.startsWith('kick ')).length, 1)
    antibot.stop()
    antibot2.stop()
  })
})
