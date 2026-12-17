import type { CommandDefinition, CommandType } from "../types.js";

/** A command definition or a registry entry (`{ definition, path }`). */
export type HelpInput = CommandDefinition | { definition: CommandDefinition };

export interface HelpCommand {
  name: string;
  description: string;
  aliases: string[];
  kind: "slash" | "prefix" | "both";
  /** `"user"` / `"message"` for context menu commands, `"chat"` for typed ones. */
  type: CommandType;
  /** Invoked subcommand paths under this command, e.g. `["ban", "member ban"]`. */
  subcommands: string[];
}

export interface HelpSection {
  category: string;
  commands: HelpCommand[];
}

export interface HelpOptions {
  /** Prefix shown in the header, e.g. `"!"`. */
  prefix?: string;
  /** Heading used for the rendered block. Defaults to `"Commands"`. */
  title?: string;
  /** Category for commands without one. Defaults to `"general"`. */
  fallbackCategory?: string;
  /** Categories rendered first, in this order (case-insensitive). */
  categoryOrder?: readonly string[];
  /** List aliases next to each command. Defaults to `true`. */
  aliases?: boolean;
  /** List subcommand paths next to each command. Defaults to `true`. */
  subcommands?: boolean;
  /** Text returned when there are no commands. */
  emptyText?: string;
}

function definitionOf(entry: HelpInput): CommandDefinition {
  // Command modules are untyped .js at runtime, so the iterable can hold null,
  // undefined, or a primitive. The `in` operator throws on all of those; the
  // caller already skips entries without a usable name, so return them as-is.
  if (entry && typeof entry === "object" && "definition" in entry) {
    return (entry as { definition: CommandDefinition }).definition;
  }
  return entry as CommandDefinition;
}

/**
 * Reads one HelpOptions field, treating a throwing getter as absent.
 *
 * HelpOptions arrives from untyped JavaScript callers, exactly like the
 * values these helpers already normalise (a string categoryOrder, a numeric
 * fallbackCategory, a null options object).
 */
function optionField<T>(opts: HelpOptions, key: keyof HelpOptions): T | undefined {
  try {
    return opts[key] as T | undefined;
  } catch {
    return undefined;
  }
}

/**
 * HelpInputs arrive as an Iterable in the types, but these helpers are also
 * called from plain JavaScript: a number or null used to throw
 * "commands is not iterable". An object with a broken Symbol.iterator getter
 * must not escape either, so only a real iterable is accepted.
 */
function commandIterable(value: unknown): Iterable<HelpInput> {
  if (value === null || value === undefined) return [];
  try {
    const candidate = value as Iterable<HelpInput>;
    return typeof candidate[Symbol.iterator] === "function" ? candidate : [];
  } catch {
    return [];
  }
}

function categoryOf(
  command: CommandDefinition,
  fallback: string,
): { key: string; label: string } {
  const raw = typeof command.category === "string" ? command.category.trim() : "";
  const label = raw || fallback;
  return { key: label.toLowerCase(), label };
}

/**
 * Invoked subcommand paths under one command, e.g. `["ban", "member ban"]` for
 * `/admin ban` and `/admin member ban`.
 *
 * Command modules are untyped at runtime: the options tree is read entry by
 * entry behind a guard, so one unreadable entry is skipped instead of hiding
 * the command from the help.
 */
function subcommandPaths(definition: CommandDefinition): string[] {
  let options: unknown;
  try {
    options = definition.options;
  } catch {
    return [];
  }
  const paths: string[] = [];
  try {
    for (const option of Array.isArray(options) ? options : []) {
      try {
        const name = option?.name;
        if (typeof name !== "string" || !name) continue;
        if (option.type === "subcommand") {
          paths.push(name);
        } else if (option.type === "subcommandGroup") {
          for (const child of Array.isArray(option.options) ? option.options : []) {
            const childName = child?.name;
            if (child?.type === "subcommand" && typeof childName === "string" && childName) {
              paths.push(`${name} ${childName}`);
            }
          }
        }
      } catch {
        // Unreadable entry: nothing to list for it.
      }
    }
  } catch {
    // Throwing iterator: keep the paths read so far.
  }
  return paths;
}

/**
 * Groups commands by `category` (case-insensitive, trimmed). Commands without a
 * category land in `fallbackCategory` (`"general"` by default).
 *
 * Ordering is deterministic: categories follow `categoryOrder` when given,
 * otherwise the fallback category comes first and the rest are alphabetical;
 * commands inside a section are alphabetical.
 */
