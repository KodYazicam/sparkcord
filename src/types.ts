export type CommandKind = "slash" | "prefix" | "both";

/**
 * Discord application-command type: a chat-input (slash) command, or a
 * right-click context menu command on a user or a message. Context menu
 * commands only exist as interactions; there is nothing to type in chat.
 */
export type CommandType = "chat" | "user" | "message";

/** Bucket a command cooldown by member (default) or by whole guild. */
export type CooldownScope = "user" | "guild";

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
  choices?: Array<{ name: string; value: string | number }>;
  /** Open Discord's autocomplete picker for this option; handled by `onAutocomplete`. */
  autocomplete?: boolean;
  /** Options nested inside a subcommand or subcommand group. */
  options?: CommandOption[];
}

export interface CommandContext {
  bot: unknown;
  command: CommandDefinition<CommandContext>;
  userId: string;
  /** Guild the interaction/message came from, or null in DMs. */
  guildId: string | null;
  inGuild: boolean;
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
}

export interface CommandDefinition<Ctx = CommandContext> {
  name: string;
  /**
   * Shown in Discord's slash-command picker. Required for chat-input commands;
   * ignored by Discord for context menu commands, where it is optional.
   */
  description?: string;
  /**
   * Discord application-command type. Defaults to `"chat"` (a slash command);
   * `"user"` / `"message"` register a right-click context menu command, which
   * can only be invoked as an interaction.
   */
  type?: CommandType;
  kind?: CommandKind;
  category?: string;
  cooldown?: number;
  /** Share one cooldown across the guild instead of one per member. */
  cooldownScope?: CooldownScope;
  guildOnly?: boolean;
  ownerOnly?: boolean;
  permissions?: string[];
  options?: CommandOption[];
  aliases?: string[];
  run: (ctx: Ctx) => unknown | Promise<unknown>;
}

export interface EventDefinition<Ctx = unknown> {
  name: string;
  once?: boolean;
  run: (ctx: Ctx, ...args: unknown[]) => unknown | Promise<unknown>;
}

export interface SparkOptions {
  commandsDir: string;
  eventsDir?: string;
  prefix?: string;
  owners?: string[];
  devGuildId?: string;
  client?: SparkClientLike;
  autoRegister?: boolean;
  denyReplies?: boolean;
  componentsDir?: string;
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
