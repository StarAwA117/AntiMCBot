# AntiMCBot

Join a Minecraft Bedrock NetherNet room, ask the host for OP, and once granted kick any account
that sends an **external anonymous `/me` message** (the `* External …` / `* 外部 …` ad spam bots).

Licensed under [GPL-3.0-only](LICENSE).

## Usage

```bash
npm install --allow-git=all
npm start        # or: node main
```

1. The first run signs in to Xbox Live and caches the Minecraft token in `credentials.json`
   (never commit it).
2. Enter the gamertag of the room host when prompted.
3. Without OP the bot sends an external `/me` OP request every 5 seconds.
4. Once OP (`update_abilities` + `available_commands` allow `kick`) it prints `AntiBot is running`
   and kicks any external anonymous `/me` sender it sees.

## Detection

A `text` packet is a candidate when all of these hold:

- `type === "chat"`
- `category === "authored"`
- `source_name === ""`
- `platform_chat_id === ""`
- `xuid` is non-empty (`""` / `"0"` are command block / mob forgeries with no account to kick)
- `message` starts with `"* "`

Then the xuid is resolved to a gamertag (room `player_list` first, then the Xbox profile endpoint
`/users/xuid(<xuid>)/profile/settings`). A message starting with `* <gamertag> ` is a normal
player's `/me` and is ignored; anything else is an external anonymous message and the sender is
kicked. The bot's own xuid is always excluded.

## Messages

English, mcwsloader chat style, header `AntiBot`:

```
§cAntiBot | §fPermission > §iPlease grant AntiBot OP so it can protect this room.
§aAntiBot | §fSystem > §iAntiBot is running.
§bAntiBot | §fKick > §iKicked <name> (external anonymous message).
```
