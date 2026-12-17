# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.7.0] - 2026-12-17

A context and help minor. Handlers receive the invoking member's and guild's locale, a `defer()` helper for slow interactions, and a `SparkBot`-typed `bot`; the help lists a command's subcommands; prefix mentions resolve to ids exactly like slash values; and exported helpers stay total for hostile collections.

### Added

- `renderHelp()` lists a command's subcommands: `HelpCommand.subcommands` holds
  the invoked paths (`["ban", "member ban"]` for `/admin ban` and
  `/admin member ban`) and the rendered line appends
  `(subcommands: \`ban\`, \`member ban\`)`. `HelpOptions.subcommands: false`
  turns it off, like `aliases`. A command that is only usable through
  subcommands is no longer invisible in the help, and an unreadable options
  tree contributes no paths instead of dropping the command.
  ([#240](https://github.com/KodYazicam/sparkcord/issues/240))
- `CommandContext` and `ComponentContext` expose `defer(extra?: { ephemeral?: boolean })`:
  acknowledges the interaction so Discord stops its loading state, resolving
  `false` instead of throwing when there is nothing to defer (a prefix
  message), it was already acknowledged, or it expired. The existing
  `reply()` completes the deferred reply through `editReply()`, so
  `await ctx.defer(); ...; await ctx.reply(text)` needs no access to `raw`.
  The same helper is exported as `deferTo(raw, extra)` next to `replyTo`.
  ([#238](https://github.com/KodYazicam/sparkcord/issues/238))
- `CommandContext`, `ComponentContext` and `AutocompleteContext` expose
  `locale` and `guildLocale`: the invoking user's and the guild's Discord
  locales, typed as `DiscordLocale` or `null`. The runtime half of the
  localization support: a handler can now answer in the member's language
  instead of only localizing what Discord renders. A prefix message, a DM, an
  unknown code, or an unreadable field reads `null`, and `SparkBot#invoke()`
  normalises a hand-built context the same way.
  ([#236](https://github.com/KodYazicam/sparkcord/issues/236))

### Changed

- `CommandContext.bot`, `ComponentContext.bot` and `AutocompleteContext.bot`
  are typed `SparkBot` instead of `unknown`: the runtime always passes the bot
  instance, and the README already documented it that way. Handlers no longer
  need a cast to reach `bot.commands`, `bot.options` or `bot.plugins`.
  `InteractionRouter#dispatch(raw, bot)` keeps its opaque `unknown` parameter.
  ([#244](https://github.com/KodYazicam/sparkcord/issues/244))
- Prefix `user`, `role`, `channel` and `mentionable` options resolve a Discord
  mention to its id (`<@123>` / `<@!123>` / `<@&123>` / `<#123>` -> `"123"`),
  the same value Discord sends for that option on a slash invocation.
  `mentionable` accepts a user or role mention; anything that is not a matching
  mention stays exactly as typed, and string options are never rewritten.
  ([#242](https://github.com/KodYazicam/sparkcord/issues/242))

### Fixed

- Exported helpers no longer throw for hostile collections. A `Proxy` around
  an array passes `Array.isArray()` but can throw on any read: `optionsFromPrefix`,
  `parsePrefixInvocation` and `checkPrefixInvocation` now copy their argument
  and option lists through guarded index reads instead of trusting array
  methods, elements or destructuring, and an unreadable `choices` list is
  empty. An iterator that throws from `next()` (or from `return()` when a
  caller stops early) stops `groupCommandsByCategory` / `renderHelp` and the
  permission helpers after the entries already yielded instead of escaping
  from a helper documented to be total. `replyTo()` treats an unreadable
  `extra` as no options, and `SparkBot#invoke()` treats an unreadable `args`
  array as no words.
  ([#234](https://github.com/KodYazicam/sparkcord/issues/234))

## [1.6.1] - 2026-12-17

A contract and CLI-safety patch. `invoke()` keeps its documented context contract for untyped callers, `sparkcord init` refuses to write through a symlinked `package.json`, interaction helpers treat unreadable payload fields as missing, and a command gated only with `botPermissions` is registered as unavailable in DMs.

Related: [#233 - fix(client): keep invoke's context contract for untyped callers](https://github.com/KodYazicam/sparkcord/pull/233), [#231 - fix(cli): refuse to write through a package.json symlink](https://github.com/KodYazicam/sparkcord/pull/231), [#229 - fix(interactions): keep helper reads total for unreadable payloads](https://github.com/KodYazicam/sparkcord/pull/229), [#227 - fix(slash): hide bot-permission-gated commands from DMs](https://github.com/KodYazicam/sparkcord/pull/227).

### Fixed

- `SparkBot#invoke()` keeps its documented context contract for untyped
  callers: a nullish, primitive or array context is rejected with a clear error
  instead of a native `TypeError` (or running the command with no user, guild
  or raw payload), and the handler receives normalised `userId`, `guildId`,
  `channelId`, `kind`, `commandType`, `options`, `args`, `subcommand` and
  permission fields instead of whatever plain JavaScript put there.
  ([#232](https://github.com/KodYazicam/sparkcord/issues/232))
- `sparkcord init` refuses to touch a `package.json` that is a symbolic link
  instead of writing through it: an existing link rewrote the file it points
  at, and a dangling one made the fallback write create that file outside the
  directory the user pointed init at.
  ([#230](https://github.com/KodYazicam/sparkcord/issues/230))
- Interaction helpers treat unreadable payload fields as missing instead of
  throwing: `messageMemberPermissions()` accepts a nullish or hostile source
  and falls back to member-level permissions when `permissionsFor` cannot be
  read, `focusedFrom()` / `focusedOptionType()` return no focused option for an
  unreadable `options`, `getFocused`, `value`, `name` or `type`, and
  `InteractionRouter#dispatch()` reads `commandName`, `customId` and `respond`
  through the same guard. A stateful `customId` that turns unreadable on the
  second read is reported as `bad-custom-id`.
  ([#228](https://github.com/KodYazicam/sparkcord/issues/228))
- A command gated only with `botPermissions` is registered with
  `dm_permission: false`, exactly like `permissions` and `guildOnly`: Discord
  no longer offers it in DMs, where `checkCommandAccess()` always denies it
  because guild permissions do not exist. `toSlashPayload()` also rejects a
  malformed `botPermissions` value instead of registering the command as
  DM-visible. ([#226](https://github.com/KodYazicam/sparkcord/issues/226))

## [1.6.0] - 2026-12-17

A validation and permission minor. `sparkcord validate` now lints components, events, and plugins with the same loader and registry the runtime uses, a command can declare the permissions the bot itself must hold, and chat-input command names follow Discord's Unicode rule instead of an ASCII-only pattern.

Related: [#221 - feat(cli): validate components, events and plugins too](https://github.com/KodYazicam/sparkcord/pull/221), [#223 - fix(validate): accept Discord's Unicode command names](https://github.com/KodYazicam/sparkcord/pull/223), [#225 - feat(commands): add botPermissions for the bot's own permission gate](https://github.com/KodYazicam/sparkcord/pull/225).

### Added

- `botPermissions` on a command definition: the Discord permissions the bot
  itself must hold, checked at runtime like `permissions` (guild only,
  `Administrator` satisfies every entry) from `interaction.appPermissions` or
  the channel-scoped `guild.members.me` permissions of a prefix message. A
  missing one replies `I am missing permission: ...` instead of letting the
  command fail inside the discord.js call. `validate` and `register()` reject
  malformed values, and a DM context combined with it is reported.
  ([#225](https://github.com/KodYazicam/sparkcord/pull/225), closes
  [#224](https://github.com/KodYazicam/sparkcord/issues/224))
- `sparkcord validate` accepts `--components`, `--events` and `--plugins` to
  lint the other module kinds the bot loads. Each directory goes through the
  same loader and registry/router the runtime uses, so a handler without
  `run`, an invalid or duplicate `customId`, a malformed event module, or a
  plugin with a duplicate name or non-function hook is reported in CI instead
  of at startup. The positional argument (and its output) is unchanged.
  ([#221](https://github.com/KodYazicam/sparkcord/pull/221), closes
  [#220](https://github.com/KodYazicam/sparkcord/issues/220))

### Fixed

- Chat-input command names follow Discord's documented Unicode rule instead of
  an ASCII-only pattern: names such as `yardım`, `помощь`, `नमस्ते` or `ทดสอบ`
  now validate, reach the slash payload, and are no longer skipped at
  registration with a console error. The lowercase requirement still applies,
  and prefix aliases stay `[a-z0-9_-]`.
  ([#223](https://github.com/KodYazicam/sparkcord/pull/223), closes
  [#222](https://github.com/KodYazicam/sparkcord/issues/222))

## [1.5.0] - 2026-12-17

A prefix and interaction-hardening minor. A mention of the bot now works as a
prefix alongside the configured one, and seven fixes make the router, the
registry, the prefix parser, the autocomplete response and the init command
total for unreadable or hostile input instead of failing halfway. `sparkcord
init` also stays inside its target directory.

Related: [#208 - fix(cli): keep init inside its target and refuse the package root](https://github.com/KodYazicam/sparkcord/pull/208), [#209 - fix(client): build the slash payload once per ready](https://github.com/KodYazicam/sparkcord/pull/209), [#210 - fix(autocomplete): match choice values to the focused option type](https://github.com/KodYazicam/sparkcord/pull/210), [#211 - fix: keep exported helpers total for unreadable input](https://github.com/KodYazicam/sparkcord/pull/211), [#213 - feat(prefix): accept a mention of the bot as a prefix](https://github.com/KodYazicam/sparkcord/pull/213), [#217 - fix(prefix): keep option-spec helpers total for unreadable entries](https://github.com/KodYazicam/sparkcord/pull/217), [#218 - fix(interactions): tolerate unreadable payload fields in autocomplete and component contexts](https://github.com/KodYazicam/sparkcord/pull/218), [#219 - fix(registry): reject handlers without a run function at registration](https://github.com/KodYazicam/sparkcord/pull/219).

### Added

- A message that starts with a mention of the bot (`<@id> ping`, or the legacy
  `<@!id>` nickname form) is routed like a prefix command, next to the
  configured prefix. Only a mention of this bot counts; `mentionPrefix: false`
  disables it.
  ([#213](https://github.com/KodYazicam/sparkcord/pull/213), closes
  [#212](https://github.com/KodYazicam/sparkcord/issues/212))

### Fixed

- Registrations fail fast on a missing handler body: `CommandRegistry#register()`
  rejects a command without a `run` function, and `InteractionRouter#onComponent()`
  / `#onAutocomplete()` reject a handler without one, instead of accepting it
  and failing only when a user invokes the command or opens the picker.
  ([#219](https://github.com/KodYazicam/sparkcord/pull/219), closes
  [#216](https://github.com/KodYazicam/sparkcord/issues/216))
- Autocomplete responses and component/autocomplete contexts tolerate
  unreadable payload fields: a choice entry with a throwing getter is dropped
  like any other invalid one instead of aborting the whole response (losing
  every valid choice), and a `values`, `fields`, `guildId`, `channelId`,
  `user`, `member` or `memberPermissions` getter that throws is treated as a
  missing field instead of rejecting the handler.
  ([#218](https://github.com/KodYazicam/sparkcord/pull/218), closes
  [#215](https://github.com/KodYazicam/sparkcord/issues/215))
- Prefix option parsing stays total for unreadable spec entries:
  `optionsFromPrefix()`, `parsePrefixInvocation()` and
  `checkPrefixInvocation()` treat a throwing option getter as a missing field
  and skip that entry instead of aborting the whole invocation. An unreadable
  entry still consumes no positional word, exactly like a nameless one.
  ([#217](https://github.com/KodYazicam/sparkcord/pull/217), closes
  [#214](https://github.com/KodYazicam/sparkcord/issues/214))
- `sparkcord init` no longer writes through symlinks inside the target
  directory: a link to an outside directory (or a dangling file link) is kept
  untouched instead of being followed, and the command refuses to target the
  sparkcord package checkout itself, where it would have scaffolded over the
  framework and pointed its dependency at `file:.`.
  ([#208](https://github.com/KodYazicam/sparkcord/pull/208), closes
  [#207](https://github.com/KodYazicam/sparkcord/issues/207))
- The ready handler builds the slash payload once and reuses it, so an invalid
  command file is no longer reported twice, and the skip warning now says that
  no *valid* slashable command was loaded instead of claiming none were.
  ([#209](https://github.com/KodYazicam/sparkcord/pull/209), closes
  [#206](https://github.com/KodYazicam/sparkcord/issues/206))
- Autocomplete choices are filtered against the focused option's Discord type
  as well: a STRING option only keeps string values, an INTEGER option whole
  safe integers, and a NUMBER option numbers. Discord validates each choice
  against that type and rejects the whole response otherwise, which closed the
  picker with no suggestions.
  ([#210](https://github.com/KodYazicam/sparkcord/pull/210), closes
  [#205](https://github.com/KodYazicam/sparkcord/issues/205))
- Exported helpers stay total for unreadable input: `optionsFromSlash()` and
  `subcommandsFromSlash()` treat a throwing payload getter as a missing field,
  `cooldownKey()` and `CooldownStore#remaining()` tolerate Symbol, BigInt and
  hostile values, the permission helpers fail closed for an unreadable context
  or permission iterable, the help helpers ignore unreadable option fields and
  command entries, and `validateDefinition()` reports an unreadable definition
  as one issue instead of throwing.
  ([#211](https://github.com/KodYazicam/sparkcord/pull/211))

**Full changelog:** [v1.4.1...v1.5.0](https://github.com/KodYazicam/sparkcord/compare/v1.4.1...v1.5.0)

## [1.4.1] - 2026-12-17

A hardening patch for the framework runtime. Module discovery is confined to
the configured module directories, the command registry rejects invalid kinds
and non-boolean flags, autocomplete responses are filtered to what Discord
accepts, the exported entry points tolerate nullish arguments, and
interaction/message routing stays total on malformed payloads. The migration
guide now notes that a command's own `contexts` list replaces the deprecated
`dm_permission` flag.

Related: [#193 - docs(migration): note that contexts replace dm_permission](https://github.com/KodYazicam/sparkcord/pull/193), [#198 - fix(loaders): confine module discovery to the module directory](https://github.com/KodYazicam/sparkcord/pull/198), [#199 - fix(registry): reject invalid kind and non-boolean flags](https://github.com/KodYazicam/sparkcord/pull/199), [#200 - fix(autocomplete): cap and validate choices before responding](https://github.com/KodYazicam/sparkcord/pull/200), [#201 - fix(client): keep interaction and message routing total](https://github.com/KodYazicam/sparkcord/pull/201), [#203 - fix(runtime): tolerate nullish arguments at exported entry points](https://github.com/KodYazicam/sparkcord/pull/203).

### Changed

- The migration guide notes that a command's own `contexts` list replaces the
  deprecated `dm_permission` flag.
  ([#193](https://github.com/KodYazicam/sparkcord/pull/193))

### Fixed

- Module discovery no longer follows a symlink out of the configured directory
  (`commandsDir`, `eventsDir`, `componentsDir`, `pluginsDir`): only files whose
  canonical path is inside it are imported. A directory that is itself reached
  through a symlink still works, and broken links or cycles are still skipped.
  ([#198](https://github.com/KodYazicam/sparkcord/pull/198))
- `CommandRegistry` rejects a command whose `kind` is not `slash`, `prefix` or
  `both`, or whose `guildOnly`, `ownerOnly` or `nsfw` flag is not a boolean,
  instead of registering a command whose routing and access checks disagree.
  ([#199](https://github.com/KodYazicam/sparkcord/pull/199))
- Autocomplete responses are filtered to what Discord accepts (at most 25
  choices, 1-100 character names, string or finite number values) instead of
  sending a handler's array verbatim, so one malformed entry no longer makes
  Discord reject the whole response and close the picker empty.
  ([#200](https://github.com/KodYazicam/sparkcord/pull/200))
- `new SparkBot(...)`, `runCli()` and `listModules()` name or tolerate a
  nullish argument instead of throwing a native TypeError: the constructor
  reports the options object it needs, the CLI treats a missing argv as an
  empty one, and module discovery returns `[]` for a non-string path.
  ([#203](https://github.com/KodYazicam/sparkcord/pull/203))
- `handleInteraction` and `handleMessage` resolve to `{ ok: false, reason }`
  instead of rejecting when a malformed payload has a property getter that
  throws, and `interactionKind` / `customIdHead` treat such a read as a missing
  field.
  ([#201](https://github.com/KodYazicam/sparkcord/pull/201))

## [1.4.0] - 2026-12-17

A commands and packaging minor. A command can declare Discord's `contexts` and
`integration_types` (explicit guild/DM visibility and user-installable apps),
and the package is ready for its first npm publish: `publishConfig` requests
public access, `./package.json` is exported, and a tag-triggered Release
workflow verifies the tag, runs the suite and publishes with provenance.

Related: [#190 - feat(commands): support Discord's contexts and integration_types](https://github.com/KodYazicam/sparkcord/pull/190), [#192 - chore(release): make the package publishable to npm](https://github.com/KodYazicam/sparkcord/pull/192).

### Added

- `CommandDefinition` supports Discord's `contexts` and `integration_types`
  fields: `contexts` lists the interaction contexts (`guild`, `botDm`,
  `privateChannel`) and `integrationTypes` the installation contexts
  (`guildInstall`, `userInstall`). `toSlashPayload()` sends them as Discord's
  numeric arrays and stops sending the deprecated `dm_permission` when
  `contexts` is declared, and `validate` rejects an empty or duplicated list,
  an unknown value, and a DM context on a `guildOnly` or permission-gated
  command (the runtime always denies those in DMs).

### Changed

- The package is ready to publish to npm: `private` is gone, `publishConfig`
  requests public access, `./package.json` is exported, and a tag-triggered
  Release workflow verifies that the tag matches the package version, runs
  the suite and publishes with provenance (skipping the publish with a
  warning until the `NPM_TOKEN` secret or npm trusted publishing is
  configured).

## [1.3.0] - 2026-12-17

A commands and interactions release with two hardening fixes. A command can
declare Discord's `nsfw` flag, interaction handlers receive a select menu's
values, a modal's fields, and the focused autocomplete option directly,
`validate` now reports the aliases the registry rejects at load time, and the
exported helpers stay total for malformed untyped input instead of throwing
native `TypeError`s.

Related: [#185 - fix(validate): report aliases the registry rejects](https://github.com/KodYazicam/sparkcord/pull/185), [#186 - feat(interactions): expose select values, modal fields and the focused option](https://github.com/KodYazicam/sparkcord/pull/186), [#187 - fix: keep exported helpers total for malformed untyped input](https://github.com/KodYazicam/sparkcord/pull/187), [#188 - feat(commands): support Discord's nsfw flag](https://github.com/KodYazicam/sparkcord/pull/188).

### Added

- `CommandDefinition` supports Discord's `nsfw` flag: `toSlashPayload()` sends
  it for chat-input commands, and `validate` rejects a non-boolean value or
  `nsfw: true` on a context menu command (Discord only accepts it for
  CHAT_INPUT).
  ([#188](https://github.com/KodYazicam/sparkcord/pull/188), closes
  [#183](https://github.com/KodYazicam/sparkcord/issues/183))
- Component handlers now receive `values` (a select menu's chosen values) and
  `fields` (a modal's submitted text inputs by customId), and autocomplete
  handlers receive `focusedOption` with the focused option's name, Discord type
  number and typed value when the resolver exposes the full option object.
  Every new field tolerates mocks, older discord.js versions and malformed
  payloads.
  ([#186](https://github.com/KodYazicam/sparkcord/pull/186), closes
  [#184](https://github.com/KodYazicam/sparkcord/issues/184))

### Fixed

- Exported helpers now stay total for malformed untyped input instead of
  throwing a native `TypeError`: the permission helpers fail closed for a
  nullish context, `checkCommandAccess()` denies a nullish command,
  `renderHelp()` / `groupCommandsByCategory()` treat a non-iterable command
  list as empty, `toSlashPayload()` names a nullish definition,
  `InteractionRouter#onComponent()` rejects a nullish handler,
  `InteractionRouter#dispatch()` ignores a non-string `commandName`, and
  `CommandRegistry#resolve()` returns `undefined` for a non-string name.
  `SparkBot#attach()` also rejects a client without `on()` / `once()`.
  ([#187](https://github.com/KodYazicam/sparkcord/pull/187), closes
  [#182](https://github.com/KodYazicam/sparkcord/issues/182))
- `validate` now reports an alias that repeats its command's own name or a
  duplicate alias (case-insensitively), matching what `CommandRegistry` already
  rejected at load time. Previously such a file passed `sparkcord validate` and
  then failed startup with `Duplicate alias`.
  ([#185](https://github.com/KodYazicam/sparkcord/pull/185), closes
  [#181](https://github.com/KodYazicam/sparkcord/issues/181))

**Full changelog:** [v1.2.3...v1.3.0](https://github.com/KodYazicam/sparkcord/compare/v1.2.3...v1.3.0)

## [1.2.3] - 2026-12-16

A prefix and permissions patch. A command that declares an option entry
without a usable name keeps its positional mapping aligned, so the options
after it receive the words the member typed and a required option is no
longer reported missing when it was provided. The permission helpers now
fail closed for a malformed member permission set instead of throwing.

Related: [#178 - fix(prefix): keep positional mapping aligned after a nameless option](https://github.com/KodYazicam/sparkcord/pull/178), [#180 - fix(permissions): keep the helpers total for malformed permission sets](https://github.com/KodYazicam/sparkcord/pull/180).

### Fixed

- The permission helpers (`isAdministrator`, `hasPermission`,
  `hasAnyPermission`, `hasAllPermissions`) fail closed for a malformed member
  permission set (a number, a plain object, a bare string) instead of throwing
  `permissions is not iterable`. A bare string is not treated as a set of
  names, because iterating it would compare single characters.
  ([#180](https://github.com/KodYazicam/sparkcord/pull/180), closes
  [#179](https://github.com/KodYazicam/sparkcord/issues/179))
- `optionsFromPrefix()` keeps positional mapping aligned when a command
  declares an option entry without a usable name: the entry is skipped without
  consuming an argument, so the options after it receive the words the member
  actually typed and a required option is no longer reported missing when it
  was provided. A non-object entry is skipped the same way.
  ([#178](https://github.com/KodYazicam/sparkcord/pull/178), closes
  [#177](https://github.com/KodYazicam/sparkcord/issues/177))

**Full changelog:** [v1.2.2...v1.2.3](https://github.com/KodYazicam/sparkcord/compare/v1.2.2...v1.2.3)

## [1.2.2] - 2026-12-16

A hardening release for the definition pipeline and startup. `validate` now
reports a cyclic or absurdly deep option tree instead of aborting with a stack
overflow, malformed registry entries and nameless options fail with their
documented errors, `SparkBot.load()` rejects malformed `SparkOptions` instead
of silently disabling a feature, and the documentation is now a generated
static site deployed to GitHub Pages.

Related: [#169 - fix(validate): guard cyclic and deeply nested option trees](https://github.com/KodYazicam/sparkcord/pull/169), [#171 - fix(registry): clear errors for malformed entries and nameless options](https://github.com/KodYazicam/sparkcord/pull/171), [#173 - docs: add a generated documentation site](https://github.com/KodYazicam/sparkcord/pull/173), [#175 - fix(client): reject malformed SparkOptions at load](https://github.com/KodYazicam/sparkcord/pull/175), [#176 - ci(docs): skip the Pages deploy until Pages is enabled](https://github.com/KodYazicam/sparkcord/pull/176).

### Added

- A generated documentation site: `npm run docs:build` renders `README.md`,
  `docs/API.md` and `docs/MIGRATION.md` into a static site with working
  cross-page links and GitHub-style heading anchors, and the new Docs
  workflow deploys it to GitHub Pages.

### Changed

- The Docs workflow checks the Pages API before deploying: a repository has no
  Pages site until the maintainer enables it once in Settings → Pages, so
  until then the deploy is skipped with a step summary describing the one-time
  setup instead of failing on every push to main. Once Pages is on, the deploy
  starts running by itself.

### Fixed

- A cyclic or absurdly deep `options` tree in a command definition is now
  reported by `validate` (and rejected by `toSlashPayload` with a clear
  `TypeError`) instead of overflowing the stack and aborting the run.
- A nullish entry passed to `CommandRegistry#register()` now fails with the
  documented "Invalid command name" error instead of a bare `TypeError`.
- `optionsFromPrefix()` ignores option entries without a usable name instead
  of storing the argument under the literal key `undefined`.
- `SparkBot.load()` rejects malformed `SparkOptions` instead of silently
  disabling a feature: a non-string `prefix`, an `owners` list that is not an
  array of id strings, an empty `devGuildId`, an unknown `readyEvent`, or a
  non-boolean `autoRegister` / `denyReplies`.

### Pull requests

- [#169 - fix(validate): guard cyclic and deeply nested option trees](https://github.com/KodYazicam/sparkcord/pull/169)
- [#171 - fix(registry): clear errors for malformed entries and nameless options](https://github.com/KodYazicam/sparkcord/pull/171)
- [#173 - docs: add a generated documentation site](https://github.com/KodYazicam/sparkcord/pull/173)
- [#175 - fix(client): reject malformed SparkOptions at load](https://github.com/KodYazicam/sparkcord/pull/175)
- [#176 - ci(docs): skip the Pages deploy until Pages is enabled](https://github.com/KodYazicam/sparkcord/pull/176)

**Full changelog:** [v1.2.1...v1.2.2](https://github.com/KodYazicam/sparkcord/compare/v1.2.1...v1.2.2)

## [1.2.1] - 2026-12-16

A hardening release for the loaders, validation, prefix parsing, `init`, and
the published tarball: six merged pull requests close the gap between what
sparkcord accepted and what Discord actually allows, and make CommonJS
modules load the way Node exposes them.

### Changed

- The packed npm tarball now ships `docs/`, `assets/`, `examples/`,
  `CONTRIBUTING.md` and `SECURITY.md` next to the existing files, so the
  relative links in the shipped README resolve from the installed package.
  ([#166](https://github.com/KodYazicam/sparkcord/pull/166))

### Fixed

- A real nested `default` export (`export default { default: command }`) keeps
  winning over a same-named CommonJS-style named export; the previous
  CommonJS fix could prefer the named value instead.
  ([#167](https://github.com/KodYazicam/sparkcord/pull/167))
- A NUMBER prefix argument that only rounds onto the ±2^53 boundary
  (`9007199254740993`) is kept as text and reported instead of being accepted
  as the rounded boundary value, and whole-number tokens like `1e30` are
  reported as out of range rather than as a wrong type.
  ([#162](https://github.com/KodYazicam/sparkcord/pull/162))
- `sparkcord init --force` no longer prints an `npm start` step when the kept
  `package.json` has no start script; it names the starter entry point
  instead. A cross-drive Windows target also gets an absolute `file:`
  dependency spec instead of a `./C:/...` path resolved against the wrong
  drive.
  ([#165](https://github.com/KodYazicam/sparkcord/pull/165))
- CommonJS command, event, plugin and interaction-handler modules that assign
  a named export (`exports.command = ...`, `exports.event = ...`) now load:
  Node exposes them both as a named export and inside the synthetic `default`
  (`module.exports`), and the default-first unwrapping returned that wrapper
  instead. A `default` export still wins when it is a real definition.
  ([#164](https://github.com/KodYazicam/sparkcord/pull/164))
- `validate` now enforces Discord's 8000-character budget for one chat-input
  command: the combined length of the command's, options' and choices' names
  and descriptions plus string choice values, counting only the longest
  localization of each field (the default included). A command over it made
  `commands.set()` fail with 50035 and dropped the whole bulk overwrite.
  ([#163](https://github.com/KodYazicam/sparkcord/pull/163))
- Option and localized names now follow Discord's actual name rule: Unicode
  letters are accepted (lowercase where a lowercase variant exists), U+02BC is
  allowed, and an uppercase name is reported instead of passing validation and
  failing registration. The canonical command name keeps the documented ASCII
  `[a-z0-9_-]` rule.
  ([#163](https://github.com/KodYazicam/sparkcord/pull/163))
- NUMBER option bounds and choice values allow Discord's full ±2^53 range
  (INTEGER keeps the tighter safe-integer range), so a legal value at the
  boundary is no longer rejected and an out-of-range choice is caught.
  ([#163](https://github.com/KodYazicam/sparkcord/pull/163))
- Prefix argument parsing keeps apostrophes inside words: `!poll What's the
  plan?` now yields `["What's", "the", "plan?"]` instead of one merged argument
  with every apostrophe stripped. A single quote still opens a quoted argument
  at the start of a token, double quotes still work mid-word (`key="a b"`), and
  an unterminated quote at token start keeps its documented behaviour.
  ([#162](https://github.com/KodYazicam/sparkcord/pull/162))
- An empty quoted prefix argument (`!timeout "" 5m`) is no longer coerced to
  `0` for an `integer`/`number` option; it stays `""` so usage validation
  reports it. Integer tokens outside Discord's safe-integer range and number
  tokens outside ±2^53 are kept as text and reported instead of being silently
  rounded.
  ([#162](https://github.com/KodYazicam/sparkcord/pull/162))
- `parsePrefixInvocation()` no longer throws on a non-string token after a
  subcommand-group name (`second.toLowerCase is not a function`); the group is
  parsed and the missing subcommand is reported.
  ([#162](https://github.com/KodYazicam/sparkcord/pull/162))

### Pull requests

- [#162 - fix(prefix): keep apostrophes and numeric edge cases honest](https://github.com/KodYazicam/sparkcord/pull/162)
- [#163 - fix(validate): enforce Discord's 8000-char budget and name rule](https://github.com/KodYazicam/sparkcord/pull/163)
- [#164 - fix(loaders): load CommonJS named exports](https://github.com/KodYazicam/sparkcord/pull/164)
- [#165 - fix(cli): only advertise npm start when it exists](https://github.com/KodYazicam/sparkcord/pull/165)
- [#166 - docs: correct install notes, client type and shipped files](https://github.com/KodYazicam/sparkcord/pull/166)
- [#167 - fix: post-merge review follow-ups](https://github.com/KodYazicam/sparkcord/pull/167)

**Full changelog:** [v1.2.0...v1.2.1](https://github.com/KodYazicam/sparkcord/compare/v1.2.0...v1.2.1)

## [1.2.0] - 2026-12-16

A broad correctness release across options, handlers, localization, help, and
validation, with no breaking API changes.

### Added

- Channel option types: `CommandOption.channelTypes` on a `channel` option
  restricts Discord's picker to the listed channel kinds (numeric Discord
  channel types). `toSlashPayload()` sends it as `channel_types` only for a
  channel option with a non-empty list, and `validate` rejects it on other
  option types, non-array values, empty lists, unknown or non-integer entries,
  and subcommands. Prefix invocations are unchanged (the word stays a string).
  ([#160](https://github.com/KodYazicam/sparkcord/pull/160))
- Autocomplete handler contexts expose `commandName`, `subcommand` and
  `subcommandGroup`, parsed from the interaction's nested options like the
  command context already does, so one handler registered for `/admin` can
  branch between `/admin ban` and `/admin kick`.
  ([#154](https://github.com/KodYazicam/sparkcord/pull/154))
- Localized choice names: each `CommandOption` choice accepts
  `nameLocalizations` keyed by Discord locale code, sent as
  `name_localizations` so Discord translates the picker label while matching
  keeps using `value`. `validate` rejects unknown locale codes, non-object maps,
  and non-string or oversized values, and prefix parsing is unchanged.
  ([#149](https://github.com/KodYazicam/sparkcord/pull/149))
- `renderHelp()` now tags chat-input commands declared `kind: "slash"` /
  `"prefix"` as `(slash only)` / `(prefix only)` instead of listing them as if
  the prefix could run them (and vice versa). `"both"` stays unmarked.
  ([#151](https://github.com/KodYazicam/sparkcord/pull/151))

### Changed

- `InteractionRouter#onComponent` / `#onAutocomplete` reject a second handler
  for the same id or command (case-insensitively) instead of silently
  replacing the first, matching `CommandRegistry`. Plugins and direct
  registrations now fail at startup rather than shadowing a handler.
  ([#155](https://github.com/KodYazicam/sparkcord/pull/155))

### Fixed

- Prefix commands now check channel-scoped member permissions when the message
  exposes them (`channel.permissionsFor(member)`), so channel overwrites are
  honoured exactly like they already are for slash commands (which read
  `interaction.memberPermissions`). `member.permissions` stays the fallback for
  mocks, DMs and partial messages.
  ([#152](https://github.com/KodYazicam/sparkcord/pull/152))
- Option maps keep every Discord option name as an own property: a legal
  option named `__proto__` used to vanish from `ctx.options` (or rewrite the
  map's prototype when its value was an object), and `checkPrefixInvocation`
  read `Object.prototype` instead of "not provided" for it.
  ([#153](https://github.com/KodYazicam/sparkcord/pull/153))
- `sparkcord validate` now rejects option values Discord refuses but used to
  pass: `minLength` above 6000 (it shares `maxLength`'s range), `maxLength: 0`
  (Discord requires 1-6000) and an empty string choice value (Discord requires
  1-100 characters). Any of them made `commands.set()` fail with
  `50035 Invalid Form Body` and dropped the whole bulk overwrite.
  ([#147](https://github.com/KodYazicam/sparkcord/pull/147))

### Pull requests

- [#147 - fix(validate): reject option bounds and choice values Discord refuses](https://github.com/KodYazicam/sparkcord/pull/147)
- [#149 - feat(i18n): localize choice names](https://github.com/KodYazicam/sparkcord/pull/149)
- [#151 - feat(help): mark slash-only and prefix-only commands](https://github.com/KodYazicam/sparkcord/pull/151)
- [#152 - fix(prefix): honour channel-scoped permissions](https://github.com/KodYazicam/sparkcord/pull/152)
- [#153 - fix(slash): keep __proto__ option names as own properties](https://github.com/KodYazicam/sparkcord/pull/153)
- [#154 - feat(handlers): expose subcommand info to autocomplete contexts](https://github.com/KodYazicam/sparkcord/pull/154)
- [#155 - feat(handlers): reject duplicate component and autocomplete registrations](https://github.com/KodYazicam/sparkcord/pull/155)
- [#160 - feat(options): support channelTypes on channel options](https://github.com/KodYazicam/sparkcord/pull/160)

**Full changelog:** [v1.1.0...v1.2.0](https://github.com/KodYazicam/sparkcord/compare/v1.1.0...v1.2.0)

## [1.1.0] - 2026-12-16

### Added

- Command localization: \`CommandDefinition\` and \`CommandOption\` accept
  \`nameLocalizations\` / \`descriptionLocalizations\` keyed by Discord locale
  code. \`toSlashPayload()\` sends them as \`name_localizations\` /
  \`description_localizations\` for commands, subcommands, groups and regular
  options (description localizations only for chat-input commands), and
  \`validate\` rejects unknown locale codes, non-string or empty values, names
  over 32 chars, descriptions over 100, non-object maps, and description
  localizations on context menu commands. \`DISCORD_LOCALES\`,
  \`isDiscordLocale()\` and the \`DiscordLocale\` type are exported; prefix
  commands keep using the canonical name because localizations are
  display-only in Discord's UI.
- Channel-scoped command cooldowns: `cooldownScope: "channel"` shares one
  window between everyone using a channel (`command:channel:channelId`, type
  prefixed for context menu commands), falling back to the user bucket when
  the channel id is missing. `cooldownKey()` takes the channel id as a
  trailing argument, and `CommandContext.channelId` / the handler contexts'
  `channelId` expose the channel of the invocation (from a message or an
  interaction, `null` when absent).
- Option value/length bounds: `CommandOption` gains `minValue`, `maxValue`
  (for `integer`/`number`), `minLength` and `maxLength` (for `string`).
  `toSlashPayload()` sends them as Discord's `min_value`, `max_value`,
  `min_length` and `max_length` only when set; `validate` rejects a bound on
  the wrong option type, a non-numeric or non-whole bound, values outside the
  safe-integer range, `maxLength` above 6000, `min > max`, and bounds on
  subcommands; and `checkPrefixInvocation()` enforces the same bounds on prefix
  arguments.
- Richer handler contexts: component (button, select, modal) handlers now
  receive `guildId`, `inGuild`, `memberPermissions`, `userId` and a
  never-throwing `reply()` helper, and autocomplete handlers receive the same
  facts plus `respond(choices)`. The new `ComponentContext`,
  `AutocompleteContext` and `HandlerContextBase` types are exported, and the
  interaction permission extraction is shared with `SparkBot` instead of being
  duplicated. Existing handlers keep working: the fields are additive.
- Prefix usage validation: `checkPrefixInvocation()` (with the exported
  `PrefixInvocationCheck` type) parses a prefix invocation exactly like
  `parsePrefixInvocation()` and additionally reports a missing required option
  of the invoked subcommand branch, a value outside the declared `choices`, a
  non-integer `integer`, a non-number `number`, a `boolean` token that is not
  true/false/yes/no/on/off/1/0, an unknown subcommand, or a subcommand group
  used without its subcommand. `SparkBot` applies it to every prefix command:
  an invalid invocation replies with the aggregated message (unless
  `denyReplies: false`) and resolves to `{ ok: false, reason: "usage" }`
  before a cooldown is consumed.
- Plugin system: `plugins` / `pluginsDir` options, `bot.use(plugin)`, and a
  `bot.plugins` registry. A plugin is
  `{ name, setup?, onReady?, onInteraction?, onMessage?, onCommand? }`:
  `setup` runs once during `load()` and can register commands or interaction
  handlers, `onReady` runs once per ready client, `onInteraction` / `onMessage`
  run before routing and may return `false` to veto (the entry point then
  resolves to `{ ok: false, reason: "plugin" }`), and `onCommand` observes
  every `invoke()` result. Hooks run in registration order; a setup failure
  rejects the load, while runtime hook failures are logged and contained like
  event errors. `loadPlugins()` loads one plugin per module from a directory
  (default or `plugin` export) and duplicate names are rejected
  case-insensitively.
- User and message context menu commands: `type: "user"` / `"message"` on a
  command definition registers a right-click command instead of a chat-input
  one. `toSlashPayload()` emits Discord's types 2/3 without description or
  options, `handleInteraction()` routes both interaction flavours through the
  same owner/guild/permission/cooldown pipeline as slash commands, and the
  command context gains `commandType` plus `targetId` (the right-clicked user
  or message id). Context menu commands can never be invoked through the
  prefix, may keep spaces and capitals in their name, and do not need a
  description; `validate` rejects options, aliases and `kind: "prefix"` on
  them. `CommandType` is exported and `renderHelp()` tags them as menu
  commands. Command names are unique per type (as Discord requires), so a
  chat `/report` and a "Report" user menu coexist; each type is checked
  against its own scope limit (100 CHAT_INPUT, 15 USER, 15 MESSAGE), and
  context menu cooldowns use a type-prefixed key so they never share a
  window with a same-named chat command.
- Quoted prefix arguments: `!say "hello world"` now yields one argument
  (`"hello world"`) instead of two. Single quotes work too, a backslash escapes
  the next character inside double quotes, empty quoted arguments survive, and
  an unterminated quote keeps what was read. Unquoted input splits exactly as
  before, so existing commands keep their arguments.
- Subcommand and subcommand-group options: `type: "subcommand"` /
  `"subcommandGroup"` with nested `options`. Slash payloads nest them at the
  right depth, `ctx.subcommand` / `ctx.subcommandGroup` name the invoked branch
  and `ctx.options` holds its leaf options, and prefix commands accept
  `!admin member ban ...`. `validate` enforces Discord's rules (groups contain
  only subcommands, at most two levels, no mixing with regular options, no
  required/choices/autocomplete on subcommands). `parsePrefixInvocation`,
  `subcommandsFromSlash` and the `PrefixInvocation` type are exported.
- `componentsDir` is now read: component (button, select, modal) and
  autocomplete handler modules are loaded from a directory and registered on
  the interaction router, completing the file-based setup next to
  `commandsDir` and `eventsDir`. One handler per module: `{ customId, run }`
  registers a component handler, `{ command, run }` an autocomplete handler;
  `component`/`autocomplete` named exports work too. Setting both fields or
  neither, a missing `run`, an invalid `customId`, or two files for the same
  id/command are rejected at load with the file path. `loadInteractionHandlers`
  and the `LoadedInteractionHandler` type are exported for programmatic use.
- `mentionable` and `attachment` command-option types, mapped to Discord's
  application-command types and accepted by `validate` (they are slash-only
  value types, so choices and autocomplete stay rejected).
- `renderHelp()` and `groupCommandsByCategory()` group commands by their
  existing `category` field, sort sections and names deterministically, and
  return either a Discord-ready text block or structured sections for embeds.
  Commands without a category fall into `general`; `categoryOrder` and
  `fallbackCategory` customise the output.
- `examples/basic-bot`: a runnable plain-JavaScript bot for Node 20+ with one
  slash + prefix command, no build step, and a README covering install,
  slash-command registration, and token-free `validate`.
- Turkish (`README.tr.md`) and German (`README.de.md`) READMEs with a language
  switcher on every page.
- Issue templates, pull request template, roadmap, and code of conduct.
- Coverage gate (90/85/90/90 statements/branches/functions/lines), with the
  coverage report uploaded as a CI artifact.
- A Node 20 smoke job in CI that builds the package and imports the shipped
  entry points on the minimum runtime the library declares (`engines >=20`).
  The full test matrix stays on Node 22/24 because vitest 5 requires 22.12+.
- Tests for slash/prefix option mapping and package version fallback.
- Tests for the `--version`/`-v` flag and for the `validate` exit-code wiring
  in `run()` (success and failure).
- `isAdministrator` exported from the package root for downstream permission checks.
- `hasAnyPermission()` and `hasAllPermissions()` helpers for component,
  autocomplete, and user code that needs an any-of or all-of check. Both keep
  Discord's `Administrator` implication, the guild-only rule, and the
  case-insensitive name matching of `hasPermission()`, and ignore non-string
  entries from untyped callers.
- Guild-scoped command cooldowns: `cooldownScope: "guild"` shares one window
  between every member of a server (the key becomes `command:guild:guildId`),
  while the default `user` scope keeps the existing `command:userId` key.
- `ctx.guildId` on command contexts, plus exported `hasPermission` and
  `isOwner` helpers for button, select, modal, and autocomplete handlers.
- API reference in `docs/API.md`, kept in sync with the package root exports by
  `tests/api-docs.test.ts`, and a rewritten `CONTRIBUTING.md` with the Node
  versions, repository layout, testing and release rules.
- `docs/MIGRATION.md`: a step-by-step guide for moving a raw discord.js bot to
  sparkcord (command modules, options, prefix commands, permissions, cooldowns,
  components, autocomplete, events, slash registration, error handling), linked
  from every README.

### Changed

- Prefix commands now enforce their declared option rules. An invocation that
  omits a `required` option, uses a value outside `choices`, passes a
  non-numeric value to an `integer`/`number` option, or names no valid
  subcommand is refused instead of running with incomplete data. The reply can
  be suppressed with `denyReplies: false`.
- `optionsFromPrefix()` keeps an unrecognised `boolean` token as the written
  string (e.g. `"maybe"`) instead of silently coercing it to `false`; `0`,
  `false`, `no`, and `off` are now recognised as `false`.
- `CommandContext` now carries `commandType` and `targetId`, and
  `HelpCommand` reports `type`. Code that builds these objects by hand needs
  the new fields; contexts produced by the framework always set them.
- `CommandDefinition` is now a discriminated union: chat-input commands still
  require `description` at compile time, while USER/MESSAGE context menu
  commands may omit it (Discord never sends one for them).
- `attach()` listens for `clientReady` by default. discord.js 14.16 renamed
  `ready` to `clientReady`, and v15 removed the old name; the deprecated event
  is still available through the new `readyEvent: "ready"` option. The starter
  template and the migration guide now use `clientReady` too.
- The source is now type-checked with the stricter compiler options in
  `tsconfig.strict.json` (`noUncheckedIndexedAccess`,
  `noPropertyAccessFromIndexSignature`, `exactOptionalPropertyTypes`,
  `noImplicitReturns`, `noFallthroughCasesInSwitch`, `noImplicitOverride`) as
  part of `npm test`. The index-safety fixes are behaviour-preserving: prefix
  parsing still rejects an empty command name, and `customIdHead()` still
  returns `null` for a missing head.
- CI now requests a read-only workflow token (`permissions: contents: read`),
  cancels superseded runs on the same ref, and bounds each job with a timeout,
  so an obsolete run or a stuck install cannot hold a runner indefinitely.

### Security

- Autocomplete handlers now pass the same `ownerOnly`, `guildOnly`, and
  `permissions` gate as slash and prefix commands. Discord sends autocomplete
  interactions before any reply, and `handleInteraction()` used to dispatch
  them directly, so a member refused by `/secret` could still run its
  autocomplete handler and read the suggestions. A denied member now gets
  `{ ok: false, reason }` with no suggestions and the handler is not invoked.
- Refreshed the `ws` lockfile entry to 8.23.2, clearing the high-severity
  unbounded-pong memory-exhaustion advisory (`GHSA-37g9-w4hg-h9qr`) reported by
  `npm audit` through the dev-only `discord.js` dependency tree.
- Upgraded `vitest` and `@vitest/coverage-v8` to the 5.1 line (currently
  5.1.2), clearing the dev-only dependency advisories.

### Fixed

- Malformed interaction payloads can no longer hang or reject the router:
  `subcommandsFromSlash()` and `optionsFromSlash()` stop when a subcommand's
  `options` point back at an ancestor instead of descending forever, and
  `interactionKind()` treats a throwing discord.js predicate as "no match"
  (falling back to the raw `type`) instead of letting it escape
  `handleInteraction()`.
- Autocomplete handlers that return their choices now have them sent.
  `handleInteraction()` always acknowledged with an empty list, so the
  documented `run({ focused }) { return [...] }` pattern showed an empty
  picker. A returned array is now used as the acknowledgement, a non-array
  return still closes the picker with `[]`, and a handler that answered
  through `raw.respond()` itself keeps working when the fallback
  acknowledgement fails.
- Slash and autocomplete permission checks now read `interaction.memberPermissions`
  instead of `member.permissions`. `member.permissions` is only a
  `PermissionsBitField` for a cached `GuildMember` - an uncached member carries the
  raw string bitfield, so every permission-gated command was denied in large
  guilds - and it ignores channel overwrites. `memberPermissions` is computed from
  the interaction payload, works without the member cache, and is channel-scoped.
  `member.permissions` stays as a fallback for mocks and older clients.
- Command and event modules whose `name` is not a non-empty string are
  rejected by the loader with the file path. A numeric event name used to load
  and then register under its stringified form (`"123"`), so the handler
  silently never ran; a numeric command name failed later without the path.
- Slash registration and `sparkcord validate` now enforce Discord's cap of 100
  `CHAT_INPUT` commands per scope. A 101st command used to pass validation and
  then make the whole bulk overwrite fail, leaving every slash command
  unregistered; `registerSlash()` now rejects with a message naming the limit
  and `validate` reports it as an issue.
- A nullish slash-registration rejection is logged instead of throwing a
  `TypeError` inside the async ready handler (which surfaced as an unhandled
  rejection and could terminate the process).
- `prepare` no longer fails with `tsc: not found` when sparkcord is installed
  from a tarball or another project's `node_modules`: it builds when
  TypeScript is available, keeps the shipped `dist/` when it is not, and only
  fails with an actionable message when neither exists. A bot scaffolded by
  `sparkcord init` from a packaged install can `npm install` again.
- `attach()` keeps per-client state instead of two global flags: re-attaching
  the same client no longer duplicates its gateway listeners, every attached
  client runs its ready handler exactly once, and readiness uses
  `client.isReady()` when the client exposes it (`client.user` is set slightly
  before discord.js emits `ready`).
- A single malformed command no longer disables every slash command.
  `slashPayload()` validates each command, logs the offending file, and keeps
  the valid ones instead of letting Discord reject the whole bulk payload
  (an uppercase name, an unknown option type, or a typo'd permission used to
  leave the bot with zero slash commands).
- A `kind: "prefix"` command can no longer run from a slash interaction
  (for example a stale command still registered in Discord while
  `autoRegister` is off); slash routing now mirrors `prefixable()`.
- The command loader skips `node_modules`, so a `commandsDir` pointed at a
  project root no longer imports every dependency as a command.
- `SparkBot.load()` rejects an `eventsDir` that is missing or not a directory,
  and `validateCommands()` reports a missing commands directory instead of
  "0 command(s) OK" - both now match the runtime's `commandsDir` check.
- `InteractionRouter.onAutocomplete()` rejects a non-string command with a
  clear error instead of failing later with `toLowerCase is not a function`.
- `sparkcord validate` now reports every command module that fails to load
  instead of stopping at the first one. `loadCommands()` and `loadEvents()`
  accept an optional third `onError` callback for callers that want to keep
  going; the runtime omits it and still fails fast on a broken module.
- An autocomplete interaction with no registered handler, or one whose
  handler throws, is now acknowledged with an empty choice list. The access
  gate already answered denied members, but a miss or a failing handler left
  Discord waiting for a response until the picker timed out. The same fallback
  now also closes a handler that succeeds without calling `respond()` (for
  example one that returns suggestions instead of sending them). A failing
  acknowledgement (expired interaction, or the handler already answered) is
  ignored and the `InvokeResult` is unchanged.
- Command and event loaders now load `.mts` and `.cts` modules, and skip
  `.d.mts` / `.d.cts` declarations. The extension allowlist only held `.js`,
  `.mjs`, `.cjs` and `.ts`, so a TypeScript file using the ESM or CommonJS
  extension was silently ignored even though the same type-stripping runtime
  handles all three. `assertLoadable()` now treats every TypeScript extension
  alike, so a Node without type support still fails with the clear
  `Cannot import TypeScript command` message instead of
  `ERR_UNKNOWN_FILE_EXTENSION`.
- Automatic slash registration is skipped (with a warning) when no command is
  slashable. `commands.set([])` is a bulk overwrite that deletes every command
  in the scope, so an existing-but-empty commands directory, an unreadable one,
  or a bot with only prefix commands used to wipe the application's registered
  commands on `ready`. `registerSlash()` is unchanged for a deliberate clear.
- `sparkcord init --version` / `-v` (and the same flags after any subcommand)
  now print the package version instead of running the subcommand: `init -v`
  used to scaffold into the current directory even though the CLI help and
  README promise the flag is accepted after a subcommand like `--help`.
- `SparkBot.load()` now fails with `commandsDir is not a directory: <path>`
  when the commands path is missing or is a file. It used to load zero
  commands, and the `ready` handler then bulk-overwrote Discord's command list
  with an empty payload, deleting every registered command. `validate` already
  reported this error.
- `handleInteraction()` no longer throws from `name.toLowerCase()` when the
  interaction's `commandName` is a truthy non-string (a number or an object).
  The autocomplete gate only looks up a string name, and the slash path returns
  `{ ok: false, reason: "not-slash" }` like any other payload without a name.
- A denied autocomplete interaction is now acknowledged with an empty choice
  list. The access gate already kept the handler from running, but Discord kept
  waiting for a response until the interaction timed out. A failing
  acknowledgement (an expired interaction) still returns the denial result.
- `parsePrefixArgs()` and `optionsFromPrefix()` now stay total on untyped
  input. A non-string message content or prefix (a malformed gateway payload,
  or a plain-JavaScript `SparkOptions`) returns `null` instead of throwing out
  of `handleMessage()`, and a non-string positional argument no longer breaks
  boolean option coercion with `toLowerCase is not a function`.
- `renderHelp()` no longer throws when `prefix` is not a string: a Symbol or an
  object with a throwing `toString` used to abort the whole render inside the
  header template literal. Only a real string is interpolated now, matching how
  the other `HelpOptions` fields are normalised.
- `hasAllPermissions()` no longer answers `true` for a malformed permission
  list. A non-array argument (a bare string, `null`, a `Set`) was normalised to
  an empty list, and `Array.prototype.every` made that vacuously true, so a gate
  written as `if (!hasAllPermissions(ctx, perms)) return;` passed without
  checking anything. Both `hasAnyPermission()` and `hasAllPermissions()` now
  reject a non-array with `false`. `isOwner()` likewise rejects a non-array
  `owners` value: `includes()` on a string substring-matched, so the user id
  `"4"` counted as an owner when `owners` was `"42"`.
- `groupCommandsByCategory()` and `renderHelp()` now normalise a malformed
  `HelpOptions` object instead of throwing: a null options object, a string
  `categoryOrder`, or a numeric `fallbackCategory` fall back to the documented
  defaults. `isAdministrator()` and `hasPermission()` likewise ignore
  non-string entries in the member permission set and fail closed.
- `sparkcord init --force` now keeps every existing file instead of
  overwriting it with the template. `--force` only bypasses the refusal on an
  existing `package.json` (which is updated in place with the `sparkcord`
  dependency), matching the CLI promise that existing files are never
  overwritten. Filesystem failures (a file ancestor, a template directory
  colliding with a file, an unreadable `package.json`) now return exit code `1`
  with a one-line error instead of escaping as a stack trace.
- A command with a malformed `options` field is now rejected at registration
  (`Invalid options for <name>: expected an array of option objects`) instead of
  loading and then breaking every slash registration (`map is not a function`)
  or prefix invocation (`forEach is not a function`). Non-object option entries
  are rejected too, and `toSlashPayload()` / `optionsFromPrefix()` stay total
  when called directly with an unvalidated definition.
- The public helpers that accept `unknown` now return their documented empty
  result for a nullish or primitive payload instead of throwing a `TypeError`:
  `interactionKind()` returns `"unknown"`, `customIdHead()` returns `null`,
  `optionsFromSlash()` returns `{}`, and `groupCommandsByCategory()` /
  `renderHelp()` skip such entries. The help guard for entries without a usable
  name was unreachable because reading `"definition" in entry` threw first.
- `onComponent({ customId })` now registers under the first `customId`
  segment, the same key `dispatch()` looks up, and rejects an id that can never
  match (a second `_` segment, or a value outside the `[a-zA-Z0-9-]`
  allowlist). Registering `"ticket_close"` used to store a handler that no
  interaction could ever reach, because dispatch only matched `"ticket"`.
- A malformed `permissions` field on a command is now rejected at registration
  (`Invalid permissions for <name>: expected an array of permission names`) and
  denied fail-closed by `checkCommandAccess()`. An untyped `.js` command with
  `permissions: "BanMembers"` used to throw from the access check outside the
  caller's error handling, while a `Set` or bitfield has no `length` and
  silently disabled the gate, registering the command as public.
  `toSlashPayload()` now refuses to build a payload for such a command instead
  of dropping its `default_member_permissions`.
- `npm run typecheck` now checks the tests as well. `tsconfig.json` no longer
  sets `rootDir: src` while including `tests`, which made a plain
  `tsc -p tsconfig.json` fail with `TS6059` and left test type errors invisible
  to CI; the build keeps its own `rootDir` through `tsconfig.build.json`.
- `sparkcord init` now writes the starter `.gitignore` even when sparkcord was
  installed from a packed tarball. npm's packlist always drops `.gitignore`
  files from packages, so the template ships it as `gitignore` and `init`
  restores the dot name. Previously a freshly scaffolded project had nothing
  ignoring `.env`, so `git add .` staged the bot token.
- `sparkcord init --help` (and `-h`) now prints the usage text instead of
  scaffolding a starter bot into the current directory, and
  `sparkcord validate --help` no longer lints that directory. Both used to
  ignore the flag because only the leading argument was inspected.
- `sparkcord validate <path>` no longer prints `0 command(s) OK` and exits `0`
  when the path exists but is a file. A non-directory target is reported as
  `not a directory` and exits `1`; when no path is given, a `src/commands` file
  is skipped and `commands/` is still tried. `sparkcord init <path>` now refuses
  a file target with a one-line error instead of an unhandled `EEXIST` stack
  trace, and leaves the file untouched.
- Select menus, modal submits, autocomplete and context menus now route with
  real discord.js interactions. `interactionKind()` collected discord.js'
  select-menu predicates (`isStringSelectMenu()` and friends) and called them
  unbound, so `this` was `undefined` and the first predicate threw a
  `TypeError` before the interaction could be dispatched or acknowledged. Each
  predicate is now called with the interaction as its receiver; mocks that use
  arrow functions behave as before.
- `new SparkBot({ prefix: undefined })` now keeps the `"!"` default instead of
  silently disabling every prefix command. The `options` spread overwrote the
  default with `undefined` (common with `prefix: process.env.PREFIX`), and
  `startsWith(undefined)` only matched the literal string `"undefined"`.
- A command that throws a nullish value (`throw undefined`,
  `Promise.reject()`) no longer makes `invoke()` reject from its own error
  handler. It is reported as `{ ok: false, reason: "command-error" }`, logged,
  and answered with the generic failure reply like any other command error.
- The scaffolded starter now depends on the same `discord.js` range as the
  library peer (`^14.28.1`). The template and the CLI fallback pinned
  `^14.16.0`, so a starter install could resolve an older discord.js and npm
  reported a peer conflict. `init` now reads the range from the package it was
  installed from, and a test keeps the template in sync.
- `sparkcord validate` now reports a command module that throws a non-`Error`
  value (`throw null`, `throw undefined`, a symbol) instead of crashing with
  `TypeError: Cannot read properties of null (reading 'message')` from its own
  error handler.
- `packageVersion()` no longer returns a non-string `version` from a
  hand-edited `package.json` (a number, `null`, or an empty string) as if it
  were a string; it falls back to `1.0.0` instead.
- The README invite links now use the permission bitfield they describe
  (`2147568640`: View Channel, Send Messages, Embed Links, Read Message
  History, Use Application Commands). The previous value also granted Send
  Messages in Threads but not Embed Links or Use Application Commands, so a
  bot invited from the docs could not send the embeds the starter advertises.
- A `guildOnly` command is no longer registered in DMs. `toSlashPayload()` now
  sends `dm_permission: false`, so Discord hides the command from the DM
  command picker instead of showing it and rejecting every use with "This
  command can only be used in a server." Permission-gated commands are hidden
  too: guild permissions do not exist in DMs, so the runtime check always
  denies them there. Commands with neither `guildOnly` nor `permissions` keep
  Discord's default and stay available in DMs.
- A malformed command module now produces one issue instead of aborting the
  whole run. `sparkcord validate` formats unprintable values (BigInt, cyclic
  objects, a throwing `toJSON`) without letting `JSON.stringify` throw, and
  contains any per-command validation crash against that file. The command
  registry rejects a non-string command name with `Invalid command name`
  instead of a bare `name.toLowerCase is not a function`, and the command
  loader skips entries it cannot stat instead of crashing on a broken symlink
  and stops at a symlink cycle instead of recursing forever.
- `sparkcord init` now rewrites the generated `sparkcord` dependency to a
  relative `file:` path from the new project to the package that produced the
  scaffold. `node dist/cli.js init ../my-bot` therefore creates a project whose
  `npm install` links the right checkout; previously `file:..` pointed at the
  target's parent and the first `import "sparkcord"` failed with
  `ERR_MODULE_NOT_FOUND`.
- The generated starter no longer runs `node --env-file=.env`, which exited
  with code 9 before any project module loaded when `.env` was missing. The
  documented `npm start` flow now reaches `src/load-env.ts` and the project's
  own `Missing DISCORD_TOKEN` message instead of Node's bare `.env: not found`.
- `sparkcord validate` now rejects three more option specs the Discord API
  refuses with `50035 Invalid Form Body`: duplicate option names within one
  command, a non-boolean `required` flag, and a choice `value` whose type does
  not match the option (a string value on an `integer`/`number` option, a
  number on a `string` option, or a fractional/out-of-range value on an
  `integer` option). Previously `validate` exited `0` and slash registration
  failed at startup, dropping every command from the picker.
- The package `bin` entry (`sparkcord init`, `sparkcord validate`, `--help`,
  `--version`) no longer exits silently when npm invokes it through the
  `node_modules/.bin` symlink. `invokedDirectly()` now compares canonical
  (`realpath`) paths instead of lexical ones, so it recognises the same file
  behind a link while direct `node dist/cli.js` runs stay unchanged.
- `sparkcord validate` now rejects a malformed `aliases` field instead of
  trusting it. A string was iterated as characters (registering `h`/`e`/`l`/`p`),
  a number threw a `TypeError` that aborted the whole run, and an alias with a
  space passed validation but could never be invoked. Aliases must be an array
  of lowercase names of 1-32 chars `[a-z0-9_-]`.
- `sparkcord validate` now rejects a non-string command or option `name` /
  `description` instead of letting `RegExp.test()` coerce it and passing it to
  `commands.set()`. `name: 42`, `description: 42`, `description: {}` and the
  option equivalents used to print `command(s) OK` and then fail at boot with
  `50035 Invalid Form Body`, dropping every command.
- Slash command options can set `autocomplete: true`; the flag now reaches
  `application.commands.set()`, so Discord opens the picker and the
  `onAutocomplete` handler finally runs. `validate` rejects the flag on an
  unsupported type or together with `choices`, matching Discord's rules.
- A command whose `run()` throws is now logged once as
  `[sparkcord] command <name> failed (<kind>): …` before the generic
  "Command failed. Check the bot logs." reply. Previously the error was
  swallowed, so the logs the reply points at contained nothing. Options,
  arguments, and message content are never written to the line.
- A command name that matches an earlier command's alias is now rejected with
  `Duplicate command: <name> (already an alias of <owner>)` instead of silently
  taking over the alias. Registration validates the name and every alias before
  mutating the registry, so a rejected module leaves no half-registered command,
  and `sparkcord validate` reports these collisions.
- Channel, user, role and mentionable select menus now reach
  `bot.interactions.onComponent` handlers. Only `isStringSelectMenu()` was
  recognised, so the other four pickers were classified as `unknown`, skipped
  without an acknowledgement and shown as "This interaction failed".
- A command that calls `ctx.raw.deferReply()` and then `ctx.reply()` now
  completes the deferred reply with `editReply()` instead of posting a second
  message. The "Bot is thinking…" placeholder no longer lingers next to the
  real answer. `followUp()` is used only after a reply was already sent.
- Colocated test modules no longer abort startup: the loader skips
  `*.test.js|mjs|cjs|ts` and `*.spec.js|mjs|cjs|ts` alongside `*.d.ts`, so a
  JavaScript bot with tests next to its commands boots again.
- An error thrown by a button, select menu, modal or autocomplete handler no
  longer escapes as an unhandled rejection from the `interactionCreate`
  listener; it is logged with the interaction kind and id and returned as
  `{ ok: false, reason }`. The `interactionCreate` and `messageCreate`
  listeners also catch unexpected failures instead of terminating the process.
- An error thrown or rejected by a file-based event handler no longer escapes
  `client.on`/`client.once` as an unhandled rejection. `SparkBot.attach` logs
  `[sparkcord] event <name> failed: …` and the listener returns normally, so a
  single broken module in `eventsDir` cannot terminate the process.
- Turkish and German READMEs now document the `github:` install path and the
  `prepare` build, keeping the translated library snippet in sync with English.
- Commands with `permissions` no longer reject guild owners and roles that hold
  Discord's `Administrator` flag; the flag now satisfies every required
  permission, matching Discord's own semantics.
- Slash registration sends `default_member_permissions` derived from
  `command.permissions`, so gated commands are hidden from members who cannot
  use them. Unknown permission names now fail payload build and
  `sparkcord validate` instead of registering the command as public.
- Runtime permission checks resolve names case-insensitively and by Discord
  bit, so `banmembers` matches `BanMembers` and aliases such as
  `ManageEmojisAndStickers` match `ManageGuildExpressions` instead of denying
  the member who holds the permission.
- `sparkcord validate` now enforces Discord's command-option limits, so a
  directory it accepts can no longer fail `commands.set()` with
  `50035 Invalid Form Body`: required options after an optional one, more than
  25 options, more than 25 choices, choices on a type that cannot carry them,
  and option descriptions or choice names/values longer than 100 characters
  are all reported.
- `sparkcord validate` now reports an unprintable `cooldownScope` (a BigInt,
  symbol, cyclic object, or an object whose `toJSON` throws) as an issue
  instead of aborting with a `TypeError` from `JSON.stringify`. The message
  now uses the same non-throwing formatter as the other untyped command
  fields, so the remaining checks for that command still run.
- `sparkcord init` now merges the template into existing directories instead
  of skipping them wholesale. Re-running `init --force` on a project that
  already had `src/` used to leave the starter without `src/index.ts`,
  `src/load-env.ts`, or its command and event modules while still printing
  that the project was ready. Existing files are still never overwritten, and
  a template directory that collides with an existing file is still refused.
- TypeScript command loading now detects the real Node flags: a negated
  `--no-experimental-strip-types` no longer counts as support (it matched the
  old substring check), `--experimental-transform-types` and a loader flag in
  `NODE_OPTIONS` are honoured, and `process.features.typescript` is still
  trusted when Node reports native support.
## [1.0.0] - 2026-09-26

### Added

- File-based command and event loaders.
- Slash and prefix command registration.
- Cooldowns, owner-only commands, guild-only commands, and permission helpers.
- Button, select, modal, and autocomplete routing by `customId`.
- `sparkcord validate` for token-free command-directory linting.
- `sparkcord init` starter bot scaffold.
- Tests that never open a Discord gateway or read a token.
