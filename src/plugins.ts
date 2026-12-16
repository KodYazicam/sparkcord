import type { InvokeResult, SparkBot } from "./client.js";
import type { SparkClientLike } from "./types.js";

/**
 * Every hook a plugin may implement. Kept in one list so registration
 * validation and the runner cannot drift apart.
 */
const HOOKS = ["setup", "onReady", "onInteraction", "onMessage", "onCommand"] as const;

/** Describes the invocation an `onCommand` hook observes. */
export interface PluginCommandInfo {
  /** Requested command name (as typed or invoked), not lowercased. */
  name: string;
  /** Entry point that invoked the command. */
  kind: "slash" | "prefix";
  userId: string;
  guildId: string | null;
  raw: unknown;
}

/**
 * A plugin extends a bot without forking the framework.
 *
 * Every hook is optional and runs in registration order. `setup` runs once
 * during `SparkBot.load()` and may register commands or interaction handlers
 * on the bot; a failing setup rejects the load. `onReady`, `onInteraction`,
 * `onMessage` and `onCommand` are runtime hooks: an error in one is logged and
 * contained, like a failing event module.
 *
 * ```ts
 * export default {
 *   name: "audit",
 *   setup(bot) {
 *     bot.commands.register({ definition: auditCommand, path: "audit" });
 *   },
 *   onInteraction(interaction, bot) {
 *     if (isDangerous(interaction)) return false; // stop routing
 *   },
 * } satisfies SparkPlugin;
 * ```
 */
export interface SparkPlugin {
  /** Unique (case-insensitive) plugin name, used in logs and duplicate checks. */
  name: string;
  /** Runs once during `load()`, after commands, events and components are loaded. */
  setup?(bot: SparkBot): unknown;
  /** Runs once per attached client when it becomes ready. */
  onReady?(bot: SparkBot, client: SparkClientLike): unknown;
  /**
   * Runs before every interaction is routed. Return `false` to stop routing
   * (later plugins and the framework handler are skipped). Nothing answers
   * Discord for a vetoed interaction unless this hook does.
   */
  onInteraction?(interaction: unknown, bot: SparkBot): unknown;
  /** Runs before every message is parsed. Return `false` to stop routing. */
  onMessage?(message: unknown, bot: SparkBot): unknown;
  /** Runs after every `invoke()` with its result. Observational: it cannot change the result. */
  onCommand?(result: InvokeResult, info: PluginCommandInfo, bot: SparkBot): unknown;
}

/** One plugin loaded from a file, with the path it came from. */
export interface LoadedPlugin {
  plugin: SparkPlugin;
  path: string;
}

/** Lowercase key used for duplicate detection; names are case-insensitive. */
function pluginKey(name: string): string {
  return name.trim().toLowerCase();
}

function describe(error: unknown): string {
  // Plugin modules are untyped .js: they can throw null, a symbol, or an
  // object with a hostile toString, and the message must still be reported.
  try {
    if (error instanceof Error) return error.message || error.name || "unknown error";
    return String(error) || "unknown error";
  } catch {
    return "unknown error";
  }
}

/**
 * Validates one plugin object. Called by `PluginRegistry#use()` and by the
 * `loadPlugins()` loader: a plugin module is untyped JavaScript, so a missing
 * name or a non-function hook must fail at startup with a clear message
 * instead of being skipped silently.
 */
export function assertPlugin(plugin: SparkPlugin): void {
  if (!plugin || typeof plugin !== "object" || Array.isArray(plugin)) {
    throw new Error("Invalid plugin: expected an object with a name and optional hooks");
  }
  const name: unknown = plugin.name;
  if (typeof name !== "string" || !name.trim()) {
    const got = name === "" ? "empty string" : typeof name;
    throw new Error(`Invalid plugin name: expected a non-empty string (got ${got})`);
  }
  for (const hook of HOOKS) {
    const value: unknown = plugin[hook];
    if (value !== undefined && typeof value !== "function") {
      throw new Error(`Invalid plugin ${name.trim()}: ${hook} must be a function`);
    }
  }
}

