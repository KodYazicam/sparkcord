# Migrating from raw discord.js

`sparkcord` is a thin layer on top of discord.js, not a replacement. You keep
your `Client`, your intents, and your `login()`. What moves out of your
`index.js` is the routing code: the `if (interaction.commandName === …)` chain,
the prefix parser, the cooldown `Map`, the permission checks, and the
`try/catch` around every handler.

This guide converts a typical single-file bot into command and event modules,
one piece at a time. Every snippet is plain ESM JavaScript, so it runs on Node
20+ without a build step. TypeScript users can add the exported types
(`CommandDefinition`, `CommandContext`, `EventDefinition`) from `sparkcord`.

## Before and after

A raw discord.js bot usually looks like this:

```js
client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  if (interaction.commandName === "ping") {
    await interaction.reply("Pong");
  }
  if (interaction.commandName === "ban") {
    if (!interaction.memberPermissions.has("BanMembers")) {
      return interaction.reply({ content: "Missing permission: BanMembers", ephemeral: true });
    }
    const user = interaction.options.getUser("user");
    const reason = interaction.options.getString("reason") ?? "no reason";
    await interaction.guild.bans.create(user, { reason });
    await interaction.reply(`Banned ${user.tag}: ${reason}`);
  }
});
```

With sparkcord the same behaviour is two files plus a bootstrap:

```
my-bot/
  index.js
  commands/
    ping.js
    ban.js
```

```js
// index.js
import { Client, GatewayIntentBits } from "discord.js";
import { createSparkBot } from "sparkcord";

const client = new Client({
  // Guilds covers slash commands; GuildMessages + MessageContent are needed
  // for the prefix (`!`) commands shown below. MessageContent is privileged.
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

const bot = await createSparkBot({
  client,
  commandsDir: "./commands",
  prefix: "!",
  owners: ["YOUR_USER_ID"],
  devGuildId: process.env.DEV_GUILD_ID || undefined,
});

bot.attach(client);
await client.login(process.env.DISCORD_TOKEN);
```

```js
// commands/ping.js
export default {
  name: "ping",
  description: "Pong.",
  async run(ctx) {
    return ctx.reply("Pong");
  },
};
```

```js
// commands/ban.js
export default {
  name: "ban",
  description: "Ban a member.",
  guildOnly: true,
  permissions: ["BanMembers"],
  options: [
    { name: "user", description: "Target", type: "user", required: true },
    { name: "reason", description: "Why", type: "string" },
  ],
  async run(ctx) {
    // ctx.options.user is the user's snowflake ID (a string), not a User object.
    const userId = ctx.options.user;
    const reason = ctx.options.reason ?? "no reason";
    await ctx.raw.guild.bans.create(userId, { reason });
    return ctx.reply(`Banned <@${userId}>: ${reason}`);
  },
};
```

The permission check, the ephemeral deny reply, and the option parsing are gone
from the handler because the framework does them before `run` is called.

## 1. Options

Raw discord.js reads each option by hand:

```js
const user = interaction.options.getUser("user");
const reason = interaction.options.getString("reason") ?? "none";
```

Declare them once in the definition instead:

```js
options: [
  { name: "user", description: "Target", type: "user", required: true },
  { name: "reason", description: "Why", type: "string" },
],
```

Then `ctx.options.user` and `ctx.options.reason` are filled for both slash and
prefix invocations. Supported types: `string` (default), `integer`, `boolean`,
`user`, `channel`, `role`, `mentionable`, `number`, `attachment`. Slash values
come from Discord; prefix
arguments are mapped onto the options **in order** and coerced for
`integer`/`number`/`boolean`, with the raw words kept in `ctx.args`.
`user`, `channel` and `role` options carry the resolved **ID** (a snowflake
string), not the discord.js object: use `ctx.raw.options.getUser("user")` (or the
matching `getMember`/`getChannel`/`getRole`) when you need the full object on
slash commands.

## 2. Prefix commands

Raw discord.js needs a separate `messageCreate` listener with its own parsing:

```js
client.on(Events.MessageCreate, async (message) => {
  if (!message.content.startsWith("!ping")) return;
  await message.reply("Pong");
});
```

With `prefix: "!"` on the bot, the same command file answers both
`/ping` and `!ping` because `kind` defaults to `"both"`:

