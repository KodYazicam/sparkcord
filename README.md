<p align="center">
  <img src="assets/banner.svg" alt="sparkcord" width="100%">
</p>

<p align="center">
  <strong>File-based Discord.js v14 framework.</strong><br/>
  Drop a file in <code>commands/</code>. Slash, prefix, cooldowns, permissions, and option parsing come free.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/discord.js-v14-5865F2?style=flat-square&logo=discord&logoColor=white" alt="discord.js">
  <img src="https://img.shields.io/badge/node-%3E%3D20-339933?style=flat-square" alt="Node">
  <img src="https://img.shields.io/badge/license-Apache--2.0-2ea44f?style=flat-square" alt="License">
  <img src="https://img.shields.io/badge/author-KodYazicam-0D0D0D?style=flat-square" alt="Author">
</p>

<p align="center">
  <strong>Read this README in your language</strong><br/>
  <a href="./README.md">English</a> ·
  <a href="./README.tr.md">Türkçe</a> ·
  <a href="./README.de.md">Deutsch</a>
</p>

---

sparkcord is a thin layer on top of Discord.js. You write command modules. The framework loads them, registers slash commands, and routes both `/ping` and `!ping`.

Stribog-Bot and discord-music-panel are full products. sparkcord is the reusable core: loaders, registry, cooldowns, slash payload, prefix parser, option maps, deny replies, and a token-free `validate` command. Tests run **without a Discord token**.

```bash
git clone https://github.com/KodYazicam/sparkcord.git
cd sparkcord && npm ci && npm run build
node dist/cli.js init my-bot
```

## Table of contents