export function groupCommandsByCategory(
  commands: Iterable<HelpInput>,
  options: HelpOptions = {},
): HelpSection[] {
  // HelpOptions also arrives from untyped JavaScript callers: a string
  // categoryOrder, a numeric fallbackCategory, or a null options object used to
  // throw before the first command was rendered. Normalise instead, keeping the
  // documented behaviour for every well-typed value.
  const opts: HelpOptions = options && typeof options === "object" ? options : {};
  const fallbackRaw = optionField<string>(opts, "fallbackCategory");
  const fallback =
    typeof fallbackRaw === "string" && fallbackRaw.trim() ? fallbackRaw.trim() : "general";
  const groups = new Map<string, { category: string; commands: HelpCommand[] }>();

  // A malformed iterable (its iterator throws from next()) stops the walk
  // instead of escaping: the sections read so far are still a usable result.
  try {
    for (const entry of commandIterable(commands)) {
      // One unreadable entry (a proxy or a getter that throws) is skipped like a
      // nullish or nameless one instead of aborting the whole help render.
      try {
        const definition = definitionOf(entry);
        if (!definition || typeof definition.name !== "string" || !definition.name) continue;
        const { key, label } = categoryOf(definition, fallback);
        let group = groups.get(key);
        if (!group) {
          group = { category: label, commands: [] };
          groups.set(key, group);
        }
        const type: CommandType =
          definition.type === "user" || definition.type === "message" ? definition.type : "chat";
        group.commands.push({
          name: definition.name,
          description:
            typeof definition.description === "string" && definition.description
              ? definition.description
              : "No description.",
          // Aliases are prefix-only, so a context menu command can never use the
          // ones it declares (the registry rejects them anyway): do not list them.
          aliases:
            type === "chat" && Array.isArray(definition.aliases)
              ? definition.aliases.filter(
                  (alias): alias is string => typeof alias === "string" && Boolean(alias),
                )
              : [],
          // A context menu command is always an interaction, never a typed command.
          kind: type === "chat" ? definition.kind ?? "both" : "slash",
          type,
          subcommands: subcommandPaths(definition),
        });
      } catch {
        // Unreadable entry: nothing useful to render for it.
      }
    }
  } catch {
    // Throwing iterator: keep the groups read before it failed.
  }

  const fallbackKey = fallback.toLowerCase();
  const rawOrder = optionField<readonly string[]>(opts, "categoryOrder");
  const order = (Array.isArray(rawOrder) ? rawOrder : [])
    .filter((category): category is string => typeof category === "string")
    .map((category) => category.trim().toLowerCase())
    .filter(Boolean);
  const rank = (key: string): number => {
    const index = order.indexOf(key);
    if (index !== -1) return index;
    // Without an explicit order, keep the uncategorised bucket at the top.
    if (!order.length && key === fallbackKey) return -1;
    return order.length + 1;
  };

  return [...groups.entries()]
    .sort(([aKey, a], [bKey, b]) => {
      const byRank = rank(aKey) - rank(bKey);
      if (byRank) return byRank;
      return a.category.localeCompare(b.category, "en", { sensitivity: "base" });
    })
    .map(([, group]) => ({
      category: group.category,
      commands: group.commands.sort((a, b) =>
        a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
      ),
    }));
}

/**
 * Renders a Discord-ready help message grouped by command category.
 *
 * ```ts
 * const text = renderHelp(bot.commands.all(), { prefix: bot.options.prefix });
 * await interaction.reply(text);
 * ```
 */
export function renderHelp(commands: Iterable<HelpInput>, options: HelpOptions = {}): string {
  // Same normalisation as groupCommandsByCategory(): renderHelp() is public and
  // is called from plain JavaScript, so a null or partially malformed options
  // object must not throw while building the text.
  const opts: HelpOptions = options && typeof options === "object" ? options : {};
  const sections = groupCommandsByCategory(commands, opts);
  const emptyText = optionField<string>(opts, "emptyText");
  if (!sections.length) {
    return typeof emptyText === "string" ? emptyText : "No commands loaded.";
  }

  const titleRaw = optionField<string>(opts, "title");
  const title = typeof titleRaw === "string" ? titleRaw : "Commands";
  // HelpOptions arrives from untyped JavaScript: only a real string can be
  // interpolated here, or a Symbol (or an object with a throwing toString)
  // aborts the whole render instead of being ignored like the other fields.
  const prefixRaw = optionField<string>(opts, "prefix");
  const prefix = typeof prefixRaw === "string" && prefixRaw ? ` (prefix: \`${prefixRaw}\`)` : "";
  const showAliases = optionField<boolean>(opts, "aliases") !== false;
  const showSubcommands = optionField<boolean>(opts, "subcommands") !== false;
  const lines = [`**${title}**${prefix}`];

  for (const section of sections) {
    lines.push("", `**${section.category}**`);
    for (const command of section.commands) {
      // Context menu commands cannot be typed with a prefix, so say where they
      // live instead of listing aliases that could never match.
      const menu =
        command.type === "user"
          ? " (user menu)"
          : command.type === "message"
            ? " (message menu)"
            : "";
      // The header advertises the prefix, so a command the prefix cannot run
      // must say so; the reverse is just as invisible otherwise. "both" and an
      // unset/unknown kind need no marker.
      const mode =
        command.type !== "chat"
          ? ""
          : command.kind === "slash"
            ? " (slash only)"
            : command.kind === "prefix"
              ? " (prefix only)"
              : "";
      const aliases =
        command.type !== "chat" || !showAliases || !command.aliases.length
          ? ""
          : ` (aliases: ${command.aliases.map((alias) => `\`${alias}\``).join(", ")})`;
      // A command that only runs through subcommands is unusable when the help
      // hides them; the same list serves slash and prefix invocations.
      const subcommands =
        !showSubcommands || !command.subcommands.length
          ? ""
          : ` (subcommands: ${command.subcommands.map((name) => `\`${name}\``).join(", ")})`;
      lines.push(
        `- \`${command.name}\` - ${command.description}${menu}${mode}${aliases}${subcommands}`,
      );
    }
  }

  return lines.join("\n");
}
