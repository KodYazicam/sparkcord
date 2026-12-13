# sparkcord basic bot

The smallest runnable sparkcord bot: one command that answers both `/ping`
(slash) and `!ping` (prefix), in plain JavaScript. No TypeScript, no build step,
Node 20+.

## Requirements

- Node.js **20+**
- A bot token from the [Discord Developer Portal](https://discord.com/developers/applications)
- The **Message Content Intent** enabled in the portal. `index.js` requests it,
  so the bot will not start without it, and `!ping` cannot work.

Invite the bot with the `bot` and `applications.commands` scopes. View Channel,
Send Messages, and Use Application Commands are enough; do not grant
Administrator.

## Install and run

```bash
# once, in the repository root (builds the sparkcord checkout this example links):
npm ci

cd examples/basic-bot
npm install
export DISCORD_TOKEN="your-bot-token"
npm start
```

`npm install` links the sparkcord checkout at the repository root (`file:../..`).
The root `npm ci` is needed first so that link can run its TypeScript build.

Keep the token in a `.env` file instead of your shell history if you prefer
(Node 20.6+):

```bash
cp .env.example .env
# edit .env, then:
node --env-file=.env index.js
```

Optional variables:

```env
DEV_GUILD_ID=123456789012345678   # register slash commands in one guild instantly
OWNER_IDS=111111111111111111      # comma-separated ids for ownerOnly commands
```

## How commands are registered

`index.js` calls `createSparkBot({ client, commandsDir, ... })` and then
`bot.attach(client)`. When the client becomes ready, sparkcord uploads every
slash command in `commands/` with `application.commands.set()`:

- With `DEV_GUILD_ID` set, commands appear in that guild immediately.
- Without it, they are global and Discord may take up to an hour to show them.

Prefix commands need no registration; they run as soon as the bot is online.
`commands.set()` replaces the whole command list for that scope, so keep this
bot on its own token or set `autoRegister: false`.

## Validate without a token

```bash
npm run validate
# or, from the repository root:
node dist/cli.js validate examples/basic-bot/commands
```

`sparkcord validate` loads the command files exactly like the bot does and
checks names, descriptions, option shapes, and Discord's limits. It never
connects to Discord.

## Layout

```
basic-bot/
  index.js          Client, createSparkBot, attach, login
  commands/
    ping.js         Slash + prefix command, 3s cooldown
  .env.example      Token and optional ids
```

Add a command by dropping another file in `commands/` that exports
`{ name, description, run }`, then restart the process.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| `Missing DISCORD_TOKEN` | Export the token or pass `--env-file=.env` |
| Slash command missing | Set `DEV_GUILD_ID`; re-invite with `applications.commands` |
| `!ping` ignored | Enable Message Content Intent in the portal |
| Login rejected: `Used disallowed intents` | Enable Message Content Intent in the portal |
| `Cannot find package 'sparkcord'` | Run `npm install` inside this directory |

## License

Apache-2.0, same as sparkcord.
