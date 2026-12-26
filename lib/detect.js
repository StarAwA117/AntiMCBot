'use strict'
/**
 * Recognise an external anonymous `/me` text packet.
 *
 * Observed shapes in 1.26.70:
 *   normal player /me   type=chat category=authored source_name="" platform_chat_id="" xuid=<player>
 *                       message="* <their own gamertag> ..."
 *   external /me        same fields, message="* <commands.origin.external in host language> ..."
 *   command block/mob   xuid="" — excluded because there is no account to kick
 *
 * There is no origin field on the wire, so the language-independent discriminator is:
 *   xuid is present, is not ours, resolves to a gamertag, and the message does NOT start with
 *   `* <that gamertag> `.
 */
function isAnonymousShape (params) {
  if (!params || typeof params !== 'object') return false
  return params.type === 'chat' &&
    params.category === 'authored' &&
    String(params.source_name ?? '') === '' &&
    String(params.platform_chat_id ?? '') === '' &&
    String(params.xuid ?? '').length > 0 &&
    String(params.xuid ?? '') !== '0' &&
    typeof params.message === 'string' &&
    params.message.startsWith('* ')
}

function isNormalPlayerMe (message, gamertag) {
  if (!gamertag) return false
  const text = String(message ?? '')
  return text === `* ${gamertag}` || text.startsWith(`* ${gamertag} `)
}

/**
 * @param {object} params decoded text packet
 * @param {{ selfXuids?: Set<string>|string[], gamertag?: string|null }} [options]
 * @returns {{ kind: 'not-candidate'|'own'|'no-xuid'|'resolved-normal'|'resolved-anonymous'|'unresolved', xuid?: string, name?: string }}
 */
function classifyText (params, options = {}) {
  if (!isAnonymousShape(params)) return { kind: 'not-candidate' }
  const xuid = String(params.xuid)
  const self = options.selfXuids
  const isSelf = self instanceof Set ? self.has(xuid) : Array.isArray(self) ? self.includes(xuid) : false
  if (isSelf) return { kind: 'own', xuid }
  if (!xuid || xuid === '0') return { kind: 'no-xuid', xuid }
  const gamertag = options.gamertag ?? null
  if (!gamertag) return { kind: 'unresolved', xuid }
  if (isNormalPlayerMe(params.message, gamertag)) return { kind: 'resolved-normal', xuid, name: gamertag }
  return { kind: 'resolved-anonymous', xuid, name: gamertag }
}

module.exports = { isAnonymousShape, isNormalPlayerMe, classifyText }