```js
export default {
  name: "ping",
  description: "Pong.",
  kind: "both",   // "slash" | "prefix" | "both"
  aliases: ["p"], // prefix only: !p
  run: (ctx) => ctx.reply("Pong"),
};
```

Use `kind: "slash"` for commands that must not answer `!name`, and
`kind: "prefix"` for commands that must not be registered as slash commands.
Prefix commands need the **Message Content** intent (privileged).

### Context menu commands

Raw discord.js switches on `interaction.isUserContextMenuCommand()` and
`isMessageContextMenuCommand()`. Declare the flavour on the definition instead:

```js
export default {
  name: "Ban User", // spaces and capitals are fine for context menus
  type: "user",    // "user" -> right-click a member, "message" -> right-click a message
  guildOnly: true,
  permissions: ["BanMembers"],
  run(ctx) {
    return ctx.reply(`Banned ${ctx.targetId}`);
  },
};
```

`ctx.commandType` is `"user"` or `"message"` and `ctx.targetId` is the target's id. There is no prefix form, so context menu commands cannot have options or aliases, and their description is optional (Discord never displays it).

## 3. Permissions

The manual version:

```js
if (!interaction.memberPermissions.has("BanMembers")) {
  return interaction.reply({ content: "Missing permission: BanMembers", ephemeral: true });
}
```

becomes one field:

```js
permissions: ["BanMembers"],
guildOnly: true,
```

Checked in order: `ownerOnly` vs `owners`, `guildOnly`, `permissions`, then the
cooldown. A denied invocation never reaches `run`; with `denyReplies: true`
(default) sparkcord sends an ephemeral reply for slash and a channel reply for
prefix. Set `denyReplies: false` to render denials yourself.

Permission names resolve case-insensitively and by Discord bit, and
`Administrator` satisfies every entry, matching Discord's own rule. That also
means the slash payload sets `default_member_permissions` and
`dm_permission: false` for you, so the command is hidden from members who
cannot use it instead of failing only at runtime. (A command that declares its
own `contexts` list replaces the deprecated `dm_permission` flag - list the DM
contexts there if it should stay usable outside servers.)

## 4. Cooldowns

Raw discord.js keeps a `Map` and compares timestamps. Replace it with:

```js
cooldown: 3,          // seconds per user
cooldownScope: "user", // or "guild" to share one window per server
```

The store keys entries as `command:userId` (or `command:guild:guildId`) and
garbage-collects expired entries once it reaches 500 keys. `CooldownStore`
and `cooldownKey` are exported if you need the same behaviour in custom code.

## 5. Buttons, selects, and modals

Raw discord.js switches on the interaction type:

```js
client.on(Events.InteractionCreate, async (interaction) => {
  if (!interaction.isButton()) return;
  if (interaction.customId === "ticket_close") await closeTicket(interaction);
});
```

Register a component handler instead:

```js
bot.interactions.onComponent({
  customId: "ticket",
  async run({ raw, args }) {
    // customId "ticket_close_42" → args ["close", "42"]
    if (args[0] === "close") await closeTicket(raw);
  },
});
```

`customId` must be a single segment matching `[a-zA-Z0-9-]`; the handler is
keyed by the first `_` segment, exactly what `dispatch()` looks up. Everything
after it arrives in `args`. The same registration covers buttons, all select
menu kinds, and modals. A throwing handler is contained and logged instead of
crashing the process.

## 6. Autocomplete

In raw discord.js you answer `interaction.isAutocomplete()` yourself. With
sparkcord, mark the option and register a handler:

```js
// command definition
options: [{ name: "song", description: "Pick a track", type: "string", autocomplete: true }],
```

```js
bot.interactions.onAutocomplete({
  command: "play",
  run({ focused }) {
    // focused is the text typed into the focused option ("" when omitted)
    return tracks.filter((track) => track.startsWith(focused)).slice(0, 25);
  },
});
```

The handler runs only after the command's `ownerOnly`, `guildOnly`, and
`permissions` checks pass, so an unauthorized member gets no suggestions.
Return the choices (or call `raw.respond()` yourself); sparkcord sends a
returned array and closes the picker with an empty list otherwise. Do not
combine `autocomplete: true` with `choices` on the same option; Discord
rejects it.

