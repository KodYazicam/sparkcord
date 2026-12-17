import type { SparkPlugin } from "./plugins.js";
import type { SparkBot } from "./client.js";
import type { DiscordLocale } from "./utils/locales.js";

export type CommandKind = "slash" | "prefix" | "both";

/**
 * Discord application-command type: a chat-input (slash) command, or a
 * right-click context menu command on a user or a message. Context menu
 * commands only exist as interactions; there is nothing to type in chat.
 */
export type CommandType = "chat" | "user" | "message";

/** Bucket a command cooldown by member (default), whole guild, or channel. */
export type CooldownScope = "user" | "guild" | "channel";

/**
 * One of Discord's interaction contexts (the `contexts` command field):
 * `guild` is a server, `botDm` a DM with the app's bot user, and
 * `privateChannel` a group DM.
 */
export type InteractionContext = "guild" | "botDm" | "privateChannel";

/**
 * One of Discord's integration types (the `integration_types` command field):
 * `guildInstall` is a normal bot added to a server, `userInstall` an app
 * installed on a user account and usable wherever that user is.
 */
export type IntegrationType = "guildInstall" | "userInstall";

export interface CommandOption {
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
    /** Groups options under `/command group sub`; only allowed at the top level. */
    | "subcommandGroup"
    /** Groups options under `/command sub` or inside a subcommand group. */
    | "subcommand";
  required?: boolean;
  /** Localized option names by Discord locale (sent as `name_localizations`). */
  nameLocalizations?: Partial<Record<DiscordLocale, string>>;
  /** Localized option descriptions by Discord locale (`description_localizations`). */
  descriptionLocalizations?: Partial<Record<DiscordLocale, string>>;
  /**
   * Fixed values for this option. Each choice may localize its displayed name
   * with `nameLocalizations`; matching (slash values and prefix words) always
   * uses `value`.
   */
  choices?: Array<{
    name: string;
    value: string | number;
    /** Localized choice names by Discord locale (sent as `name_localizations`). */
    nameLocalizations?: Partial<Record<DiscordLocale, string>>;
  }>;
  /** Open Discord's autocomplete picker for this option; handled by `onAutocomplete`. */
  autocomplete?: boolean;
  /** Smallest accepted value of an `integer`/`number` option (Discord's `min_value`). */
  minValue?: number;
  /** Largest accepted value of an `integer`/`number` option (Discord's `max_value`). */
  maxValue?: number;
  /** Shortest accepted length of a `string` option (Discord's `min_length`). */
  minLength?: number;
  /** Longest accepted length of a `string` option (Discord's `max_length`, at most 6000). */
  maxLength?: number;
  /**
   * Channel kinds a `channel` option offers, as Discord's numeric channel
   * types (0 text, 2 voice, 4 category, 5 announcement, 10-12 threads,
   * 13 stage, 15 forum, 16 media, ...). Only valid on channel options.
   */
  channelTypes?: number[];
  /** Options nested inside a subcommand or subcommand group. */
  options?: CommandOption[];
}

export interface CommandContext {
  bot: SparkBot;
  command: CommandDefinition<CommandContext>;
  userId: string;
  /** Guild the interaction/message came from, or null in DMs. */
  guildId: string | null;
  inGuild: boolean;
  /** Channel the invocation happened in, or null when the payload has none. */
  channelId: string | null;
  /** Discord locale of the invoking user, or null when the payload has none (prefix messages). */
  locale: DiscordLocale | null;
  /** Discord locale of the guild, or null in DMs and for prefix messages. */
  guildLocale: DiscordLocale | null;
  memberPermissions: Set<string>;
  raw: unknown;
  args?: string[];
  options: Record<string, unknown>;
  /** Entry point: prefix messages and all interactions are `"slash"`. */
  kind: "slash" | "prefix";
  /** Discord application-command type that invoked this command. */
  commandType: CommandType;
  /**
   * Id of the user or message a context menu command was invoked on, or null
   * for chat-input and prefix commands.
   */
  targetId: string | null;
  /** Subcommand that was invoked (`/admin ban` -> `"ban"`), or null. */
  subcommand: string | null;
  /** Subcommand group that was invoked (`/admin ban` -> `"admin"`), or null. */
  subcommandGroup: string | null;
  reply: (content: string, extra?: { ephemeral?: boolean }) => Promise<unknown> | unknown;
  /**
   * Acknowledges a slash interaction so Discord stops its loading state;
   * resolves to false for a prefix message or when it was already
   * acknowledged or expired. A following `reply()` completes the deferred
   * reply.
   */
  defer: (extra?: { ephemeral?: boolean }) => Promise<boolean>;
}

