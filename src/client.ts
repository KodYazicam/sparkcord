import { statSync } from "node:fs";
import { CommandRegistry } from "./handlers/registry.js";
import { loadCommands, loadEvents, loadInteractionHandlers, loadPlugins } from "./loaders/files.js";
import { PluginRegistry } from "./plugins.js";
import type { SparkPlugin } from "./plugins.js";
import { checkCommandAccess } from "./utils/permissions.js";
import { CooldownStore, cooldownKey } from "./utils/cooldown.js";
import {
  checkPrefixInvocation,
  deferTo,
  parsePrefixArgs,
  parsePrefixInvocation,
  subcommandsFromSlash,
  toSlashPayload,
  optionsFromSlash,
  replyTo,
} from "./utils/slash.js";
import {
  InteractionRouter,
  appPermissionsOf,
  focusedOptionType,
  interactionKind,
  memberPermissionsOf,
  messageBotPermissions,
  messageMemberPermissions,
  normalizeAutocompleteChoices,
} from "./utils/interactions.js";
import { commandLimitIssues, validateDefinition, type CommandTypeCounts } from "./validate.js";
import { isDiscordLocale } from "./utils/locales.js";
import type {
  CommandType,
  LoadedEvent,
  SparkClientLike,
  SparkOptions,
} from "./types.js";
import type { DiscordLocale } from "./utils/locales.js";

export interface InvokeResult {
  ok: boolean;
  reason?: string;
  remainingMs?: number;
  value?: unknown;
}

/** Everything invoke() needs about one slash or prefix invocation. */
type InvocationContext = {
  userId: string;
  guildId?: string | null;
  channelId?: string | null;
  /** Discord locale of the invoking user, when the payload provides a known one. */
  locale?: DiscordLocale | null;
  /** Discord locale of the guild, when the payload provides a known one. */
  guildLocale?: DiscordLocale | null;
  inGuild: boolean;
  memberPermissions: Set<string>;
  /** Permissions held by the bot itself; absent means none are known. */
  botPermissions?: Set<string>;
  raw: unknown;
  args?: string[];
  kind: "slash" | "prefix";
  commandType?: CommandType;
  targetId?: string | null;
  subcommand?: string | null;
  subcommandGroup?: string | null;
  options?: Record<string, unknown>;
};

/**
 * Permission names of an untyped invoke context as a Set.
 *
 * The context is built by plain JavaScript callers as well as the two entry
 * points. A bare string used to iterate as single characters, a Map yields
 * pairs, and a hostile iterable can throw halfway: keep only string names from
 * a real iterable, like the permission helpers already do.
 */
function permissionNameSet(value: unknown): Set<string> {
  if (value instanceof Set) return value as Set<string>;
  const names = new Set<string>();
  if (!value || typeof value === "string") return names;
  let factory: unknown;
  try {
    factory = (value as { [Symbol.iterator]?: unknown })[Symbol.iterator];
  } catch {
    return names;
  }
  if (typeof factory !== "function") return names;
  try {
    for (const name of value as Iterable<unknown>) {
      if (typeof name === "string") names.add(name);
    }
  } catch {
    // A malformed iterable keeps the names read before it failed.
  }
  return names;
}

/**
 * Keeps the declared InvocationContext shape for an untyped caller.
 *
 * `invoke()` is public and its context reaches it from plain JavaScript, so a
 * number where `CommandContext` declares a string used to run the command and
 * crash inside the handler on its first `.startsWith()`. Every field is read
 * once through a guard (a throwing getter is a missing field) and mapped to the
 * documented empty value when it has the wrong type.
 */