## 7. Events

Raw discord.js:

```js
client.once(Events.ClientReady, (client) => console.log(`ready as ${client.user.tag}`));
```

`events/ready.js`:

```js
export default {
  // discord.js 14.16+ emits clientReady; `ready` is deprecated and removed in v15.
  name: "clientReady",
  once: true,
  run({ client }) {
    console.log(`ready as ${client.user.tag}`);
  },
};
```

Pass `eventsDir` to `createSparkBot` to load them. `once: true` uses
`client.once`; extra Discord arguments are forwarded after the context. A
throwing event module is logged and contained, so it cannot become an
unhandled rejection that kills the process.

## 8. Slash registration

Raw discord.js manually builds and sets payloads:

```js
await client.application.commands.set([
  { name: "ping", description: "Pong." },
]);
```

sparkcord builds the payload from your command files and registers it on
`ready` (or immediately if the client is already ready). With `devGuildId` it
registers guild commands, which update instantly; without it, global commands
can take up to an hour. Keep your own registration with `autoRegister: false`.

`commands.set()` **replaces** the whole command list for that scope. If you mix
sparkcord with another framework or manual payloads, either disable
auto-registration or merge the payloads yourself via `bot.slashPayload()`.

## 9. Error handling

Raw discord.js requires a `try/catch` per handler; forgetting one leaves the
interaction unacknowledged. sparkcord already:

- catches a throwing `run`, logs it, replies when `denyReplies` is on, and
  returns `{ ok: false, reason }` instead of rejecting,
- completes a deferred reply through `ctx.reply()` (it uses `editReply()`
  after `ctx.raw.deferReply()` and `followUp()` after the first reply),
- contains event, component, and autocomplete failures.

You can still use `ctx.raw` for anything the framework does not cover.

## 10. Validate before deploying

There is no gateway in the validation path, so it runs in CI without a token:

```bash
npx sparkcord validate src/commands
```

It lints names, descriptions, kinds, option shapes, choices, permissions,
duplicates, and Discord's own limits (25 options, 25 choices, 100-character
descriptions, required-before-optional). Exit code `0` means ready to run,
`1` means issues, each printed with `error`, the file path and the message.

## What stays raw discord.js

sparkcord routes commands and interactions. It does not replace the rest of
discord.js:

| Task | Keep using |
| --- | --- |
| Client, intents, login | `new Client(...)`, `client.login(token)` |
| Voice, sharding, collectors | discord.js APIs |
| Embeds, components, modals builders | `EmbedBuilder`, `ActionRowBuilder`, … |
| REST calls | `client.rest` / the guild/member managers |
| Custom gateway events | `client.on(...)` next to `bot.attach(client)` |

`ctx.raw` is the original `Message` or `ChatInputCommandInteraction`, so you
can always drop back to the discord.js API inside a handler.

## Cheat sheet

| Raw discord.js | sparkcord |
| --- | --- |
| `interaction.commandName` switch | one file per command in `commandsDir` |
| `interaction.options.getUser("user")` | `options: [{ name: "user", type: "user" }]` → `ctx.options.user` (the ID; use `ctx.raw.options.getUser("user")` for the `User`) |
| `message.content.startsWith(prefix)` | `prefix` option + `kind: "both"` |
| `interaction.isUserContextMenuCommand()` switch | `type: "user"` (or `"message"`) + `ctx.targetId` |
| `memberPermissions.has("BanMembers")` | `permissions: ["BanMembers"]` |
| Owner ID checks | `owners` + `ownerOnly: true` |
| Cooldown `Map` | `cooldown`, `cooldownScope` |
| `interaction.isButton()` switch | `bot.interactions.onComponent({ customId, run })` |
| `interaction.isAutocomplete()` | `autocomplete: true` + `onAutocomplete` |
| `client.once(Events.ClientReady)` | `events/ready.js` with `once: true` |
| Manual `commands.set()` | automatic on ready, or `autoRegister: false` |
| `try/catch` per handler | built in; returns `{ ok, reason }` |

## Further reading

- [API reference](./API.md) for every exported type and helper.
- [`examples/basic-bot`](../examples/basic-bot) for a runnable non-TypeScript bot.
- [README](../README.md) for the full command, event, and permission reference.