/**
 * The plugins registered on a bot, in the order they run.
 *
 * Normally reached through `SparkBot#plugins` and `SparkBot#use()`; exported
 * so a plugin host can be built or tested without a full bot.
 */
export class PluginRegistry {
  private readonly byName = new Map<string, SparkPlugin>();

  /**
   * Registers one plugin. Rejects a malformed plugin or a name that is already
   * taken (case-insensitively), so hook order stays unambiguous.
   */
  use(plugin: SparkPlugin): this {
    assertPlugin(plugin);
    const name = plugin.name.trim();
    const key = pluginKey(name);
    if (this.byName.has(key)) {
      throw new Error(`Duplicate plugin: ${name}`);
    }
    this.byName.set(key, plugin);
    return this;
  }

  /** True when a plugin with this name (case-insensitive) is registered. */
  has(name: string): boolean {
    return typeof name === "string" && this.byName.has(pluginKey(name));
  }

  /** Registered plugins in hook order. */
  all(): SparkPlugin[] {
    return [...this.byName.values()];
  }

  get size(): number {
    return this.byName.size;
  }

  /**
   * Runs every `setup` hook in order. Fails fast: a plugin that cannot set up
   * leaves the bot half-configured, so load() rejects with its name instead of
   * starting without the commands or handlers it was supposed to register.
   */
  async setup(bot: SparkBot): Promise<void> {
    // Iterate a snapshot: a hook may register another plugin, and running it
    // mid-pass would make the order depend on the hook itself.
    for (const plugin of this.all()) {
      if (typeof plugin.setup !== "function") continue;
      try {
        await plugin.setup(bot);
      } catch (error) {
        throw new Error(`plugin ${plugin.name.trim()} setup failed: ${describe(error)}`);
      }
    }
  }

  /** Runs every `onReady` hook once per ready client, containing failures. */
  async ready(bot: SparkBot, client: SparkClientLike): Promise<void> {
    for (const plugin of this.all()) {
      if (typeof plugin.onReady !== "function") continue;
      try {
        await plugin.onReady(bot, client);
      } catch (error) {
        console.error(`[sparkcord] plugin ${plugin.name.trim()} onReady failed:`, error);
      }
    }
  }

  /**
   * Runs the pre-routing hooks of one entry point in order. Returns `false` as
   * soon as a plugin vetoes the payload; a throwing hook is logged and the
   * remaining plugins still run.
   */
  private async before(
    hook: "onInteraction" | "onMessage",
    raw: unknown,
    bot: SparkBot,
  ): Promise<boolean> {
    for (const plugin of this.all()) {
      const run = plugin[hook];
      if (typeof run !== "function") continue;
      try {
        if ((await run(raw, bot)) === false) return false;
      } catch (error) {
        console.error(`[sparkcord] plugin ${plugin.name.trim()} ${hook} failed:`, error);
      }
    }
    return true;
  }

  /** Runs `onInteraction` hooks. `false` means routing was vetoed. */
  interaction(interaction: unknown, bot: SparkBot): Promise<boolean> {
    return this.before("onInteraction", interaction, bot);
  }

  /** Runs `onMessage` hooks. `false` means routing was vetoed. */
  message(message: unknown, bot: SparkBot): Promise<boolean> {
    return this.before("onMessage", message, bot);
  }

  /** Runs every `onCommand` hook with the finished invocation, containing failures. */
  async command(result: InvokeResult, info: PluginCommandInfo, bot: SparkBot): Promise<void> {
    for (const plugin of this.all()) {
      if (typeof plugin.onCommand !== "function") continue;
      try {
        await plugin.onCommand(result, info, bot);
      } catch (error) {
        console.error(`[sparkcord] plugin ${plugin.name.trim()} onCommand failed:`, error);
      }
    }
  }
}