function normalizeInvocationContext(source: object): InvocationContext {
  const read = (key: string): unknown => {
    try {
      return (source as Record<string, unknown>)[key];
    } catch {
      return undefined;
    }
  };
  const userId = read("userId");
  const guildId = read("guildId");
  const channelId = read("channelId");
  const locale = read("locale");
  const guildLocale = read("guildLocale");
  const botPermissions = read("botPermissions");
  const args = read("args");
  const kind = read("kind");
  const commandType = read("commandType");
  const targetId = read("targetId");
  const subcommand = read("subcommand");
  const subcommandGroup = read("subcommandGroup");
  const options = read("options");
  const normalized: InvocationContext = {
    userId: typeof userId === "string" ? userId : "",
    guildId: typeof guildId === "string" ? guildId : null,
    channelId: typeof channelId === "string" ? channelId : null,
    inGuild: Boolean(read("inGuild")),
    memberPermissions: permissionNameSet(read("memberPermissions")),
    raw: read("raw"),
    kind: kind === "prefix" ? "prefix" : "slash",
    options:
      options && typeof options === "object" && !Array.isArray(options)
        ? (options as Record<string, unknown>)
        : {},
  };
  if (botPermissions !== undefined) normalized.botPermissions = permissionNameSet(botPermissions);
  // Only a locale this package knows the meaning of survives; a number, a
  // made-up code or an unreadable value is the documented null.
  if (isDiscordLocale(locale)) normalized.locale = locale;
  if (isDiscordLocale(guildLocale)) normalized.guildLocale = guildLocale;
  if (Array.isArray(args)) {
    // A Proxy around an array is still an Array to Array.isArray, but reading
    // its filter method can throw: an unreadable args array contributes no
    // words instead of rejecting the whole invoke().
    try {
      normalized.args = args.filter((arg): arg is string => typeof arg === "string");
    } catch {
      // Keep args undefined, the documented "no prefix words" shape.
    }
  }
  if (commandType === "chat" || commandType === "user" || commandType === "message") {
    normalized.commandType = commandType;
  }
  if (typeof targetId === "string") normalized.targetId = targetId;
  if (typeof subcommand === "string") normalized.subcommand = subcommand;
  if (typeof subcommandGroup === "string") normalized.subcommandGroup = subcommandGroup;
  return normalized;
}

/**
 * Discord application-command type of an interaction.
 *
 * discord.js exposes one predicate per flavour plus a `commandType` field;
 * mocks may only provide the predicates. The interaction `type` is not used:
 * every application command interaction (slash and context menu) has type 2,
 * so it cannot tell them apart.
 */
function applicationCommandTypeOf(source: {
  isChatInputCommand?: () => boolean;
  isUserContextMenuCommand?: () => boolean;
  isMessageContextMenuCommand?: () => boolean;
  commandType?: unknown;
}): CommandType {
  try {
    if (typeof source.isUserContextMenuCommand === "function" && source.isUserContextMenuCommand()) {
      return "user";
    }
    if (
      typeof source.isMessageContextMenuCommand === "function" &&
      source.isMessageContextMenuCommand()
    ) {
      return "message";
    }
    if (typeof source.isChatInputCommand === "function" && source.isChatInputCommand()) return "chat";
  } catch {
    // A malformed predicate must not escape the router; fall back to the field.
  }
  if (source.commandType === 2) return "user";
  if (source.commandType === 3) return "message";
  return "chat";
}

/**
 * Rest of a message that starts with a mention of `botId`, or null.
 *
 * Discord writes a user mention as `<@id>` and the guild-nickname form as
 * `<@!id>`; both name the same user, so both are accepted for the bot itself.
 * A mention of anybody else is not a prefix.
 */
function stripMention(content: string, botId: string | undefined): string | null {
  if (!botId) return null;
  const match = /^<@!?([^>]+)>/.exec(content);
  if (!match || match[1] !== botId) return null;
  return content.slice(match[0].length);
}

/**
 * A Discord locale from an untyped interaction field, or null.
 *
 * The payload is `unknown` at the edges: a mock can return a number or an
 * unknown code, and a throwing getter must read like a missing field.
 */
function localeOf(
  source: { locale?: unknown; guildLocale?: unknown },
  key: "locale" | "guildLocale",
): DiscordLocale | null {
  try {
    const value = source[key];
    return isDiscordLocale(value) ? value : null;
  } catch {
    return null;
  }
}

export class SparkBot {
  readonly options: Required<Pick<SparkOptions, "commandsDir" | "prefix">> & SparkOptions;
  readonly commands = new CommandRegistry();
  readonly cooldowns = new CooldownStore();
  readonly interactions = new InteractionRouter();
  readonly plugins = new PluginRegistry();
  events: LoadedEvent[] = [];
  ready = false;
  // Per-client bookkeeping: a WeakSet keeps a client attached exactly once
  // and lets each client run its ready handler exactly once.
  private readonly attachedClients = new WeakSet<SparkClientLike>();
  private readonly readyHandled = new WeakSet<SparkClientLike>();