/** Fields shared by every command flavour. */
interface CommandDefinitionBase<Ctx = CommandContext> {
  name: string;
  /** Localized command names by Discord locale (sent as `name_localizations`). */
  nameLocalizations?: Partial<Record<DiscordLocale, string>>;
  /**
   * Localized command descriptions by Discord locale
   * (`description_localizations`). Chat-input commands only: Discord never
   * shows a description for context menu commands.
   */
  descriptionLocalizations?: Partial<Record<DiscordLocale, string>>;
  kind?: CommandKind;
  category?: string;
  cooldown?: number;
  /** Share one cooldown across the guild instead of one per member. */
  cooldownScope?: CooldownScope;
  guildOnly?: boolean;
  ownerOnly?: boolean;
  /** Marks a CHAT_INPUT command as age-restricted (Discord's `nsfw`). */
  nsfw?: boolean;
  /**
   * Interaction contexts Discord offers the command in (Discord's
   * `contexts`). When set it replaces the derived `dm_permission` field, so
   * list a DM context explicitly to keep the command available there.
   */
  contexts?: InteractionContext[];
  /**
   * Installation contexts of the app (Discord's `integration_types`):
   * `guildInstall` by default, add `userInstall` for user-installable apps.
   */
  integrationTypes?: IntegrationType[];
  permissions?: string[];
  /**
   * Permissions the bot itself must hold to run this command, checked like
   * `permissions` (guild only, `Administrator` satisfies every entry).
   */
  botPermissions?: string[];
  options?: CommandOption[];
  aliases?: string[];
  run: (ctx: Ctx) => unknown | Promise<unknown>;
}

/**
 * A command module definition.
 *
 * The default export of a command file. `type` defaults to `"chat"`, a regular
 * slash command, which Discord requires a `description` for. `"user"` /
 * `"message"` register a right-click context menu command instead: Discord
 * never displays a description for those, so it is optional, and `options`,
 * subcommands and aliases are rejected.
 */
export type CommandDefinition<Ctx = CommandContext> =
  // `| undefined` keeps an explicit `type: undefined` valid under
  // exactOptionalPropertyTypes, which consumers may enable.
  | (CommandDefinitionBase<Ctx> & { type?: "chat" | undefined; description: string })
  | (CommandDefinitionBase<Ctx> & { type: "user" | "message"; description?: string });

export interface EventDefinition<Ctx = unknown> {
  name: string;
  once?: boolean;
  run: (ctx: Ctx, ...args: unknown[]) => unknown | Promise<unknown>;
}

export interface SparkOptions {
  commandsDir: string;
  eventsDir?: string;
  prefix?: string;
  /**
   * Also treat a leading mention of this bot (`@bot ping`, including the
   * legacy `<@!id>` nickname form) as a prefix. Defaults to true; set false
   * to only answer the literal `prefix`.
   */
  mentionPrefix?: boolean;
  owners?: string[];
  devGuildId?: string;
  client?: SparkClientLike;
  autoRegister?: boolean;
  denyReplies?: boolean;
  componentsDir?: string;
  /** Plugins registered before `load()` runs their `setup` hook, in this order. */
  plugins?: SparkPlugin[];
  /** Directory of plugin modules loaded after `plugins`. */
  pluginsDir?: string;
  /**
   * Client event that signals readiness. Defaults to `"clientReady"`, the name
   * discord.js 14.16+ emits; `"ready"` is the deprecated pre-14.16 event and was
   * removed in discord.js 15.
   */
  readyEvent?: "clientReady" | "ready";
}

export interface SparkClientLike {
  user?: { id: string; tag: string } | null;
  /** discord.js exposes this; when present it is a better readiness test than `user`. */
  isReady?: () => boolean;
  on: (event: string, listener: (...args: unknown[]) => unknown) => unknown;
  once: (event: string, listener: (...args: unknown[]) => unknown) => unknown;
  // discord.js types Client#application as ClientApplication | null until the
  // client is ready, so a real Client only satisfies this shape when the
  // nullish case is accepted too. registerSlash() guards it at runtime.
  application?: {
    commands: {
      // Method syntax keeps the parameter check bivariant: discord.js overloads
      // set() with ApplicationCommandDataResolvable[], which is narrower than
      // `unknown` under strictFunctionTypes on a function-valued property.
      set(data: unknown, guildId?: string): Promise<unknown>;
    };
  } | null;
}

export interface CooldownRecord {
  until: number;
}

export interface LoadedCommand {
  definition: CommandDefinition;
  path: string;
}

export interface LoadedEvent {
  definition: EventDefinition;
  path: string;
}
