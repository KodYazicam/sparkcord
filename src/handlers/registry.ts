import type { CommandDefinition, LoadedCommand } from "../types.js";

export class CommandRegistry {
  private readonly byName = new Map<string, LoadedCommand>();
  private readonly aliases = new Map<string, string>();

  register(command: LoadedCommand): void {
    // Command modules are untyped .js at runtime: a non-string name must be a
    // clear registration error, not `name.toLowerCase is not a function`.
    const rawName: unknown = command.definition?.name;
    if (typeof rawName !== "string" || !rawName) {
      throw new Error(`Invalid command name: expected a non-empty string (got ${typeof rawName})`);
    }
    const name = rawName.toLowerCase();
    if (this.byName.has(name)) {
      throw new Error(`Duplicate command: ${name}`);
    }
    const aliasOwner = this.aliases.get(name);
    if (aliasOwner) {
      throw new Error(`Duplicate command: ${name} (already an alias of ${aliasOwner})`);
    }
    // Context menu commands are interactions only: a `kind: "prefix"` would
    // otherwise register a command that can never be typed, and prefixable()
    // would happily hand it a message with no user or message target.
    const type: unknown = command.definition.type;
    if (type !== undefined && type !== "chat" && type !== "user" && type !== "message") {
      throw new Error(`Invalid command type for ${name}: expected "chat", "user", or "message"`);
    }
    if ((type === "user" || type === "message") && command.definition.kind === "prefix") {
      throw new Error(`Invalid kind for ${name}: context menu commands are slash-only`);
    }
    const aliases = command.definition.aliases;
    if (aliases !== undefined && !Array.isArray(aliases)) {
      throw new Error(`Invalid aliases for ${name}: expected an array of lowercase names`);
    }
    // Same reasoning as aliases: a string or Set would disable the permission
    // gate or throw later in the access check, so reject it at startup with
    // the command name attached.
    const permissions: unknown = command.definition.permissions;
    if (
      permissions !== undefined &&
      (!Array.isArray(permissions) || permissions.some((entry) => typeof entry !== "string"))
    ) {
      throw new Error(`Invalid permissions for ${name}: expected an array of permission names`);
    }
    // `options` is read by both the slash payload builder and the prefix parser.
    // A non-array value (an object, a string) used to register fine and then
    // crash every slash registration or prefix invocation for that command.
    const options: unknown = command.definition.options;
    if (options !== undefined) {
      if (!Array.isArray(options)) {
        throw new Error(`Invalid options for ${name}: expected an array of option objects`);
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
    if (cooldownScope !== undefined && cooldownScope !== "user" && cooldownScope !== "guild") {
      throw new Error(`Invalid cooldownScope for ${name}: expected "user" or "guild"`);
    }
    // Collect and validate every alias before writing anything, so a rejected
    // registration leaves neither the command nor a partial alias set behind.
    const keys: string[] = [];
    for (const alias of aliases ?? []) {
      if (typeof alias !== "string") {
        throw new Error(`Invalid alias for ${name}: expected a string`);
      }
      const key = alias.toLowerCase();
      if (key === name || this.byName.has(key) || this.aliases.has(key) || keys.includes(key)) {
        throw new Error(`Duplicate alias: ${alias}`);
      }
      keys.push(key);
    }
    this.byName.set(name, command);
    for (const key of keys) this.aliases.set(key, name);
  }

  resolve(name: string): LoadedCommand | undefined {
    const key = name.toLowerCase();
    const direct = this.byName.get(key);
    if (direct) return direct;
    const aliased = this.aliases.get(key);
    return aliased ? this.byName.get(aliased) : undefined;
  }

  all(): LoadedCommand[] {
    return [...this.byName.values()];
  }

  slashable(): CommandDefinition[] {
    return this.all()
      .map((c) => c.definition)
      .filter((c) => (c.kind ?? "both") !== "prefix");
  }

  prefixable(name: string): LoadedCommand | undefined {
    const found = this.resolve(name);
    if (!found) return undefined;
    // A context menu command has no chat representation: it needs the target
    // user or message that only an interaction carries.
    if ((found.definition.type ?? "chat") !== "chat") return undefined;
    const kind = found.definition.kind ?? "both";
    return kind === "slash" ? undefined : found;
  }
}