  constructor(options: SparkOptions) {
    // SparkOptions is plain JavaScript at the edges: a nullish or primitive
    // argument used to throw a native TypeError on the first property read.
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      throw new Error("SparkBot requires an options object with commandsDir");
    }
    this.options = {
      autoRegister: true,
      denyReplies: true,
      mentionPrefix: true,
      ...options,
      prefix: options.prefix ?? "!",
      commandsDir: options.commandsDir,
    };
  }

  /**
   * Registers a plugin. Call before `load()` so its `setup` hook runs; a
   * plugin added later still receives the runtime hooks from then on.
   */
  use(plugin: SparkPlugin): this {
    this.plugins.use(plugin);
    return this;
  }

  async load(): Promise<this> {
    // SparkOptions is plain JavaScript at runtime. A numeric prefix, a string
    // owners list, or a typo'd readyEvent used to be accepted silently and then
    // disable prefix commands, owner checks, or readiness for the whole run, so
    // reject them at startup like the directory options below.
    const prefix: unknown = this.options.prefix;
    if (typeof prefix !== "string") {
      throw new Error(`prefix must be a string (got ${typeof prefix})`);
    }
    const owners: unknown = this.options.owners;
    if (
      owners !== undefined &&
      (!Array.isArray(owners) || owners.some((id) => typeof id !== "string"))
    ) {
      throw new Error("owners must be an array of user id strings");
    }
    const devGuildId: unknown = this.options.devGuildId;
    if (devGuildId !== undefined && (typeof devGuildId !== "string" || !devGuildId)) {
      throw new Error("devGuildId must be a non-empty string");
    }
    const readyEvent: unknown = this.options.readyEvent;
    if (readyEvent !== undefined && readyEvent !== "clientReady" && readyEvent !== "ready") {
      throw new Error('readyEvent must be "clientReady" or "ready"');
    }
    const autoRegister: unknown = this.options.autoRegister;
    if (autoRegister !== undefined && typeof autoRegister !== "boolean") {
      throw new Error("autoRegister must be a boolean");
    }
    const denyReplies: unknown = this.options.denyReplies;
    if (denyReplies !== undefined && typeof denyReplies !== "boolean") {
      throw new Error("denyReplies must be a boolean");
    }
    const mentionPrefix: unknown = this.options.mentionPrefix;
    if (mentionPrefix !== undefined && typeof mentionPrefix !== "boolean") {
      throw new Error("mentionPrefix must be a boolean");
    }
    // A missing or non-directory commandsDir used to load zero commands and
    // then bulk-overwrite Discord's command list with an empty payload on
    // ready. `validate` already reports this as an error; the runtime must too.
    let isDirectory = false;
    try {
      isDirectory = statSync(this.options.commandsDir).isDirectory();
    } catch {
      // Fall through to the same error as a path that exists but is a file.
    }
    if (!isDirectory) {
      throw new Error(`commandsDir is not a directory: ${this.options.commandsDir}`);
    }
    const cmds = await loadCommands(this.options.commandsDir);
    for (const cmd of cmds) this.commands.register(cmd);
    if (this.options.eventsDir) {
      // Same reasoning as commandsDir: a typo'd path used to load zero events
      // and leave the bot silently without its event handlers.
      let eventsIsDirectory = false;
      try {
        eventsIsDirectory = statSync(this.options.eventsDir).isDirectory();
      } catch {
        // Fall through to the same error as a path that exists but is a file.
      }
      if (!eventsIsDirectory) {
        throw new Error(`eventsDir is not a directory: ${this.options.eventsDir}`);
      }
      this.events = await loadEvents(this.options.eventsDir);
    }
    if (this.options.componentsDir) {
      // Same reasoning as commandsDir/eventsDir: a typo'd path must not leave
      // the bot silently without its button and autocomplete handlers.
      let componentsIsDirectory = false;
      try {
        componentsIsDirectory = statSync(this.options.componentsDir).isDirectory();
      } catch {
        // Fall through to the same error as a path that exists but is a file.
      }
      if (!componentsIsDirectory) {
        throw new Error(`componentsDir is not a directory: ${this.options.componentsDir}`);
      }
      const handlers = await loadInteractionHandlers(this.options.componentsDir);
      // Two files for the same customId/command would silently shadow each
      // other in the router's maps, so reject them with both paths instead.
      const seen = new Map<string, string>();
      for (const loaded of handlers) {
        const key =
          loaded.kind === "component"
            ? `component:${loaded.handler.customId.toLowerCase()}`
            : `autocomplete:${loaded.handler.command.toLowerCase()}`;
        const previous = seen.get(key);
        if (previous) {
          const id = key.slice(key.indexOf(":") + 1);
          throw new Error(
            `Duplicate handler for ${id} in ${loaded.path} (already loaded from ${previous})`,
          );
        }
        seen.set(key, loaded.path);
        try {
          if (loaded.kind === "component") this.interactions.onComponent(loaded.handler);
          else this.interactions.onAutocomplete(loaded.handler);
        } catch (error) {
          throw new Error(`${loaded.path}: ${(error as Error | null | undefined)?.message ?? error}`);
        }
      }
    }
    // Plugins load last so setup() sees the final registries and can extend
    // them. `plugins` is plain JavaScript from the options object: a string or
    // object used to be iterated or throw mid-load.
    if (this.options.plugins !== undefined) {
      if (!Array.isArray(this.options.plugins)) {
        throw new Error("plugins must be an array of plugin objects");
      }
      for (const plugin of this.options.plugins) this.use(plugin);
    }
    if (this.options.pluginsDir) {
      // Same reasoning as commandsDir: a typo'd path must not silently leave
      // the bot without the plugins it expects.
      let pluginsIsDirectory = false;
      try {
        pluginsIsDirectory = statSync(this.options.pluginsDir).isDirectory();
      } catch {
        // Fall through to the same error as a path that exists but is a file.
      }
      if (!pluginsIsDirectory) {
        throw new Error(`pluginsDir is not a directory: ${this.options.pluginsDir}`);
      }
      const loadedPlugins = await loadPlugins(this.options.pluginsDir);
      for (const loaded of loadedPlugins) {
        try {
          this.use(loaded.plugin);
        } catch (error) {
          throw new Error(`${loaded.path}: ${(error as Error | null | undefined)?.message ?? error}`);
        }
      }
    }
    await this.plugins.setup(this);
    return this;
  }

  slashPayload(): Record<string, unknown>[] {
    const payload: Record<string, unknown>[] = [];
    for (const loaded of this.commands.all()) {
      if ((loaded.definition.kind ?? "both") === "prefix") continue;
      // Discord validates the bulk payload as a whole: one malformed command
      // (an uppercase name, an unknown option type, a typo'd permission) makes
      // commands.set() fail with 50035 and leaves the bot with zero slash
      // commands. Report the bad file and keep the valid ones.
      try {
        const issues = validateDefinition(loaded.definition, loaded.path);
        if (issues.length) {
          console.error(
            `[sparkcord] skipping slash command ${loaded.path}: ${issues.map((issue) => issue.message).join("; ")}`,
          );
          continue;
        }
        payload.push(toSlashPayload(loaded.definition));
      } catch (error) {
        console.error(
          `[sparkcord] skipping slash command ${loaded.path}:`,
          (error as Error | null | undefined)?.message ?? error,
        );
      }
    }
    return payload;
  }

  async registerSlash(client: SparkClientLike = this.options.client as SparkClientLike): Promise<void> {
    if (!client?.application?.commands) {
      throw new Error("client.application.commands is not available yet. Wait for ready.");
    }
    await this.registerSlashPayload(client, this.slashPayload());
  }

  /**
   * Registers an already-built payload.
   *
   * `attach()`'s ready handler reuses the payload it validated for the
   * emptiness check instead of building it twice, which used to log every
   * invalid command file twice.
   */
  private async registerSlashPayload(
    client: SparkClientLike,
    payload: Record<string, unknown>[],
  ): Promise<void> {
    if (!client?.application?.commands) {
      throw new Error("client.application.commands is not available yet. Wait for ready.");
    }
    // Discord rejects the whole bulk overwrite past a per-type cap, so fail
    // with a message that names the limit instead of a generic 50035.
    const counts: CommandTypeCounts = { chat: 0, user: 0, message: 0 };
    for (const entry of payload) {
      const type = entry["type"];
      if (type === 2) counts.user += 1;
      else if (type === 3) counts.message += 1;
      else counts.chat += 1;
    }
    const limits = commandLimitIssues(counts);
    if (limits.length) throw new Error(limits.join("; "));
    if (this.options.devGuildId) {
      await client.application.commands.set(payload, this.options.devGuildId);
    } else {
      await client.application.commands.set(payload);
    }
  }

  attach(client: SparkClientLike = this.options.client as SparkClientLike): this {
    if (!client) throw new Error("No Discord client provided.");
    // SparkOptions is plain JavaScript: a string or number client used to be
    // stored in the WeakSet bookkeeping (which throws for primitives) or fail
    // later on `.once`. Require the two listener methods the attach needs.
    if (typeof client.on !== "function" || typeof client.once !== "function") {
      throw new Error("client must be a discord.js Client (an object with on() and once())");
    }
    // Re-attaching the same client must not duplicate every gateway listener;
    // a different client keeps its own state instead of sharing one flag.
    if (this.attachedClients.has(client)) {
      this.options.client = client;
      return this;
    }
    this.attachedClients.add(client);
    this.options.client = client;
    const onReady = async () => {
      this.ready = true;
      // discord.js sets client.user before it emits ready, so both this call
      // and the ready event can reach here. Register slash commands and run
      // plugin ready hooks once per client.
      if (this.readyHandled.has(client)) return;
      this.readyHandled.add(client);
      if (this.options.autoRegister !== false) {
        try {
          // Discord's bulk overwrite replaces the whole command list, so an
          // empty payload deletes every registered command. An empty commands
          // dir (or a bot with only prefix commands) must not wipe them on ready;
          // registerSlash() stays available for a deliberate clear. Build the
          // payload once: registerSlashPayload() reuses it, so an invalid
          // command file is reported once instead of once per call.
          const payload = this.slashPayload();
          if (!payload.length) {
            console.warn("[sparkcord] no valid slashable commands loaded; skipping slash registration");
          } else {
            await this.registerSlashPayload(client, payload);
          }
        } catch (error) {
          // A nullish rejection must not turn this handler into an unhandled
          // rejection: the async listener has no caller to catch a TypeError.
          console.error(
            "[sparkcord] slash registration failed:",
            (error as Error | null | undefined)?.message ?? error,
          );
        }
      }
      // Runs even with autoRegister: false: readiness is independent of
      // registration, and a plugin error is contained by the registry.
      await this.plugins.ready(this, client);
    };
    // discord.js 14.16 renamed `ready` to `clientReady` and discord.js 15
    // removed the old name. Listening for `ready` still works on 14.x but
    // triggers its deprecation warning, so default to the current event and
    // keep `ready` available for older or custom clients.
    client.once(this.options.readyEvent ?? "clientReady", onReady);
    // Prefer discord.js's own readiness test: `user` is set slightly before
    // the ready event, while isReady() is exact.
    const alreadyReady =
      typeof client.isReady === "function" ? client.isReady() : Boolean(client.user);
    if (alreadyReady) void onReady();
    const reportFailure = (label: string) => (error: unknown) => {
      console.error(`[sparkcord] ${label} failed:`, error);
    };
    client.on("interactionCreate", (interaction) => {
      void this.handleInteraction(interaction).catch(reportFailure("interactionCreate"));
    });
    client.on("messageCreate", (message) => {
      void this.handleMessage(message).catch(reportFailure("messageCreate"));
    });
    for (const event of this.events) {
      const method = event.definition.once ? "once" : "on";
      const name = event.definition.name;
      client[method](name, (...args: unknown[]) => {
        const fail = (error: unknown) => {
          console.error(`[sparkcord] event ${name} failed:`, error);
        };
        try {
          const result = event.definition.run({ bot: this, client }, ...args);
          if (result && typeof (result as Promise<unknown>).then === "function") {
            return (result as Promise<unknown>).catch(fail);
          }
          return result;
        } catch (error) {
          fail(error);
          return undefined;
        }
      });
    }
    return this;
  }

  async handleInteraction(interaction: unknown): Promise<InvokeResult> {
    // Plugins run first so one can observe or veto every payload, including a
    // malformed one. A veto is reported like any other skipped invocation.
    if (!(await this.plugins.interaction(interaction, this))) {
      return { ok: false, reason: "plugin" };
    }
    try {
      return await this.routeInteraction(interaction);
    } catch (error) {
      // The payload comes from the gateway as `unknown` and this method is
      // documented to resolve to InvokeResult: a throwing getter or another
      // malformed shape must be reported, not escape as a rejection.
      console.error("[sparkcord] interaction routing failed:", error);
      return { ok: false, reason: "malformed-interaction" };
    }
  }

  private async routeInteraction(interaction: unknown): Promise<InvokeResult> {
    // Public method typed `unknown`: a nullish or primitive payload is simply
    // not a slash command, not a reason to throw while reading its predicates.
    if (interaction === null || typeof interaction !== "object") {
      return { ok: false, reason: "not-slash" };
    }
    const ix = interaction as {
      isChatInputCommand?: () => boolean;
      isUserContextMenuCommand?: () => boolean;
      isMessageContextMenuCommand?: () => boolean;
      commandType?: unknown;
      commandName?: string;
      targetId?: unknown;
      targetUser?: { id?: string } | null;
      targetMessage?: { id?: string } | null;
      user?: { id: string };
      guildId?: string | null;
      channelId?: string | null;
      locale?: unknown;
      guildLocale?: unknown;
      memberPermissions?: { toArray?: () => string[] } | null;
      member?: { permissions?: { toArray?: () => string[] } };
      appPermissions?: { toArray?: () => string[] } | null;
      respond?: (choices: unknown[]) => unknown;
    };
    const kind = interactionKind(interaction);
    // Autocomplete never reaches invoke(), so apply the same command gate here.
    // Discord sends these interactions before any reply, so a denied member must
    // neither run the handler nor receive its suggestions.
    if (kind === "autocomplete") {
      // commandName comes from an untyped payload: only a string can be looked
      // up, and a truthy number/object used to reach `name.toLowerCase()`.
      const name = ix.commandName;
      const loaded =
        typeof name === "string" && name ? this.commands.resolve(name, "chat") : undefined;
      if (loaded) {
        const denied = checkCommandAccess(
          loaded.definition,
          {
            userId: ix.user?.id ?? "",
            inGuild: Boolean(ix.guildId),
            memberPermissions: memberPermissionsOf(ix),
            botPermissions: appPermissionsOf(ix),
          },
          this.options.owners ?? [],
        );
        if (denied) {
          // Discord waits for a response to every autocomplete interaction.
          // The handler must not run for a denied member, so close the picker
          // with an empty list instead of leaving it pending until it times out.
          try {
            await ix.respond?.([]);
          } catch {
            // An expired or already-acknowledged interaction must not turn a
            // permission denial into a thrown router error.
          }
          return { ok: false, reason: denied };
        }
      }
    }
    if (kind === "button" || kind === "select" || kind === "modal" || kind === "autocomplete") {
      // Discord waits for an answer to every autocomplete interaction. A miss
      // (no registered handler) or a handler that throws used to leave the
      // picker pending until it timed out, while a denied member already got an
      // empty list. Close it the same way; a second acknowledgement (the
      // handler already responded) throws and is ignored.
      const acknowledgeAutocomplete = async (choices: unknown = []): Promise<void> => {
        if (kind !== "autocomplete") return;
        try {
          await ix.respond?.(
            normalizeAutocompleteChoices(choices, focusedOptionType(interaction)),
          );
        } catch {
          // Expired or already acknowledged: nothing left to answer.
        }
      };
      try {
        const result = await this.interactions.dispatch(interaction, this);
        // A handler can answer by returning an array of choices instead of
        // calling respond() itself; send exactly those. Anything else (no
        // return value, or a non-array) still closes the picker with an empty
        // list. When the handler already answered, the second acknowledgement
        // throws and the helper ignores it, so the result is unchanged.
        await acknowledgeAutocomplete(result.value);
        return result;
      } catch (error) {
        const message = (error as Error)?.message || "interaction-error";
        const target = interaction as { customId?: string; commandName?: string };
        const id = target.customId ?? target.commandName ?? "unknown";
        console.error(`[sparkcord] ${kind} ${id} failed:`, error);
        await acknowledgeAutocomplete();
        return { ok: false, reason: message };
      }
    }
    const commandName = typeof ix.commandName === "string" ? ix.commandName : "";
    const commandType = applicationCommandTypeOf(ix);
    if (commandType !== "chat") {
      // USER/MESSAGE commands are interactions with a target and no options;
      // they share the permission, owner, guild and cooldown pipeline through
      // invoke(), exactly like a slash command.
      if (!commandName) return { ok: false, reason: "not-slash" };
      return this.invoke(commandName, {
        userId: ix.user?.id ?? "",
        guildId: ix.guildId ?? null,
        channelId: ix.channelId ?? null,
        locale: localeOf(ix, "locale"),
        guildLocale: localeOf(ix, "guildLocale"),
        inGuild: Boolean(ix.guildId),
        memberPermissions: memberPermissionsOf(ix),
        botPermissions: appPermissionsOf(ix),
        raw: interaction,
        kind: "slash",
        commandType,
        targetId:
          typeof ix.targetId === "string"
            ? ix.targetId
            : typeof ix.targetUser?.id === "string"
              ? ix.targetUser.id
              : typeof ix.targetMessage?.id === "string"
                ? ix.targetMessage.id
                : null,
        options: {},
      });
    }
    if (typeof ix.isChatInputCommand === "function") {
      // interactionKind() already contained a throwing predicate, but a
      // stateful mock can throw only on this second call: fail closed instead
      // of rejecting a method documented to resolve to InvokeResult.
      let isChatInput = false;
      try {
        isChatInput = ix.isChatInputCommand();
      } catch {
        // Treated as "not a chat-input command".
      }
      if (!isChatInput) return { ok: false, reason: "not-slash" };
    }
    if (!commandName) return { ok: false, reason: "not-slash" };
    const { subcommand, subcommandGroup } = subcommandsFromSlash(interaction);
    return this.invoke(commandName, {
      userId: ix.user?.id ?? "",
      guildId: ix.guildId ?? null,
      channelId: ix.channelId ?? null,
      locale: localeOf(ix, "locale"),
      guildLocale: localeOf(ix, "guildLocale"),
      inGuild: Boolean(ix.guildId),
      memberPermissions: memberPermissionsOf(ix),
      botPermissions: appPermissionsOf(ix),
      raw: interaction,
      kind: "slash",
      commandType: "chat",
      targetId: null,
      subcommand,
      subcommandGroup,
      options: optionsFromSlash(interaction),
    });
  }

  async handleMessage(message: unknown): Promise<InvokeResult> {
    // Same as handleInteraction(): plugins see every payload first and may veto.
    if (!(await this.plugins.message(message, this))) {
      return { ok: false, reason: "plugin" };
    }
    try {
      return await this.routeMessage(message);
    } catch (error) {
      // Same contract as handleInteraction(): a malformed message is a result,
      // never a rejected promise.
      console.error("[sparkcord] message routing failed:", error);
      return { ok: false, reason: "malformed-message" };
    }
  }

  /**
   * This bot's user id from the attached client, or undefined when the client
   * is absent or its id is unreadable (a mock can expose a throwing getter).
   */
  private botUserId(): string | undefined {
    try {
      const id = this.options.client?.user?.id;
      return typeof id === "string" && id ? id : undefined;
    } catch {
      return undefined;
    }
  }

  private async routeMessage(message: unknown): Promise<InvokeResult> {
    // Same reasoning as handleInteraction(): only a real message object can be
    // a prefix command, and a malformed payload must not throw here.
    if (message === null || typeof message !== "object") {
      return { ok: false, reason: "not-command" };
    }
    const msg = message as {
      author?: { bot?: boolean; id: string };
      content?: string;
      guildId?: string | null;
      channelId?: string | null;
      member?: { permissions?: { toArray?: () => string[] } };
      guild?: { members?: { me?: unknown } | null } | null;
      channel?: { permissionsFor?: (member: unknown) => { toArray?: () => string[] } | null };
    };
    if (msg.author?.bot) return { ok: false, reason: "bot" };
    const content = typeof msg.content === "string" ? msg.content : "";
    let parsed = parsePrefixArgs(content, this.options.prefix);
    if (!parsed && this.options.mentionPrefix !== false) {
      // A mention is an explicit address, so it works next to the configured
      // prefix instead of replacing it. Strip the bot mention and parse the
      // rest with no prefix left; another user's mention does not match.
      const rest = stripMention(content, this.botUserId());
      if (rest !== null) parsed = parsePrefixArgs(rest, "");
    }
    if (!parsed) return { ok: false, reason: "not-command" };
    const loaded = this.commands.prefixable(parsed.name);
    if (!loaded) return { ok: false, reason: "unknown" };
    const invocation = parsePrefixInvocation(parsed.args, loaded.definition.options);
    return this.invoke(loaded.definition.name, {
      userId: msg.author?.id ?? "",
      guildId: msg.guildId ?? null,
      channelId: msg.channelId ?? null,
      inGuild: Boolean(msg.guildId),
      // Messages have no memberPermissions property: prefer the channel-scoped
      // set discord.js computes from the message, which honours overwrites,
      // and fall back to member.permissions for mocks, DMs and partials.
      memberPermissions: messageMemberPermissions(msg),
      botPermissions: messageBotPermissions(msg),
      raw: message,
      args: parsed.args,
      kind: "prefix",
      subcommand: invocation.subcommand,
      subcommandGroup: invocation.subcommandGroup,
      options: invocation.options,
    });
  }

  async invoke(name: string, ctx: InvocationContext): Promise<InvokeResult> {
    // InvocationContext is untyped at the edges, like SparkOptions: plain
    // JavaScript can pass null, a number, or hostile fields. Reject what cannot
    // be a context with a clear error (instead of a native TypeError, or
    // running the command with no user, guild or raw payload), then keep the
    // declared shape for the access check, the cooldown key and the handler.
    if (!ctx || typeof ctx !== "object" || Array.isArray(ctx)) {
      throw new Error("invoke requires a context object");
    }
    const context = normalizeInvocationContext(ctx);
    // commandType is optional on this public method, and an untyped caller may
    // pass null or garbage: only the two real context menu types survive.
    const commandType: CommandType =
      context.commandType === "user" || context.commandType === "message"
        ? context.commandType
        : "chat";
    const result = await this.invokeCommand(name, context, commandType);
    // Observational hook: runs for every outcome (unknown, denied, cooldown,
    // success, error) and cannot change the result.
    await this.plugins.command(
      result,
      {
        name,
        kind: context.kind,
        userId: context.userId,
        guildId: context.guildId ?? null,
        raw: context.raw,
      },
      this,
    );
    return result;
  }

  private async invokeCommand(
    name: string,
    ctx: InvocationContext,
    commandType: CommandType,
  ): Promise<InvokeResult> {
    const loaded =
      ctx.kind === "prefix"
        ? this.commands.prefixable(name)
        : this.commands.resolve(name, commandType);
    if (!loaded) return { ok: false, reason: "unknown" };
    // Mirror prefixable(): a prefix-only command must not run from a slash
    // interaction (for example a stale command still registered in Discord
    // while autoRegister is off).
    if (ctx.kind === "slash" && (loaded.definition.kind ?? "both") === "prefix") {
      return { ok: false, reason: "unknown" };
    }
    // resolve() already filters by type, but a hand-built LoadedCommand passed
    // straight to invoke() must not run a command of another flavour either:
    // a USER command named "ban" must not run the chat-input /ban, and a stale
    // chat registration must not run a context menu command.
    const declaredType: CommandType =
      loaded.definition.type === "user" || loaded.definition.type === "message"
        ? loaded.definition.type
        : "chat";
    if (declaredType !== commandType) return { ok: false, reason: "unknown" };
    const denied = checkCommandAccess(loaded.definition, ctx, this.options.owners ?? []);
    if (denied) {
      if (this.options.denyReplies !== false) await replyTo(ctx.raw, denied, { ephemeral: true });
      return { ok: false, reason: denied };
    }
    // Discord validates slash options before they reach the bot. Prefix
    // arguments are mapped from raw text, so the same rules (required options,
    // choices, value types, a real subcommand) are enforced here, before the
    // cooldown starts: a typo must not lock the command for everyone.
    if (ctx.kind === "prefix" && Array.isArray(ctx.args)) {
      const { issues } = checkPrefixInvocation(ctx.args, loaded.definition.options ?? []);
      if (issues.length) {
        if (this.options.denyReplies !== false) {
          await replyTo(
            ctx.raw,
            `Invalid usage for ${this.options.prefix}${loaded.definition.name}: ${issues.join("; ")}`,
            { ephemeral: true },
          );
        }
        return { ok: false, reason: "usage" };
      }
    }
    const cooldown = loaded.definition.cooldown;
    if (typeof cooldown === "number" && Number.isFinite(cooldown) && cooldown > 0) {
      const left = this.cooldowns.remaining(
        cooldownKey(
          loaded.definition.name,
          ctx.userId,
          loaded.definition.cooldownScope,
          ctx.guildId,
          commandType,
          ctx.channelId,
        ),
        cooldown,
      );
      if (left > 0) {
        const seconds = Math.ceil(left / 1000);
        // A prefix invocation is typed with the bot prefix, not a slash, and a
        // context menu command has neither form: it is opened from right-click.
        const used =
          ctx.kind === "prefix"
            ? `${this.options.prefix}${loaded.definition.name}`
            : commandType === "chat"
              ? `/${loaded.definition.name}`
              : `the ${commandType} menu command ${loaded.definition.name}`;
        if (this.options.denyReplies !== false) {
          await replyTo(ctx.raw, `Please wait ${seconds}s before using ${used} again.`, {
            ephemeral: true,
          });
        }
        return { ok: false, reason: "cooldown", remainingMs: left };
      }
    }
    try {
      const value = await loaded.definition.run({
        ...ctx,
        guildId: ctx.guildId ?? null,
        channelId: typeof ctx.channelId === "string" ? ctx.channelId : null,
        locale: ctx.locale ?? null,
        guildLocale: ctx.guildLocale ?? null,
        bot: this,
        command: loaded.definition,
        commandType,
        // invoke() is public and typed unknown at the edges: keep the declared
        // string | null contract even if an untyped caller passes a number.
        targetId: typeof ctx.targetId === "string" ? ctx.targetId : null,
        subcommand: ctx.subcommand ?? null,
        subcommandGroup: ctx.subcommandGroup ?? null,
        options: ctx.options ?? {},
        reply: (content, extra) => replyTo(ctx.raw, content, extra),
        defer: (extra) => deferTo(ctx.raw, extra),
      });
      return { ok: true, value };
    } catch (error) {
      // A command may reject with no value (`Promise.reject()`); reading
      // `.message` off nullish would throw from the handler itself.
      const message = (error as Error | null | undefined)?.message || "command-error";
      // The user-facing reply points at the logs, so the failure must land there.
      // Command options, message content, and user ids stay out of the line.
      console.error(`[sparkcord] command ${loaded.definition.name} failed (${ctx.kind}):`, error);
      if (this.options.denyReplies !== false) {
        await replyTo(ctx.raw, "Command failed. Check the bot logs.", { ephemeral: true });
      }
      return { ok: false, reason: message };
    }
  }
}

export async function createSparkBot(options: SparkOptions): Promise<SparkBot> {
  const bot = new SparkBot(options);
  await bot.load();
  return bot;
}
