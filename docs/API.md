# API reference

Everything exported from the package root (`import { ... } from "sparkcord"`).
Entry points are grouped the same way as `src/index.ts`. Type-only exports are
marked **type**.

The English [README](../README.md) is the guide; this file is the lookup table.

## Core

### `SparkBot`

```ts
new SparkBot(options: SparkOptions)
```

The framework instance. It owns the command registry, the cooldown store, the
interaction router, and the loaded events. Constructing it does nothing else:
call `load()` (or use `createSparkBot`) and then `attach(client)`. Throws when
`options` is not an object (plain JavaScript callers reach it untyped).

| Member | Description |
| --- | --- |
| `options` | The resolved options. `commandsDir` is required; `prefix` defaults to `"!"`. |
| `commands` | The [`CommandRegistry`](#commandregistry). |
| `cooldowns` | The [`CooldownStore`](#cooldownstore). |
| `interactions` | The [`InteractionRouter`](#interactionrouter). |
| `plugins` | The [`PluginRegistry`](#pluginregistry). |
| `use(plugin)` | Registers a [`SparkPlugin`](#sparkplugin-type). Call it before `load()` so the plugin's `setup` hook runs. Returns `this`. |
| `events` | Loaded event modules (`LoadedEvent[]`). |
| `ready` | `true` once the attached client emitted `clientReady` (or the event named by `readyEvent`). |
| `load()` | Loads command modules from `options.commandsDir`, events from `options.eventsDir`, component/autocomplete handlers from `options.componentsDir`, and plugins from `options.pluginsDir` when set, then runs every plugin's `setup` hook. Rejects when one of those paths is missing or not a directory, or a plugin fails to register or set up. Resolves to `this`. |
| `slashPayload()` | The Discord application-command payloads for every slashable command. |
| `registerSlash(client?)` | Calls `client.application.commands.set(payload, devGuildId?)`. Rejects when the client is not ready yet, or when a command type exceeds its per-scope cap (100 CHAT_INPUT, 15 USER, 15 MESSAGE) because Discord rejects the whole payload. |
| `attach(client?)` | Wires `interactionCreate`, `messageCreate`, loaded events, and slash registration on `clientReady` (or the event named by `readyEvent`). Registration is skipped with a warning when there is nothing slashable, so an empty payload never wipes the command list. Returns `this`. Attaching the same client twice is a no-op. |
| `handleInteraction(raw)` | Routes one interaction. Resolves to an [`InvokeResult`](#invokeresult-type). Autocomplete interactions are answered with an empty choice list when no handler is registered or the handler fails. A payload it cannot read resolves to `{ ok: false, reason: "malformed-interaction" }` instead of rejecting. |
| `handleMessage(raw)` | Parses one message as a prefix command. Resolves to an [`InvokeResult`](#invokeresult-type). Permission checks use the channel-scoped member permissions discord.js exposes on the message (`channel.permissionsFor(member)`, so overwrites are honoured), falling back to `member.permissions` for mocks, DMs, and partial messages. A payload it cannot read resolves to `{ ok: false, reason: "malformed-message" }` instead of rejecting. |
| `invoke(name, ctx)` | Runs a command after the permission and cooldown checks. Used by both entry points. The context is normalised to the documented `CommandContext` shape; a nullish, primitive or array context is rejected with an error. |

```ts
import { Client, GatewayIntentBits } from "discord.js";
import { createSparkBot } from "sparkcord";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const bot = await createSparkBot({ client, commandsDir: "./src/commands" });
bot.attach(client);
await client.login(process.env.DISCORD_TOKEN);
```

### `createSparkBot`

```ts
createSparkBot(options: SparkOptions): Promise<SparkBot>
```

Constructs a [`SparkBot`](#sparkbot) and awaits `load()`, so commands and
events are ready before it resolves.

### `InvokeResult` **type**

```ts
interface InvokeResult {
  ok: boolean;
  reason?: string;
  remainingMs?: number;
  value?: unknown;
}
```

What `handleInteraction`, `handleMessage` and `invoke` resolve to. `ok: false`
with a `reason` covers denials (`"cooldown"`, a permission message,
`"unknown"`, `"not-command"`, `"bot"`, ...). `remainingMs` is set for cooldown
denials; `value` is whatever the command's `run` returned.

## Commands

### `CommandRegistry`

```ts
new CommandRegistry()
```

Maps command names and aliases to loaded commands.

- `register(command: LoadedCommand): void` - adds one command. Throws on a
  duplicate name, an alias that collides with a command or another alias, or a
  malformed `aliases` field. A rejected registration changes nothing.
- `resolve(name: string, type?: CommandType): LoadedCommand | undefined` -
  name or alias, case-insensitive. `type` defaults to `"chat"`; aliases exist
  only for chat-input commands. Names are unique per type, matching Discord, so
  a chat `report` and a USER `Report` are separate commands.
- `all(): LoadedCommand[]` - registered commands in insertion order.
- `slashable(): CommandDefinition[]` - every command whose `kind` is not
  `"prefix"` (chat-input and context menu commands).
- `prefixable(name: string): LoadedCommand | undefined` - resolves `name` and
  drops commands whose `kind` is `"slash"` or whose `type` is a context menu.

### `CommandDefinition` **type**

```ts
interface CommandDefinitionBase<Ctx = CommandContext> {
  name: string;
  nameLocalizations?: Partial<Record<DiscordLocale, string>>;
  descriptionLocalizations?: Partial<Record<DiscordLocale, string>>;
  kind?: "slash" | "prefix" | "both";
  category?: string;
  cooldown?: number;
  cooldownScope?: CooldownScope;
  guildOnly?: boolean;
  ownerOnly?: boolean;
  nsfw?: boolean;
  contexts?: InteractionContext[];
  integrationTypes?: IntegrationType[];
  permissions?: string[];
  botPermissions?: string[];
  options?: CommandOption[];
  aliases?: string[];
  run: (ctx: Ctx) => unknown | Promise<unknown>;
}

type CommandDefinition<Ctx = CommandContext> =
  | (CommandDefinitionBase<Ctx> & { type?: "chat"; description: string })
  | (CommandDefinitionBase<Ctx> & { type: "user" | "message"; description?: string });
```

The default export of a command module. For chat-input commands `name` follows
Discord's naming rule (1-32 lowercase letters, numbers, `-`, `_` or `ʼ`) and
`description` is required (1-100 chars);
context menu commands may use spaces and capitals in `name`, and Discord never
displays their `description`, so it is optional there. `type` defaults to
`"chat"` - see [`CommandType`](#commandtype-type). `cooldown` is seconds,
`aliases` are prefix-only, and `permissions` are Discord permission names such
as `"BanMembers"`; `botPermissions` requires the same names of the bot itself
(see [`checkCommandAccess`](#checkcommandaccess)). `kind` defaults to `"both"`. `nsfw: true` marks a chat-input
command as age-restricted (Discord's `nsfw` field); context menu commands
cannot set it. `contexts` and `integrationTypes` are sent as Discord's
`contexts` / `integration_types` fields (see
[`InteractionContext`](#interactioncontext-type) and
[`IntegrationType`](#integrationtype-type)); declaring `contexts` replaces the
derived `dm_permission`, and `validate` rejects a DM context on a `guildOnly`
or permission-gated command because the runtime always denies it there.

`nameLocalizations` / `descriptionLocalizations` map a
[`DiscordLocale`](#discordlocale-type) to the text Discord shows for that
language (sent as `name_localizations` / `description_localizations`).
Localized names are 1-32 chars following Discord's name rule (lowercase where
a lowercase variant exists) and localized descriptions 1-100;
`descriptionLocalizations` exists for chat-input commands only, because
Discord has no description for context menu commands. Prefix commands always
use the canonical `name` - localizations are display-only in Discord's UI.

### `CommandContext` **type**

```ts
interface CommandContext {
  bot: SparkBot;
  command: CommandDefinition<CommandContext>;
  userId: string;
  guildId: string | null;
  inGuild: boolean;
  channelId: string | null;
  locale: DiscordLocale | null;
  guildLocale: DiscordLocale | null;
  memberPermissions: Set<string>;
  raw: unknown;
  args?: string[];
  options: Record<string, unknown>;
  kind: "slash" | "prefix";
  commandType: CommandType;
  targetId: string | null;
  subcommand: string | null;
  subcommandGroup: string | null;
  reply: (content: string, extra?: { ephemeral?: boolean }) => Promise<unknown> | unknown;
  defer: (extra?: { ephemeral?: boolean }) => Promise<boolean>;
}
```

What `run(ctx)` receives. `raw` is the discord.js `Message` or
`ChatInputCommandInteraction` (a context menu interaction for `type: "user"` /
`"message"` commands); `commandType` is `"chat"` for slash and prefix
invocations and `"user"` / `"message"` for context menus, where `targetId` is
the id of the right-clicked user or message (`null` otherwise). `options` is filled from
`interaction.options.data` on slash and from positional arguments on prefix;
`args` keeps every prefix word after the command name (mapping options does
not consume them). `subcommand` / `subcommandGroup` name the invoked
subcommand branch (`/admin ban` -> `"ban"`, group `"admin"`) or are `null` for
a flat command. `locale` and `guildLocale` are the invoking user's and the
guild's Discord locales (values from [`DISCORD_LOCALES`](#discord_locales)),
normalised to `null` for a prefix message, a DM, an unknown code, or an
unreadable field. `defer()` acknowledges a slash interaction (see
[`deferTo`](#deferto)): after it resolves `true`, the next `reply()` completes
the deferred reply through `editReply()`.

### `CommandKind` **type**

`"slash" | "prefix" | "both"` - which entry points a command answers.

### `CommandType` **type**

`"chat" | "user" | "message"` - Discord's application-command type. `"chat"`
(default) is a normal slash command; `"user"` and `"message"` register
right-click context menu commands on a member or a message. Context menu
commands are interactions only: `prefixable()` refuses them, they cannot have
options or aliases, and their handler receives `ctx.commandType` and
`ctx.targetId`. Context menu commands accept names with spaces and capitals,
and their description is optional because Discord does not display one. Names
are unique per type, so a chat `report` and a USER `Report` can coexist.

### `InteractionContext` **type**

`"guild" | "botDm" | "privateChannel"` - one of Discord's interaction contexts
for the `contexts` command field: a server, a DM with the app's bot user, or a
group DM. A command that declares `contexts` no longer sends the deprecated
`dm_permission` field, so list the DM contexts explicitly to stay available
there.

### `IntegrationType` **type**

`"guildInstall" | "userInstall"` - one of Discord's installation contexts for
the `integration_types` command field: a bot installed in a server, or an app
installed on a user account that works wherever that user is.

### `CommandOption` **type**

```ts
interface CommandOption {
  name: string;
  description: string;
  type?:
    | "string"
    | "integer"
    | "boolean"
    | "user"
    | "channel"
    | "role"
    | "mentionable"
    | "number"
    | "attachment"
    | "subcommandGroup"
    | "subcommand";
  required?: boolean;
  nameLocalizations?: Partial<Record<DiscordLocale, string>>;
  descriptionLocalizations?: Partial<Record<DiscordLocale, string>>;
  choices?: Array<{
    name: string;
    value: string | number;
    nameLocalizations?: Partial<Record<DiscordLocale, string>>;
  }>;
  autocomplete?: boolean;
  minValue?: number;
  maxValue?: number;
  minLength?: number;
  maxLength?: number;
  channelTypes?: number[];
  options?: CommandOption[];
}
```

One entry of `CommandDefinition.options`. `type` defaults to `"string"`.
`autocomplete` is only valid on `string`, `integer` and `number` options, and
cannot be combined with `choices`.

Each choice may set `nameLocalizations` (1-100 chars per locale), sent as
Discord's `name_localizations` so the picker label is translated while
`value` stays the key that slash values and prefix words are matched against.

`minValue` / `maxValue` are Discord's `min_value` / `max_value` for
`integer` and `number` options; `minLength` / `maxLength` are `min_length` /
`max_length` for `string` options (`minLength` / `maxLength` at most 6000,
`maxLength` at least 1). They are sent in the slash payload only when set,
enforced by `validate` (right option type, whole numbers where Discord
requires them, safe-integer range for `integer` and ±2^53 for `number`,
`min <= max`, not on subcommands), and applied to prefix arguments by
[`checkPrefixInvocation`](#checkprefixinvocation).

`channelTypes` restricts a `channel` option's picker to Discord's numeric
channel types (0 text, 2 voice, 4 category, 5 announcement, 10-12 threads,
13 stage, 15 forum, 16 media, ...). It is sent as `channel_types` only for a
channel option with a non-empty list; `validate` rejects it on other option
types, non-array values, empty lists, and unknown or non-integer entries.
Prefix invocations are unaffected: a message has no channel object to
resolve, so the word stays a string.

`subcommandGroup` and `subcommand` build Discord's nested commands
(`/admin member ban`): a group may only contain subcommands and only appears at
the top level, a subcommand may contain regular options, and `options` holds
their children. `required`, `choices` and `autocomplete` are rejected on
subcommands, subcommands cannot be mixed with regular options at the same
level, and nesting stops at group -> subcommand.

## Loading

### `loadCommands`

```ts
loadCommands(
  dir: string,
  importer?: (url: string) => Promise<unknown>,
  onError?: (file: string, error: unknown) => void,
): Promise<LoadedCommand[]>
```

Walks `dir` recursively, imports every `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`
or `.cts` module (skipping `*.d.ts`, `*.d.mts`, `*.d.cts`, `*.test.*` and
`*.spec.*`), unwraps `default`, `command` /
`event`, or a module namespace with `name` and `run`, and rejects with a clear
error when a module has no `name` or `run`. `importer` is
the injection point for tests. Passing `onError` turns a failing module into a
callback instead of a rejection, so the remaining files still load; the runtime
omits it and fails fast.

### `loadEvents`

```ts
loadEvents(
  dir: string,
  importer?: (url: string) => Promise<unknown>,
  onError?: (file: string, error: unknown) => void,
): Promise<LoadedEvent[]>
```

Same as [`loadCommands`](#loadcommands) for event modules: each file must
export `{ name, run }`, and `once` is optional.

### `loadInteractionHandlers`

```ts
loadInteractionHandlers(
  dir: string,
  importer?: (url: string) => Promise<unknown>,
  onError?: (file: string, error: unknown) => void,
): Promise<LoadedInteractionHandler[]>
```

Loads button/select/modal and autocomplete handlers from `dir`, one handler
per module, using the same walk, import and `onError` rules as
[`loadCommands`](#loadcommands). A module that sets `customId` is a component
handler; a module that sets `command` is an autocomplete handler; setting both
or neither is rejected with the file path, as is a missing `run` function.
`component` and `autocomplete` named exports work like `command` does for
command modules.

### `loadPlugins`

```ts
loadPlugins(
  dir: string,
  importer?: (url: string) => Promise<unknown>,
  onError?: (file: string, error: unknown) => void,
): Promise<LoadedPlugin[]>
```

Loads plugin modules from `dir`, one plugin per module, using the same walk,
import and `onError` rules as [`loadCommands`](#loadcommands). `default` and
`plugin` exports are accepted, and a module without a valid `name` or with a
non-function hook is rejected with its file path.

### `listModules`

```ts
listModules(dir: string): string[]
```

Every loadable command/event file path under `dir`, sorted. Hidden files and
directories are skipped, and a missing directory or a non-string path returns
`[]`.

### `LoadedCommand` **type**

```ts
interface LoadedCommand {
  definition: CommandDefinition;
  path: string;
}
```

### `LoadedEvent` **type**

```ts
interface LoadedEvent {
  definition: EventDefinition;
  path: string;
}
```

### `LoadedInteractionHandler` **type**

```ts
type LoadedInteractionHandler =
  | { kind: "component"; handler: ComponentHandler; path: string }
  | { kind: "autocomplete"; handler: AutocompleteHandler; path: string };
```

One handler returned by `loadInteractionHandlers()`, tagged with its kind and
the file that produced it.

### `EventDefinition` **type**

```ts
interface EventDefinition<Ctx = unknown> {
  name: string;
  once?: boolean;
  run: (ctx: Ctx, ...args: unknown[]) => unknown | Promise<unknown>;
}
```

`name` is any discord.js client event. `once: true` uses `client.once`. The
handler receives `{ bot, client }` as `ctx`, followed by the Discord arguments.
A throwing or rejecting event handler is logged and contained; it never becomes
an unhandled rejection.

## Permissions

### `checkCommandAccess`

```ts
checkCommandAccess(
  command: CommandDefinition,
  ctx: { userId: string; inGuild: boolean; memberPermissions?: Set<string>; botPermissions?: Set<string> },
  owners?: string[],
): string | null
```

Returns `null` when the member may run the command, or a human-readable denial
message. Checks `ownerOnly`, then `guildOnly`, then `permissions`, then
`botPermissions` (the permissions the bot itself must hold: a missing one
returns `I am missing permission: ...`).
`Administrator` satisfies every permission on either side. Unknown permission
names fail closed. It only reads the fields above, so it is safe to call from
component or autocomplete handlers.

### `isAdministrator`

```ts
isAdministrator(permissions?: Set<string>): boolean
```

Case-insensitive test for Discord's `Administrator` flag in a set of permission
names.

### `hasPermission`

```ts
hasPermission(
  ctx: { inGuild: boolean; memberPermissions?: Set<string> },
  permission: string,
): boolean
```

Guild permission check shared by commands, components, and user code.
`Administrator` implies every permission; a DM never satisfies a guild
permission because there is no member permission set to check. Unknown
permission names fail closed.

### `hasAnyPermission`

```ts
hasAnyPermission(
  ctx: { inGuild: boolean; memberPermissions?: Set<string> },
  permissions: readonly string[],
): boolean
```

True when the member holds at least one of `permissions`. `Administrator`
satisfies every named permission; an empty list is `false`. Follows the same
guild and case-insensitive rules as `hasPermission`, and ignores non-string
entries from an untyped caller. A non-array `permissions` value is rejected
(`false`).

### `hasAllPermissions`

```ts
hasAllPermissions(
  ctx: { inGuild: boolean; memberPermissions?: Set<string> },
  permissions: readonly string[],
): boolean
```

True when the member holds every one of `permissions`. `Administrator`
satisfies every named permission; an empty list is `true`, vacuously, like
`Array.prototype.every`. Follows the same guild and case-insensitive rules as
`hasPermission`, and ignores non-string entries from an untyped caller. A
non-array `permissions` value is rejected (`false`) instead of being treated as
an empty list, so a malformed gate never passes.

### `isOwner`

```ts
isOwner(userId: string, owners?: string[]): boolean
```

True when `userId` is listed in the bot's owner ids. A non-array `owners`
value is rejected.

### `PermissionContext` **type**

```ts
interface PermissionContext {
  userId: string;
  inGuild: boolean;
  memberPermissions?: Set<string>;
  botPermissions?: Set<string>;
}
```

The fields `checkCommandAccess` reads from a slash interaction, prefix
message, or component handler.

## Cooldowns

### `CooldownStore`

```ts
new CooldownStore()
```

A small in-memory key -> expiry map with garbage collection.

- `remaining(key: string, seconds: number, now?: number): number` - the
  milliseconds left for `key`, or `0` after starting a fresh window of
  `seconds`. `now` is injectable for tests.
- `clear(key?: string): void` - drops one key, or every key when omitted.
- `size: number` - entries currently tracked; expired keys stay until the next
  `remaining()` call prunes them.

Expired entries are pruned once the store reaches 500 keys.

### `CooldownScope` **type**

`"user" | "guild" | "channel"` - the bucket a command cooldown uses. `user`
(default) keeps one window per member; `guild` shares one window between every
member of a guild, and `channel` between everyone using one channel. Both
shared scopes fall back to the user bucket when their id is missing (DMs for
`guild`, a payload without a channel for `channel`).

### `cooldownKey`

```ts
cooldownKey(
  command: string,
  userId: string,
  scope?: CooldownScope,
  guildId?: string | null,
  commandType?: CommandType,
  channelId?: string | null,
): string
```

Builds the bucket key: `command:userId` for the default `user` scope,
`command:guild:guildId` when `scope` is `"guild"` and a guild id is available,
or `command:channel:channelId` when `scope` is `"channel"` and a channel id is
available. Chat-input commands keep that exact shape; a USER/MESSAGE command
prefixes the key with its type (`user:report:123`), because it is a different
Discord command even when the name matches.

## Locales

### `DISCORD_LOCALES`

```ts
const DISCORD_LOCALES: readonly string[]
```

Every locale code Discord accepts in command localizations, exactly as the API
spells them (`"de"`, `"es-ES"`, `"tr"`, ...). Iterate it to build a settings
picker or to check a hand-written config.

### `isDiscordLocale`

```ts
isDiscordLocale(value: unknown): value is DiscordLocale
```

True for an exact locale code. The API is case-sensitive, so `"DE"` and
`"de-DE"` are rejected.

### `DiscordLocale` **type**

The union of [`DISCORD_LOCALES`](#discord_locales) entries - the key type of
`nameLocalizations` / `descriptionLocalizations` on commands, options and
choices.

## Help

### `renderHelp`

```ts
renderHelp(commands: Iterable<HelpInput>, options?: HelpOptions): string
```

Renders a Discord-ready help block grouped by category. It accepts plain
command definitions or registry entries, so
`renderHelp(bot.commands.all(), { prefix: bot.options.prefix })` works
directly. Sections and command names are sorted deterministically; `title`,
`prefix`, `aliases`, `emptyText`, `categoryOrder` and `fallbackCategory`
customise the output. Chat-input commands with `kind: "slash"` / `"prefix"` are
tagged `(slash only)` / `(prefix only)`, context menu commands are labelled
`(user menu)` / `(message menu)`, and a command with subcommands lists their
invoked paths (`(subcommands: \`ban\`, \`member ban\`)`) unless
`subcommands: false` is passed.

### `groupCommandsByCategory`

```ts
groupCommandsByCategory(
  commands: Iterable<HelpInput>,
  options?: HelpOptions,
): HelpSection[]
```

Groups commands by their `category` field (trimmed, case-insensitive) and
returns structured sections for embeds or custom rendering. Commands without a
category land in `fallbackCategory` (`"general"` by default).

### `HelpInput` **type**

`CommandDefinition | { definition: CommandDefinition }` - a plain definition or
a registry entry.

### `HelpCommand` **type**

```ts
interface HelpCommand {
  name: string;
  description: string;
  aliases: string[];
  kind: "slash" | "prefix" | "both";
  type: CommandType;
  subcommands: string[];
}
```

One command inside a rendered section. `type` is `"chat"` for typed commands and
`"user"` / `"message"` for context menu commands; their `kind` is normalised to
`"slash"` and `renderHelp()` tags them `(user menu)` / `(message menu)` instead
of listing aliases. `subcommands` holds the invoked subcommand paths under the
command (`["ban", "member ban"]`), so a command that only runs through them is
still discoverable.

### `HelpSection` **type**

```ts
interface HelpSection {
  category: string;
  commands: HelpCommand[];
}
```

A category with its commands.

### `HelpOptions` **type**

```ts
interface HelpOptions {
  prefix?: string;
  title?: string;
  fallbackCategory?: string;
  categoryOrder?: readonly string[];
  aliases?: boolean;
  subcommands?: boolean;
  emptyText?: string;
}
```

Options accepted by both help helpers. `aliases` and `subcommands` default to
`true`; set either to `false` to keep the rendered lines short.

## Slash and prefix helpers

### `toSlashPayload`

```ts
toSlashPayload(command: CommandDefinition): Record<string, unknown>
```

The Discord application-command payload for one command. It maps option types,
keeps `autocomplete` when set, sends a choice's `name_localizations` when set,
maps `contexts` / `integrationTypes` to Discord's numeric `contexts` /
`integration_types` when set, sets `dm_permission: false` for `guildOnly`, a
non-empty `permissions` list, or a non-empty `botPermissions` list (unless the
command declares its own `contexts`, which supersede the deprecated field), and
sets `default_member_permissions` from `permissions` (throwing on an unknown
permission name). A malformed `permissions` or `botPermissions` value throws
instead of registering the command with a gate that cannot be checked. Context
menu commands (`type: "user"` / `"message"`) become Discord types 2 / 3 with
just a name and type - description, options and subcommands are omitted - while
keeping the `contexts` / `dm_permission` / `default_member_permissions` rules
above.

### `parsePrefixArgs`

```ts
parsePrefixArgs(content: string, prefix: string): { name: string; args: string[] } | null
```

Splits `!ban 123 spam` into `{ name: "ban", args: ["123", "spam"] }`. Returns
`null` when the content does not start with `prefix` or has no command name.
The name is lowercased.

Arguments may be quoted: `!say "hello world"` yields one argument
`"hello world"`, single quotes work at the start of an argument (an apostrophe
inside a word stays literal), and a backslash escapes the next character inside
double quotes. Unquoted input splits on whitespace exactly as before, and an
unterminated quote keeps what was read.

### `optionsFromSlash`

```ts
optionsFromSlash(raw: unknown): Record<string, unknown>
```

Reads `interaction.options.data` into a plain name -> value object. For a
subcommand invocation it descends into the invoked branch first, so the map
holds the leaf options rather than the nested subcommand object. Every option
name becomes an own enumerable property, including `__proto__`, so a legal
Discord option name never disappears or rewrites the map's prototype.

### `optionsFromPrefix`

```ts
optionsFromPrefix(args: string[], spec?: CommandOption[]): Record<string, unknown>
```

Maps positional words onto the option spec in order. `integer`/`number` values
are coerced only within Discord's range (safe integers; ±2^53 for numbers) and
otherwise stay strings, `boolean` accepts `1`, `true`, `yes`, `on` (and `0`,
`false`, `no`, `off`), and everything else stays a string - an unrecognised
boolean token is kept as written instead of silently becoming `false`, so
[`checkPrefixInvocation`](#checkprefixinvocation) can report it. `user`,
`role`, `channel` and `mentionable` options resolve a Discord mention to its id
(`<@123>` / `<@!123>` / `<@&123>` / `<#123>` -> `"123"`), the same value Discord
sends for that option on slash; `mentionable` accepts a user or role mention,
and anything that is not a matching mention stays exactly as typed. Missing
arguments are omitted. Like [`optionsFromSlash`](#optionsfromslash), every
option name (even `__proto__`) is stored as an own property of a normal object.

### `subcommandsFromSlash`

```ts
subcommandsFromSlash(raw: unknown): { subcommand: string | null; subcommandGroup: string | null }
```

Walks the nested `options.data` Discord sends for a subcommand invocation and
returns the invoked subcommand and group names (`null` when the command has
neither).

### `parsePrefixInvocation`

```ts
parsePrefixInvocation(args: string[], spec?: CommandOption[]): PrefixInvocation
```

The prefix counterpart of the two helpers above: when `spec` defines
subcommands (or groups), it consumes the matching words (`!admin member ban 42`
-> group `member`, subcommand `ban`) and maps the remaining arguments onto that
subcommand's options. A command without subcommands behaves exactly like
[`optionsFromPrefix`](#optionsfromprefix).

### `PrefixInvocation` **type**

```ts
interface PrefixInvocation {
  subcommand: string | null;
  subcommandGroup: string | null;
  options: Record<string, unknown>;
}
```

### `checkPrefixInvocation`

```ts
checkPrefixInvocation(args: string[], spec?: CommandOption[]): PrefixInvocationCheck
```

Parses the invocation exactly like
[`parsePrefixInvocation`](#parseprefixinvocation) and additionally reports what
would make it fail at runtime: a missing required option of the invoked
subcommand branch, a value outside the declared `choices`, a non-integer for an
`integer` option, a non-number for a `number` option, a `boolean` token that is
not true/false/yes/no/on/off/1/0, an unknown subcommand, or a subcommand group
used without its subcommand.

`SparkBot` applies it to every prefix command: an invalid invocation replies
with the aggregated message (unless `denyReplies: false`) and resolves to
`{ ok: false, reason: "usage" }` before a cooldown is consumed. Slash
invocations are not checked - Discord validates them before they reach the bot.

### `PrefixInvocationCheck` **type**

```ts
interface PrefixInvocationCheck extends PrefixInvocation {
  issues: string[];
}
```

The parsed invocation plus its usage problems; `issues` is empty when the
invocation is usable.

### `replyTo`

```ts
replyTo(raw: unknown, content: string, extra?: { ephemeral?: boolean }): Promise<unknown>
```

Replies to a message or interaction without throwing: it uses `editReply` for a
deferred interaction, `followUp` after an acknowledgement, `reply` otherwise,
and falls back to `channel.send`. Errors are swallowed, so callers never need a
try/catch around a denial reply.

### `deferTo`

```ts
deferTo(raw: unknown, extra?: { ephemeral?: boolean }): Promise<boolean>
```

Acknowledges an interaction so Discord stops its loading state, without
throwing. Calls `deferReply()` when the payload has one and resolves `true` on
success; a prefix message, an already acknowledged or expired interaction, and
an unreadable payload resolve `false`, so the caller can still reply normally.
The pair `await deferTo(raw); ...; await replyTo(raw, text)` completes the
deferred reply with `editReply()`.

## Interactions

### `InteractionRouter`

```ts
new InteractionRouter()
```

Routes button, select-menu, modal and autocomplete interactions by id.

- `components: Map<string, ComponentHandler>` - keyed by the lowercased first
  `customId` segment.
- `autocomplete: Map<string, AutocompleteHandler>` - keyed by the lowercased
  command name.
- `onComponent(handler: ComponentHandler): this` - registers a component
  handler under the first `customId` segment. Throws when `customId` contains a
  second `_` segment, uses characters outside `[a-zA-Z0-9-]`, or already has a
  handler (ids are case-insensitive), since `dispatch()` could never match such
  a handler or would silently shadow the first one.
- `onAutocomplete(handler: AutocompleteHandler): this` - registers an
  autocomplete handler. Throws for a duplicate command name
  (case-insensitive), matching the component registry.
- `dispatch(raw: unknown, bot: unknown): Promise<{ ok: boolean; reason?: string; value?: unknown }>` -
  runs the matching handler. Misses report `"bad-custom-id"`, `"no-component"`,
  `"no-autocomplete"`, or the interaction kind.

```ts
bot.interactions.onComponent({
  customId: "ticket",
  async run({ args, memberPermissions, reply }) {
    await reply(`ticket ${args[0] ?? ""} (${memberPermissions.size} permissions)`);
  },
});

bot.interactions.onAutocomplete({
  command: "ban",
  async run({ focused, respond }) {
    await respond([{ name: `${focused} user`, value: "123" }]);
  },
});
```

### `ComponentHandler` **type**

```ts
type ComponentHandler = {
  customId: string;
  run: (ctx: ComponentContext) => unknown | Promise<unknown>;
};
```

### `ComponentContext` **type**

```ts
interface ComponentContext extends HandlerContextBase {
  raw: unknown;
  customId: string;
  args: string[];
  values: string[];
  fields: Record<string, string>;
  bot: SparkBot;
  reply: (content: string, extra?: { ephemeral?: boolean }) => Promise<unknown>;
  defer: (extra?: { ephemeral?: boolean }) => Promise<boolean>;
}
```

`args` is everything after the first `customId` segment, split on `_`.
`values` holds a select menu's chosen values (`[]` for buttons and modals) and
`fields` maps a modal's submitted text inputs by customId (`{}` otherwise).
`reply` goes through the same never-throwing helper as the command context, so
a handler never needs a try/catch around it; `defer` acknowledges the
interaction first and resolves `false` when that is not possible.

### `AutocompleteHandler` **type**

```ts
type AutocompleteHandler = {
  command: string;
  run: (ctx: AutocompleteContext) => unknown | Promise<unknown>;
};
```

### `AutocompleteContext` **type**

```ts
interface AutocompleteContext extends HandlerContextBase {
  raw: unknown;
  commandName: string;
  subcommand: string | null;
  subcommandGroup: string | null;
  focused: string;
  focusedOption: { name: string; type: number | null; value: string } | null;
  bot: SparkBot;
  respond: (choices: unknown[]) => Promise<unknown>;
}
```

`commandName` is the command being completed, and `subcommand` /
`subcommandGroup` name the invoked branch (both `null` for a flat command), so
one handler per command can branch on `/admin ban` vs `/admin kick`.
`focused` is the text typed into the focused option (`""` when Discord omits
it), and `focusedOption` adds that option's name, Discord type number and typed
value when the resolver exposes the full option object (`null` otherwise).
`run` may return an array of choices and sparkcord acknowledges the
interaction with it; returning nothing still closes the picker with an empty
list, and a handler that answered through `raw.respond()` itself keeps working
even though the fallback acknowledgement then fails. `respond()` acknowledges
the picker directly and ignores an expired or already-acknowledged call.

### `HandlerContextBase` **type**

```ts
interface HandlerContextBase {
  guildId: string | null;
  inGuild: boolean;
  channelId: string | null;
  locale: DiscordLocale | null;
  guildLocale: DiscordLocale | null;
  memberPermissions: Set<string>;
  userId: string | null;
}
```

The facts every handler context shares. `guildId` is `null` in DMs,
`inGuild` mirrors it, `channelId` is the channel of the interaction (`null`
when the payload has none), `locale` / `guildLocale` are the interacting user's
and the guild's Discord locales (a value from `DISCORD_LOCALES`, or `null` for a
DM, an unknown code, or an unreadable field), `memberPermissions` comes from the interaction payload
(channel overwrites included, failing closed on a malformed value), and
`userId` is the member who triggered the interaction. The exported
`hasPermission`, `hasAnyPermission`, `hasAllPermissions` and `isOwner` helpers
accept these fields directly.

### `interactionKind`

```ts
interactionKind(raw: unknown): "slash" | "button" | "select" | "modal" | "autocomplete" | "unknown"
```

Classifies a discord.js interaction (or a mock) using its predicates, falling
back to the raw `type` number.

### `customIdHead`

```ts
customIdHead(raw: unknown): string | null
```

The lowercased first segment of `customId`, or `null` when it is missing or not
1-64 chars of `[a-zA-Z0-9-]`.

### `InteractionKind` **type**

`"slash" | "button" | "select" | "modal" | "autocomplete" | "unknown"`.

## Plugins

### `PluginRegistry`

```ts
new PluginRegistry()
```

The plugins registered on a bot, in hook order. `SparkBot` owns one as
`bot.plugins`; the class is exported so a plugin host can be built or tested
without a full bot.

- `use(plugin: SparkPlugin): this` - validates and registers one plugin.
  Throws on a non-object, a missing/empty/non-string `name`, a non-function
  hook, or a name that is already taken (case-insensitively).
- `has(name: string): boolean` - whether that name is registered.
- `all(): SparkPlugin[]` - registered plugins in hook order.
- `size: number` - how many are registered.
- `setup(bot)`, `ready(bot, client)`, `interaction(raw, bot)`, `message(raw, bot)`,
  `command(result, info, bot)` - run the matching hooks in order. `setup`
  rejects on failure; the runtime hooks log and contain a failure.
  `interaction` / `message` resolve to `false` when a plugin vetoed routing.

### `SparkPlugin` **type**

```ts
interface SparkPlugin {
  name: string;
  setup?(bot: SparkBot): unknown;
  onReady?(bot: SparkBot, client: SparkClientLike): unknown;
  onInteraction?(interaction: unknown, bot: SparkBot): unknown;
  onMessage?(message: unknown, bot: SparkBot): unknown;
  onCommand?(result: InvokeResult, info: PluginCommandInfo, bot: SparkBot): unknown;
}
```

Every hook is optional and runs in registration order. `setup` runs once during
`SparkBot.load()` (after commands, events and components) and may register
commands or interaction handlers on the bot; a failing setup rejects the load.
`onReady` runs once per attached client when it becomes ready. `onInteraction`
and `onMessage` run before any routing: returning `false` stops processing and
`handleInteraction`/`handleMessage` resolve to `{ ok: false, reason: "plugin" }`.
A veto skips the framework handler, so the vetoing plugin is responsible for
answering Discord if the user should see a reply. `onCommand` runs after every
`invoke()` with its result and cannot change it. Errors in the runtime hooks are
logged as `[sparkcord] plugin <name> <hook> failed:` and never crash the bot.

```ts
import type { SparkPlugin } from "sparkcord";

export default {
  name: "audit",
  setup(bot) {
    bot.commands.register({ definition: auditCommand, path: "audit" });
  },
  onInteraction(interaction) {
    if (isDangerous(interaction)) return false; // stop routing
  },
  onCommand(result, info) {
    console.log(info.name, result.ok);
  },
} satisfies SparkPlugin;
```

### `PluginCommandInfo` **type**

```ts
interface PluginCommandInfo {
  name: string;
  kind: "slash" | "prefix";
  userId: string;
  guildId: string | null;
  raw: unknown;
}
```

The invocation an `onCommand` hook observes: the requested command name, the
entry point, the invoking user and guild, and the raw interaction or message.

### `LoadedPlugin` **type**

```ts
interface LoadedPlugin {
  plugin: SparkPlugin;
  path: string;
}
```

One plugin returned by [`loadPlugins`](#loadplugins), with the file that
produced it.

## Validation

### `validateDefinition`

```ts
validateDefinition(definition: CommandDefinition, path: string): ValidationIssue[]
```

Static checks on one command definition: name, description, `type`, `kind`,
`cooldown`, booleans, permission names, aliases, option shapes (recursively
through subcommands), Discord's 25-option / 25-choice / 100-char limits,
required-before-optional ordering, duplicate option names, choice value types
(`integer` within the safe-integer range, `number` within ±2^53), the
8000-character combined budget of one chat-input command's names, descriptions
and choice values (longest localization per field), Discord's lowercase name
rule for option and localized names, and subcommand rules (nesting depth, group
contents, no mixing with regular options). Context menu commands get their own
rules: a 1-32 character name with spaces/capitals, no options, no aliases, and
no `kind: "prefix"`. No Discord token and no `run()` call.

### `validateCommands`

```ts
validateCommands(dir: string, importer?: (url: string) => Promise<unknown>): Promise<ValidateResult>
```

Loads a commands directory exactly like `SparkBot.load()` would, validates every
definition, and registers them to find duplicate names and aliases. A load
failure becomes one issue instead of a rejection, and every remaining module is
still checked. It also reports each command type over its per-scope cap (100
CHAT_INPUT, 15 USER, 15 MESSAGE), since Discord rejects the whole bulk payload.

### `ValidationIssue` **type**

```ts
interface ValidationIssue {
  path: string;
  message: string;
}
```

### `ValidateResult` **type**

```ts
interface ValidateResult {
  issues: ValidationIssue[];
  commands: number;
}
```

## CLI

### `runCli`

```ts
runCli(argv: string[], cwd?: string): number
```

Runs the CLI without touching `process.argv`: `init [dir] [--force]`,
`validate [dir]`, `--help`/`-h`, and `--version`/`-v`. Returns the exit code.
A missing or non-array `argv` is treated as an empty one (help, exit code 0).
`validate` runs asynchronously and sets `process.exitCode` when it finishes, so
a programmatic caller that needs the result should use `validateCommands`
directly.

### `invokedDirectly`

```ts
invokedDirectly(metaUrl: string): boolean
```

Whether the module identified by `metaUrl` is the process entry point. It
compares canonical (`realpath`) paths, so an npm `bin` symlink still counts as a
direct invocation.

### `packageVersion`

```ts
packageVersion(metaUrl?: string): string
```

Reads the neighbouring `package.json` version. Returns `"1.0.0"` when the file
is missing, unreadable, or has no string version.

## Options

### `SparkOptions` **type**

```ts
interface SparkOptions {
  commandsDir: string;
  eventsDir?: string;
  prefix?: string;
  mentionPrefix?: boolean;
  owners?: string[];
  devGuildId?: string;
  client?: SparkClientLike;
  autoRegister?: boolean;
  denyReplies?: boolean;
  componentsDir?: string;
  plugins?: SparkPlugin[];
  pluginsDir?: string;
  readyEvent?: "clientReady" | "ready";
}
```

Constructor options. `prefix` defaults to `"!"`, `autoRegister` and
`denyReplies` default to `true`. `mentionPrefix` (default `true`) also routes a
message that starts with a mention of this bot, in both Discord forms
(`<@id>` and `<@!id>`), like a prefix invocation; set it to `false` to only
answer the literal `prefix`. `commandsDir`, `eventsDir`, `componentsDir`
and `pluginsDir` must be filesystem paths, not `file://` URLs. `componentsDir`
loads component and autocomplete handler modules (see
[`loadInteractionHandlers`](#loadinteractionhandlers)) into the interaction
router. `plugins` registers plugin objects and `pluginsDir` loads plugin
modules (see [`loadPlugins`](#loadplugins)); both run their `setup` hooks
during `load()`. `readyEvent` defaults to `"clientReady"`; set it to `"ready"`
for clients that only emit the deprecated pre-14.16 event. `load()` rejects a
malformed value - a non-string `prefix`, an `owners` list that is not an array
of id strings, an empty `devGuildId`, an unknown `readyEvent`, or a
non-boolean `autoRegister` / `denyReplies` / `mentionPrefix` - instead of
silently disabling the feature it configures.

### `SparkClientLike` **type**

```ts
interface SparkClientLike {
  user?: { id: string; tag: string } | null;
  isReady?: () => boolean;
  on: (event: string, listener: (...args: unknown[]) => unknown) => unknown;
  once: (event: string, listener: (...args: unknown[]) => unknown) => unknown;
  application?: {
    commands: {
      set: (data: unknown, guildId?: string) => Promise<unknown>;
    };
  } | null;
}
```

The minimal client surface `SparkBot` needs. A real discord.js `Client`
satisfies it; tests can pass a mock. `attach()` prefers `isReady()` over
`client.user` when the client provides it, because `user` is set slightly
before the ready event.
