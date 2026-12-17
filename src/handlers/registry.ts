import type { CommandDefinition, CommandType, LoadedCommand } from "../types.js";

/** Discord keeps one namespace per command type: a /report and a "Report" menu coexist. */
const keyOf = (type: CommandType, name: string): string => `${type}:${name.toLowerCase()}`;

export class CommandRegistry {
  private readonly byKey = new Map<string, LoadedCommand>();
  /** Prefix aliases belong to chat-input commands only. */
  private readonly aliases = new Map<string, string>();

  register(command: LoadedCommand): void {
    // Command modules are untyped .js at runtime: a non-string name must be a
    // clear registration error, not `name.toLowerCase is not a function`.
    // `command` itself can be nullish from a hand-built registry entry, so the
    // whole chain is optional instead of throwing on the first property.
    const rawName: unknown = command?.definition?.name;
    if (typeof rawName !== "string" || !rawName) {
      throw new Error(`Invalid command name: expected a non-empty string (got ${typeof rawName})`);
    }
    const name = rawName.toLowerCase();
    // `run` is what every invocation calls: the loaders and validateDefinition
    // already require it, so a hand-built or plugin-registered entry without a
    // function must fail here at startup instead of when a user invokes it.
    if (typeof command.definition.run !== "function") {
      throw new Error(`Invalid run for ${name}: expected a function`);
    }
    // Context menu commands are interactions only: a `kind: "prefix"` would
    // otherwise register a command that can never be typed, and prefixable()
    // would happily hand it a message with no user or message target.
    const rawType: unknown = command.definition.type;
    if (rawType !== undefined && rawType !== "chat" && rawType !== "user" && rawType !== "message") {
      throw new Error(`Invalid command type for ${name}: expected "chat", "user", or "message"`);
    }
    const type: CommandType = rawType === "user" || rawType === "message" ? rawType : "chat";
    // `kind` decides both routing (prefixable/slashable) and the payload, and
    // the boolean gates are read by checkCommandAccess(): a typo'd kind used to
    // route as "both", and a truthy string such as guildOnly: "yes" denied the
    // command in DMs while toSlashPayload() still advertised it there.
    const rawKind: unknown = command.definition.kind;
    if (rawKind !== undefined && rawKind !== "slash" && rawKind !== "prefix" && rawKind !== "both") {
      throw new Error(`Invalid kind for ${name}: expected "slash", "prefix", or "both"`);
    }
    for (const field of ["guildOnly", "ownerOnly", "nsfw"] as const) {
      const value: unknown = command.definition[field];
      if (value !== undefined && typeof value !== "boolean") {
        throw new Error(`Invalid ${field} for ${name}: expected a boolean`);
      }
    }
    if (type !== "chat" && command.definition.kind === "prefix") {
      throw new Error(`Invalid kind for ${name}: context menu commands are slash-only`);
    }
    if (this.byKey.has(keyOf(type, name))) {
      throw new Error(type === "chat" ? `Duplicate command: ${name}` : `Duplicate ${type} command: ${name}`);
    }
    if (type === "chat") {
      const aliasOwner = this.aliases.get(name);
      if (aliasOwner) {
        throw new Error(`Duplicate command: ${name} (already an alias of ${aliasOwner})`);
      }
    }
    const aliases = command.definition.aliases;
    if (aliases !== undefined && !Array.isArray(aliases)) {
      throw new Error(`Invalid aliases for ${name}: expected an array of lowercase names`);
    }
    if (type !== "chat" && Array.isArray(aliases) && aliases.length) {
      throw new Error(`Invalid aliases for ${name}: context menu commands cannot have aliases`);
    }
    // Same reasoning as aliases: a string or Set would disable the permission
    // gate or throw later in the access check, so reject it at startup with
    // the command name attached. `botPermissions` is checked the same way.
    for (const field of ["permissions", "botPermissions"] as const) {
      const value: unknown = command.definition[field];
      if (
        value !== undefined &&
        (!Array.isArray(value) || value.some((entry) => typeof entry !== "string"))
      ) {
        throw new Error(`Invalid ${field} for ${name}: expected an array of permission names`);
      }
    }
    // `options` is read by both the slash payload builder and the prefix parser.
    // A non-array value (an object, a string) used to register fine and then
    // crash every slash registration or prefix invocation for that command.
    const options: unknown = command.definition.options;
    if (options !== undefined) {
      if (!Array.isArray(options)) {
        throw new Error(`Invalid options for ${name}: expected an array of option objects`);
      }
      if (type !== "chat" && options.length) {
        throw new Error(`Invalid options for ${name}: context menu commands cannot have options`);
      }
      for (const option of options) {
        if (!option || typeof option !== "object" || Array.isArray(option)) {
          throw new Error(`Invalid option for ${name}: expected an object with name and description`);
        }
      }
    }
    // `cooldown` is multiplied by 1000 in CooldownStore: a string, NaN, or
    // Infinity from an untyped .js module used to register fine and then either
    // silently disable the cooldown or block the command forever.
    const cooldown: unknown = command.definition.cooldown;
    if (
      cooldown !== undefined &&
      (typeof cooldown !== "number" || !Number.isFinite(cooldown) || cooldown <= 0)
    ) {
      throw new Error(`Invalid cooldown for ${name}: expected a positive number of seconds`);
    }
    const cooldownScope: unknown = command.definition.cooldownScope;
    if (cooldownScope !== undefined && cooldownScope !== "user" && cooldownScope !== "guild" && cooldownScope !== "channel") {
      throw new Error(`Invalid cooldownScope for ${name}: expected "user", "guild", or "channel"`);
    }
    // Collect and validate every alias before writing anything, so a rejected
    // registration leaves neither the command nor a partial alias set behind.
    const keys: string[] = [];
    for (const alias of aliases ?? []) {
      if (typeof alias !== "string") {
        throw new Error(`Invalid alias for ${name}: expected a string`);
      }
      const key = alias.toLowerCase();
      if (key === name || this.byKey.has(keyOf("chat", key)) || this.aliases.has(key) || keys.includes(key)) {
        throw new Error(`Duplicate alias: ${alias}`);
      }
      keys.push(key);
    }
    this.byKey.set(keyOf(type, name), command);
    for (const key of keys) this.aliases.set(key, name);
  }

  /** Name or alias lookup. Aliases and the default type belong to chat-input commands. */
  resolve(name: string, type: CommandType = "chat"): LoadedCommand | undefined {
    // The registry is exported and invoke() is public: an untyped caller can
    // pass null or a number, which used to throw from toLowerCase() instead of
    // simply not matching a command.
    if (typeof name !== "string") return undefined;
    const key = name.toLowerCase();
    const direct = this.byKey.get(keyOf(type, key));
    if (direct) return direct;
    if (type !== "chat") return undefined;
    const aliased = this.aliases.get(key);
    return aliased ? this.byKey.get(keyOf("chat", aliased)) : undefined;
  }

  all(): LoadedCommand[] {
    return [...this.byKey.values()];
  }

  slashable(): CommandDefinition[] {
    return this.all()
      .map((c) => c.definition)
      .filter((c) => (c.kind ?? "both") !== "prefix");
  }

  prefixable(name: string): LoadedCommand | undefined {
    // resolve() defaults to the chat-input namespace, so a context menu
    // command with the same name can never be handed to a message.
    const found = this.resolve(name);
    if (!found) return undefined;
    const kind = found.definition.kind ?? "both";
    return kind === "slash" ? undefined : found;
  }
}
