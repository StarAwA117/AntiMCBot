'use strict'
/**
 * Every room message is English and follows the mcwsloader chat style:
 *
 *   §<colour>AntiBot | §f<Section> > §i<text>
 *
 * §c while the bot has no permission, §a when it is running, §b when it kicks someone.
 */
const messages = {
  requestOp: '§cAntiBot | §fPermission > §iPlease grant AntiBot OP so it can protect this room.',
  running: '§aAntiBot | §fSystem > §iAntiBot is running.',
  stopped: '§aAntiBot | §fSystem > §iAntiBot stopped.',
  permissionDenied: '§cAntiBot | §fError > §iAntiBot needs OP permission (kick) — not enabled.',
  kicked: name => `§bAntiBot | §fKick > §iKicked ${name} (external anonymous message).`
}

module.exports = { messages }