- [Requirements](#requirements)
- [Scaffold a bot (recommended)](#scaffold-a-bot-recommended)
- [Install as a library](#install-as-a-library)
- [Migrating from raw discord.js](./docs/MIGRATION.md)
- [Command modules](#command-modules)
- [Context menu commands](#context-menu-commands)
- [Slash and prefix options](#slash-and-prefix-options)
- [Denied commands and cooldowns](#denied-commands-and-cooldowns)
- [Event modules](#event-modules)
- [Plugins](#plugins)
- [Command context](#command-context)
- [Categories and help](#categories-and-help)
- [Permissions and cooldowns](#permissions-and-cooldowns)
- [Slash registration](#slash-registration)
- [CLI](#cli)
- [Intents](#intents)
- [Troubleshooting](#troubleshooting)
- [FAQ](#faq)
- [License](#license)

## Requirements

| Piece | Version |
| --- | --- |
| sparkcord **library** | Node **20+**, compiled `.js` command files or Node with TypeScript strip |
| Starter from `sparkcord init` | Node **22.6+** (`--experimental-strip-types`) |
| discord.js | **v14** (required peer dependency) |

You need a bot token from the [Discord Developer Portal](https://discord.com/developers/applications). Enable **Message Content Intent** if you use prefix commands.

`discord.js` is a **required** peer. Install it next to sparkcord after you clone this repo (`npm ci` in a bot that file:depends on sparkcord).

## Scaffold a bot (recommended)

Not on npm. Clone this repo, then:

```bash
git clone https://github.com/KodYazicam/sparkcord.git
cd sparkcord
npm ci
npm run build
node dist/cli.js init ../my-bot
cd ../my-bot
cp .env.example .env
# put DISCORD_TOKEN=... in .env
npm install
npm start
```

`init` refuses to overwrite an existing `package.json` unless you pass `--force`. Existing files are skipped, not clobbered. Symlinked entries are kept untouched as well - `init` never writes through a link - and it refuses to target the sparkcord checkout itself. The generated `package.json` points its `sparkcord` dependency at this checkout with a relative `file:` path, so `npm install` works without editing it.

What you get:

```
my-bot/
  .env.example
  package.json          # start = node --experimental-strip-types src/index.ts
  src/
    index.ts            # Client + createSparkBot + attach + login
    load-env.ts         # parses .env before the token is read
    commands/ping.ts
    events/ready.ts
```

`.env` is loaded by `src/load-env.ts` on `npm start`, so a missing file falls through to the project's own `Missing DISCORD_TOKEN` message. You do **not** need `dotenv` or `tsx` on Node 22.6+.

Prefer plain JavaScript? [`examples/basic-bot`](./examples/basic-bot) is a runnable Node 20+ bot with one slash + prefix command and no build step.

Invite URL (replace `CLIENT_ID`). **Do not use Administrator (`permissions=8`).**

```
https://discord.com/oauth2/authorize?client_id=CLIENT_ID&scope=bot%20applications.commands&permissions=2147568640
```

That bitfield is View Channel + Send Messages + Embed Links + Read Message History + Use Application Commands. Add Kick/Ban/Manage Channels only if the bot actually moderates.

Start with a **dev guild** (`DEV_GUILD_ID`) so slash commands update in seconds instead of up to an hour globally.

## Install as a library

```bash
# in your bot, after cloning sparkcord next to it:
npm install discord.js
npm install ../sparkcord

# or install straight from git:
npm install github:KodYazicam/sparkcord
```

`dist/` is git-ignored, so installs from a git ref or a local path run the package's `prepare` script. Git installs also get the devDependencies (`typescript`), so `dist/` is compiled before your bot starts. A local `file:` install does not install the dependency's devDependencies: run `npm install` in the sparkcord checkout first. When sparkcord was itself installed from a tarball, its shipped `dist/` is kept instead of rebuilt. That keeps build output out of git at the cost of a few seconds of build time per install. A published npm release will ship a prebuilt tarball instead.

```ts
import { Client, GatewayIntentBits } from "discord.js";
import { createSparkBot } from "sparkcord";

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});

const bot = await createSparkBot({
  client,
  commandsDir: "./src/commands",
  eventsDir: "./src/events",
  prefix: "!",
  owners: ["your-user-id"],
  devGuildId: process.env.DEV_GUILD_ID,
  autoRegister: true,   // set false if you register slash commands yourself
  denyReplies: true,    // ephemeral "owner only" / cooldown messages
  readyEvent: "clientReady", // or "ready" for legacy clients
});

bot.attach(client);
await client.login(process.env.DISCORD_TOKEN);
```

`commandsDir` / `eventsDir` should be **filesystem paths**, not `file://` URLs. Use `join(dirname(fileURLToPath(import.meta.url)), "commands")` from ESM.

If the client is already `clientReady` when you call `attach`, slash commands register immediately (no missed ready event). A second `attach` on the same client is a no-op. `application.commands.set()` **replaces** the command list for that scope — if you mix sparkcord with another framework, set `autoRegister: false` and merge payloads yourself.

On Node 20, command files must be `.js` (or you must run with a TypeScript loader). Pointing `commandsDir` at TypeScript files (`.ts`, `.mts`, `.cts`) throws a clear error instead of `ERR_UNKNOWN_FILE_EXTENSION`.

## Command modules

One command per file: a default export, a `command` named export, or a module namespace with `name` and `run`. Nested folders are loaded. Colocated tests and declarations are skipped: `*.test.js`, `*.test.mjs`, `*.test.cjs`, `*.test.ts`, `*.test.mts`, `*.test.cts`, the matching `*.spec.*` forms, and `*.d.ts` / `*.d.mts` / `*.d.cts`. A command named `latest.js` or `contest.js` still loads. Symlinks are followed only while they stay inside the directory: a link that points elsewhere is ignored, so the loader never imports code from outside `commandsDir`.

```ts
import type { CommandDefinition } from "sparkcord";

const ping: CommandDefinition = {
  name: "ping",
  description: "Pong with latency.",
  kind: "both",          // "slash" | "prefix" | "both" (default both)
  cooldown: 3,           // seconds per user
  cooldownScope: "user", // "guild" shares one window per server
  guildOnly: false,
  ownerOnly: false,
  nsfw: false,           // age-restricted; chat-input commands only
  permissions: [],       // Discord permission names, e.g. "BanMembers"
  aliases: ["p"],        // prefix only
  options: [
    { name: "user", description: "Target", type: "user", required: true },
    { name: "reason", description: "Why", type: "string" },
  ],
  async run(ctx) {
    const who = ctx.options.user;
    return ctx.reply(`Pong${who ? ` ${who}` : ""}`);
  },
};

export default ping;
```

Option `type` values: `string` (default), `integer`, `boolean`, `user`, `channel`, `role`, `mentionable`, `number`, `attachment`.

Set `autocomplete: true` on a `string`, `integer`, or `number` option to open Discord's autocomplete picker; the registered `onAutocomplete` handler receives the focused option. Discord rejects the flag together with `choices`.

Options also accept Discord's bounds: `minValue` / `maxValue` for `integer` and `number`, `minLength` / `maxLength` for `string` (at most 6000). They reach the slash payload, are checked by `validate`, and are enforced on prefix arguments too, so an out-of-range word gets the same aggregated usage reply as a missing required option. `channel` options also accept `channelTypes`, the Discord channel type numbers the picker should offer (for example `[0, 15]` for text and forum channels): it reaches the slash payload and is checked by `validate`.

Localize what Discord displays with `nameLocalizations` / `descriptionLocalizations` on the command, on any option, and (for the picker label) on each choice: the keys are Discord locale codes (`DISCORD_LOCALES` lists all of them, e.g. `tr`, `de`, `es-ES`) and the values are 1-32 char names / 1-100 char descriptions (choice labels are 1-100 chars). They are sent as `name_localizations` / `description_localizations`; `descriptionLocalizations` is chat-input only, and prefix invocations always use the canonical command name and choice values.

Where Discord offers the command is controllable too: `contexts` lists the interaction contexts (`"guild"`, `"botDm"`, `"privateChannel"`) and `integrationTypes` the installation contexts (`"guildInstall"`, `"userInstall"` for user-installable apps). They are sent as Discord's `contexts` / `integration_types` fields; declaring `contexts` replaces the derived `dm_permission`, and `validate` rejects a DM context on a `guildOnly` or permission-gated command, which the runtime always denies in DMs.

`kind: "slash"` will **not** respond to `!name`. `kind: "prefix"` is not registered as a slash command.

## Context menu commands

Discord also has right-click commands on a member or a message. Set `type` to register one instead of a chat-input command:

```ts
import type { CommandDefinition } from "sparkcord";

const banUser: CommandDefinition = {
  name: "Ban User", // context menu names may keep spaces and capitals
  type: "user",     // "user" -> right-click a member, "message" -> right-click a message
  guildOnly: true,
  permissions: ["BanMembers"],
  async run(ctx) {
    return ctx.reply(`Target: <@${ctx.targetId}>`);
  },
};
```

`ctx.commandType` is `"user"` or `"message"`, and `ctx.targetId` holds the target's id (the user id, or the message id). Context menu commands are interactions only: they are never invoked through the prefix, cannot declare options or aliases, and `description` is optional because Discord does not display it. `ownerOnly`, `guildOnly`, `permissions`, cooldowns, `dm_permission` and `default_member_permissions` behave exactly as for slash commands, and `renderHelp()` tags them as menu commands. Discord caps each type separately (100 chat-input, 15 user and 15 message commands per scope), and sparkcord checks the payload per type; names are unique per type too, so a `/report` and a "Report" menu command can coexist.

## Slash and prefix options

Slash: `ctx.options` is filled from `interaction.options.data`.

Prefix: arguments are mapped **in order** onto `command.options` (`!ban 123 spam` → `{ user: "123", reason: "spam" }` if those are the first two options). Integer and number words are coerced within Discord's range; booleans accept true/false/yes/no/on/off/1/0. User, role, channel and mentionable options resolve a Discord mention to its id (`!ban @user` → `options.user = "123"`, exactly what `/ban user:@user` sends; `<@&role>` and `<#channel>` work for role and channel options, mentionable accepts either), and a word that is not a matching mention stays as typed. `ctx.args` keeps every word after the command name; mapping options does not consume them. Quote an argument to keep spaces in it: `!say "hello world"` → `args: ["hello world"]` (single quotes work at the start of an argument, and `\"` escapes inside double quotes).

A message that starts with a mention of the bot is routed like a prefix invocation too: `<@id> ping` (and the legacy `<@!id>` nickname form) works next to the configured prefix. Only a mention of this bot counts, and `mentionPrefix: false` turns it off.

Required options, `choices`, and numeric/boolean types are enforced for prefix invocations too: a missing required option, a value outside the declared choices, a non-numeric number, or a typo'd subcommand replies with one aggregated usage error and does **not** start a cooldown. Set `denyReplies: false` to handle that reply yourself; the invocation resolves to `{ ok: false, reason: "usage" }` either way.

### Subcommands

Discord's nested `/admin member ban` commands are plain option entries with `type: "subcommandGroup"` / `"subcommand"` and their own `options`:

```ts
options: [
  {
    name: "member",
    description: "Member tools",
    type: "subcommandGroup", // only at the top level
    options: [
      {
        name: "ban",
        description: "Ban a member",
        type: "subcommand",
        options: [
          { name: "user", description: "Who", type: "user", required: true },
          { name: "reason", description: "Why", type: "string" },
        ],
      },
    ],
  },
],
```

The handler reads `ctx.subcommandGroup` (`"member"`), `ctx.subcommand` (`"ban"`) and `ctx.options` (the leaves of the invoked branch: `{ user, reason }`). Prefix commands support it too: `!admin member ban 123 spam`. `validate` enforces Discord's nesting rules - a group only contains subcommands, a subcommand contains regular options, nesting stops there, and subcommands cannot be mixed with regular options at the same level.

## Denied commands and cooldowns

Denied invocations (`ownerOnly`, missing permission, guild-only, cooldown) **do not** run `run`. With `denyReplies: true` (default) sparkcord sends an ephemeral reply for slash and a channel reply for prefix. Set `denyReplies: false` if you want to handle UX yourself.

Autocomplete handlers are gated by the same `ownerOnly`, `guildOnly`, and `permissions` checks before they run: an unauthorized member receives no suggestions and the handler is never invoked.

Cooldown keys are `command:userId` by default, `command:guild:guildId` when a command sets `cooldownScope: "guild"`, or `command:channel:channelId` when it sets `"channel"` (both shared scopes fall back to the user key when their id is absent). The store garbage-collects expired entries once it reaches 500 keys so a long-lived process does not leak forever.

## Event modules

```ts
export default {
  name: "clientReady",
  once: true,
  run(_ctx, client) {
    console.log(`ready as ${client.user.tag}`);
  },
};
```

`once: true` uses `client.once`. Extra Discord arguments are forwarded after `ctx`.

An event handler may throw or reject; sparkcord contains it. The listener logs `[sparkcord] event <name> failed: …` and returns normally, so one broken event module cannot become an unhandled rejection that terminates the process.

Button / any select menu (string, user, role, mentionable, channel) / modal / autocomplete: `bot.interactions.onComponent({ customId: "ticket", run })` and `onAutocomplete({ command: "ban", run })`. `customId` first segment is allowlisted (`[a-zA-Z0-9-]`); an invalid id is rejected by `onComponent()` and never dispatched, and a second handler for the same id or command throws instead of silently replacing the first. Component handlers receive `{ raw, customId, args, values, fields, bot, guildId, inGuild, locale, guildLocale, memberPermissions, userId, reply, defer }`: `values` holds a select menu's chosen values, `fields` maps a modal's submitted text inputs by customId, `reply()` never throws, and the permission fields work with the exported `hasPermission` / `isOwner` helpers.

Prefer files? Pass `componentsDir` and drop one handler per file:

```ts
// src/components/ticket.ts - a component handler (customId = first custom_id segment)
export default {
  customId: "ticket", // "ticket_open_42" dispatches here with args ["open", "42"]
  run({ raw, args }) {
    return raw.reply(`Ticket action: ${args.join(" ")}`);
  },
};

// src/components/ban-autocomplete.ts - an autocomplete handler for /ban
export default {
  command: "ban",
  run({ focused }) {
    return [{ name: focused || "everyone", value: focused || "everyone" }];
  },
};
```

```ts
const bot = await createSparkBot({ commandsDir, componentsDir: "./src/components" });
```

A module that sets `customId` registers a component handler; one that sets `command` registers an autocomplete handler. Setting both or neither is an error, and two files for the same id are rejected at load instead of silently shadowing each other. `component` / `autocomplete` named exports work like `command` does for command modules.

An autocomplete handler receives `{ raw, commandName, subcommand, subcommandGroup, focused, focusedOption, bot, guildId, inGuild, locale, guildLocale, memberPermissions, userId, respond }`. `focused` is the text currently typed into the focused option (`""` when Discord omits it), and `focusedOption` adds that option's name, Discord type number and typed value when the resolver exposes the full option object (`null` otherwise), so a handler can filter `ctx.focused` directly and still know which option it is. The subcommand fields name the invoked branch (`/admin ban` -> group `null`, subcommand `"ban"`) so one handler can serve several subcommands. It runs only when the command's `ownerOnly`, `guildOnly`, and `permissions` checks pass, exactly like `run`. Answer the picker either by returning an array of `{ name, value }` choices or by calling `ctx.respond(choices)` (or `raw.respond`) yourself: sparkcord sends a returned array, ignores an expired acknowledgement, and still closes the picker with an empty list when the handler answers nothing. Entries are filtered to what Discord accepts (at most 25, 1-100 character names, and a value matching the focused option's type: string, whole safe integer, or number), so one malformed choice does not reject the whole response.

If a component or autocomplete handler throws, the error is contained: sparkcord logs `[sparkcord] <kind> <id> failed: …` and `bot.handleInteraction` returns `{ ok: false, reason }` instead of rejecting, so one broken button cannot crash the bot. The `interactionCreate` and `messageCreate` listeners log anything unexpected rather than letting it become an unhandled rejection.

## Plugins

A plugin extends a bot without forking the framework. Register plugin objects with `plugins`, or drop one module per file in a directory and pass `pluginsDir`:

```ts
// src/plugins/audit.ts
import type { SparkPlugin } from "sparkcord";

export default {
  name: "audit",
  setup(bot) {
    bot.interactions.onComponent({ customId: "audit", run: () => "ok" });
  },
  onCommand(result, info) {
    console.log(`[audit] ${info.kind} ${info.name}: ${result.ok}`);
  },
} satisfies SparkPlugin;
```

```ts
const bot = await createSparkBot({
  commandsDir: "./src/commands",
  plugins: [metricsPlugin],
  pluginsDir: "./src/plugins",
});
```

Hooks run in registration order. `setup` runs once during `load()` and may register commands or interaction handlers on the bot; `onReady` runs once per client when it becomes ready; `onInteraction` and `onMessage` run before routing and may return `false` to veto the payload; `onCommand` observes every invocation result. A runtime hook error is logged and contained like an event error, while a failing `setup` rejects `load()`. Plugin names are unique case-insensitively, and `bot.use(plugin)` registers one after construction.

## Command context

```ts
import type { CommandContext } from "sparkcord";

// ctx.bot              SparkBot
// ctx.command          the definition
// ctx.userId           author / interaction user
// ctx.guildId          guild id, null in DMs
// ctx.inGuild
// ctx.channelId        channel id, or null when the payload has none
// ctx.locale           Discord locale of the invoking user (null for prefix)
// ctx.guildLocale      Discord locale of the guild (null in DMs)
// ctx.memberPermissions  Set<string> of permission names
// ctx.raw              Message or ChatInputCommandInteraction
// ctx.args             prefix args (string[])
// ctx.options          slash/prefix option map
// ctx.kind             "slash" | "prefix"
// ctx.commandType      "chat" | "user" | "message"
// ctx.targetId         right-clicked user/message id for context menus, else null
// ctx.subcommand       invoked subcommand name, or null
// ctx.subcommandGroup  invoked subcommand group name, or null
// ctx.reply(text, { ephemeral })
// ctx.defer({ ephemeral })  acknowledge first for slow commands
```

`ctx.reply()` sends the first response. If the command acknowledged early with `ctx.raw.deferReply()` (or `ctx.defer()`), the next `ctx.reply()` completes that deferred reply with `editReply()` instead of posting a second message, so the user never keeps a stale "Bot is thinking…" placeholder. After a reply was sent, further `ctx.reply()` calls use `followUp()`. `ctx.defer()` resolves `false` when there is nothing to defer (a prefix message, an expired interaction), so a slow command can always fall back to a normal reply.

If `run` throws, sparkcord catches it, replies (when `denyReplies` is on), and returns `{ ok: false, reason }` instead of crashing the process.

## Categories and help

Set `category` on a command definition and render a grouped help message from the registry. Commands without a category land in `general`; sections and command names are sorted, aliases and subcommand paths are listed next to each command (turn either off with `aliases: false` / `subcommands: false`), and slash-only and prefix-only commands are tagged, so the help never advertises an invocation that cannot run. Context menu commands are labelled as menu commands. Pass `categoryOrder` to pin categories or `fallbackCategory` to rename the uncategorised bucket.

```ts
import { renderHelp, type CommandContext, type SparkBot } from "sparkcord";

export default {
  name: "help",
  description: "List every command by category.",
  run(ctx: CommandContext) {
    const bot = ctx.bot as SparkBot;
    return ctx.reply(renderHelp(bot.commands.all(), { prefix: bot.options.prefix }));
  },
};
```

`groupCommandsByCategory()` returns the same grouping as structured sections when you want to build an embed instead of text.

## Permissions and cooldowns

Checked in this order:

1. `ownerOnly` vs `options.owners`
2. `guildOnly`
3. `permissions` (guild only; names like `BanMembers`, `ManageMessages`)
4. `botPermissions` (guild only; the same names, held by the bot itself)
5. cooldown (`command:userId`, or `command:guild:guildId` with `cooldownScope: "guild"`)

`Administrator` satisfies every entry in `permissions`, matching Discord's own
rule that the flag implies all guild permissions. discord.js reports exactly
that flag for a guild owner, so owners and full-admin roles are not rejected
by moderation commands. Names are resolved case-insensitively and by Discord
bit, the same way `default_member_permissions` is built, so `banmembers` and
`BanMembers` behave identically and aliases such as `ManageEmojisAndStickers`
match `ManageGuildExpressions`. `Administrator` does **not** satisfy `ownerOnly`
and does **not** make a guild-only command usable in DMs; import
`isAdministrator` from `sparkcord` when you need the same test in your own code.

`botPermissions` guards the other side of the same check: list the Discord permissions the command needs *the bot* to hold (for example `["ManageMessages"]`) and sparkcord verifies them before running - from `interaction.appPermissions` for slash and context menu invocations, and from the channel-scoped permissions of `guild.members.me` for prefix messages, so overwrites are honoured. A missing one replies `I am missing permission: ...` (ephemeral for interactions) instead of letting the command fail inside the discord.js call with the generic error. `Administrator` on the bot satisfies every entry, and like `permissions` it is guild-only, so a command gated this way is registered with `dm_permission: false` and does not appear in the DM picker.

For your own button, select, modal, and autocomplete handlers, `hasPermission`,
`hasAnyPermission`, `hasAllPermissions`, and `isOwner` are exported and follow
the same Administrator and case-insensitive rules as command access checks. A
malformed context (`null`, a primitive) or permission list fails closed with
`false` instead of throwing. In a handler, build the context
from the raw interaction:
`hasPermission({ inGuild: Boolean(raw.guildId), memberPermissions: new Set(raw.member?.permissions?.toArray?.() ?? []) }, "BanMembers")`.

## Slash registration

On `clientReady` (or immediately if already ready), if `autoRegister` is not `false`, sparkcord calls `application.commands.set(payload, devGuildId?)`.

- With `devGuildId`: guild commands (instant).
- Without: global commands (can take up to an hour).

Payload is built from `toSlashPayload`. You can also call `bot.registerSlash(client)` yourself after the client is ready.

When a command declares `permissions`, the payload also sets `default_member_permissions` to the OR of those Discord flags. Discord then hides the command from members who cannot use it, while `Administrator` still sees it (matching the runtime check). Commands without `permissions` stay public. An unknown permission name throws during payload build and is reported by `sparkcord validate`, so a typo cannot silently register a gated command as public.

When a command declares `guildOnly: true` or a non-empty `permissions` list, the payload sets `dm_permission: false`. Discord defaults that field to `true`, so without it the command would still appear in the DM command picker and only fail at runtime with "This command can only be used in a server." (Guild permissions do not exist in DMs, so a permission-gated command is always denied there.) Commands with neither field keep Discord's default and stay available in DMs.

## CLI

```bash
node dist/cli.js init [dir] [--force]
node dist/cli.js validate [dir] [--components <dir>] [--events <dir>] [--plugins <dir>]
node dist/cli.js --help
node dist/cli.js --version
```

`-h` and `-v` are accepted as aliases for `--help` and `--version`, including after a subcommand.

The installed `sparkcord` binary (`node_modules/.bin/sparkcord`, `npm link`, or `npx sparkcord` once published) exposes the same commands and follows the package `bin` symlink.

`init` copies `templates/basic` into `dir` (`.` if omitted). Absolute paths work. Missing template from a broken install exits `1` instead of writing a stub and claiming success.

`validate` loads a commands directory the same way the bot does, then lints every definition **without a Discord token or client**:

```bash
node dist/cli.js validate src/commands
# validate  6 command(s) OK in /home/me/bot/src/commands
```

Checks: `name` follows Discord's command-name rule (1-32 lowercase letters, numbers, `-`, `_` or `ʼ`; context menu commands are 1-32 char titles instead), `description` is 1-100 chars (required for chat-input commands, optional for context menus), `type` / `kind` / `cooldown` / `cooldownScope` / `guildOnly` / `ownerOnly` / `options` types, the `aliases` array (each entry a lowercase name of 1-32 chars, chat-input only, with no duplicates and none equal to the command name), option names and `type` values, choice shapes, permission names, duplicate command names and aliases (names are unique per command type), duplicate option names within one command, non-boolean `required` flags, and module import failures. It also enforces the limits Discord applies to command options: required options must come before optional ones, at most 25 options, at most 25 choices (only on `string`, `integer`, and `number`), option descriptions/choice names/choice values 1-100 characters, each choice `value` typed after its option (`string`, a whole `integer` within the safe-integer range, or a `number` within ±2^53), the `minValue` / `maxValue` / `minLength` / `maxLength` bounds (only on the matching option type, whole and non-negative where required, `minLength` / `maxLength` at most 6000, `maxLength` at least 1, `min <= max`), localization maps on commands, options and choices (known Discord locale codes, name values of 1-32 chars following Discord's lowercase name rule, description values of 1-100 chars, no description localizations on context menu commands), and the 8000-character combined budget Discord applies to one chat-input command's names, descriptions and choice values. Violating any of them would make `commands.set()` fail with `50035 Invalid Form Body` and drop every command, so `validate` reports it before the bot starts. With no `dir` argument it tries `src/commands` then `commands`. Exit `0` = ready to run, `1` = issues (each printed as `error <file>: <message>`). Works in CI: run it before deploying, after pulling, or in a pre-push hook.

`--components`, `--events` and `--plugins` extend the same run to the other module kinds the bot loads: component/autocomplete handler files are registered into a router exactly like `load()` does (catching a handler without `run`, an invalid or multi-segment `customId`, and two files for the same id or command), event modules are loaded like `eventsDir`, and plugin modules are registered like `pluginsDir` (catching duplicate names and non-function hooks). Each kind prints its own summary line, any issue sets the exit code to `1`, and a requested directory that does not exist is an error. When you only ask for extra kinds, a missing default `src/commands`/`commands` directory is not an error; an explicit commands path that does not exist still is.

## Intents

| Feature | Intent |
| --- | --- |
| Slash commands | `Guilds` |
| Prefix commands | `Guilds` + `GuildMessages` + **Message Content** (privileged) |
| Member cache | `GuildMembers` (not required by sparkcord itself) |

If prefix commands silently do nothing, Message Content is off in the portal.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| `Missing DISCORD_TOKEN` | Copy `.env.example` → `.env`. Node 22.6+ `npm start` loads it. |
| Slash commands missing | Set `DEV_GUILD_ID`. Wait for global, or re-invite with `applications.commands`. |
| Other commands vanished | `commands.set` replaced the list. Use `autoRegister: false` or a dedicated bot. |
| Prefix ignored | Enable Message Content Intent; include `GatewayIntentBits.MessageContent`. |
| `Duplicate command` | Two files export the same `name`. |
| Starter fails on Node 20 | Use Node 22.6+ or add `tsx` yourself. Library still supports 20 with `.js` files. |
| `Cannot import TypeScript command` | Compile, or run with `--experimental-strip-types`. |
| `commandsDir` empty | Path must exist and contain `.ts`/`.mts`/`.cts`/`.js`/`.mjs`/`.cjs` files with `name` + `run`; a missing directory fails `load()` instead of registering an empty command list. |
| `refusing to overwrite` | Directory already has `package.json`. Pass `--force` or pick another dir. |
| Command fails, logs empty | Failed commands log `[sparkcord] command <name> failed (<kind>):`; update sparkcord if that line is missing. |

## FAQ

**Does sparkcord log in for me?** No. You create the Discord.js `Client` and call `login`.

**Can I mix slash and prefix?** Yes. `kind: "both"` is the default.

**TypeScript only?** JS works. Default export a plain object with `name`, `description`, `run`.

**Tests?** `npm test` in this repo uses vitest and never opens a gateway.

**Is it on npm?** No. Clone this repo.

## License

Apache-2.0. See [LICENSE](./LICENSE).

Commercial use, modification, and distribution are permitted under the Apache License 2.0. Keep the license text with distributed copies.

<p align="center"><sub>Built by <a href="https://github.com/KodYazicam">KodYazicam</a></sub></p>
