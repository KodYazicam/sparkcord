import type { CommandDefinition } from "../types.js";

/** A command definition or a registry entry (`{ definition, path }`). */
export type HelpInput = CommandDefinition | { definition: CommandDefinition };

export interface HelpCommand {
  name: string;
  description: string;
  aliases: string[];
  kind: "slash" | "prefix" | "both";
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

function categoryOf(
  command: CommandDefinition,
  fallback: string,
): { key: string; label: string } {
  const raw = typeof command.category === "string" ? command.category.trim() : "";
  const label = raw || fallback;
  return { key: label.toLowerCase(), label };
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
  const fallback = options.fallbackCategory?.trim() || "general";
  const groups = new Map<string, { category: string; commands: HelpCommand[] }>();

  for (const entry of commands) {
    const definition = definitionOf(entry);
    if (!definition || typeof definition.name !== "string" || !definition.name) continue;
    const { key, label } = categoryOf(definition, fallback);
    let group = groups.get(key);
    if (!group) {
      group = { category: label, commands: [] };
      groups.set(key, group);
    }
    group.commands.push({
      name: definition.name,
      description:
        typeof definition.description === "string" && definition.description
          ? definition.description
          : "No description.",
      aliases: Array.isArray(definition.aliases)
        ? definition.aliases.filter((alias): alias is string => typeof alias === "string" && Boolean(alias))
        : [],
      kind: definition.kind ?? "both",
    });
  }

  const fallbackKey = fallback.toLowerCase();
  const order = (options.categoryOrder ?? [])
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
  const sections = groupCommandsByCategory(commands, options);
  if (!sections.length) return options.emptyText ?? "No commands loaded.";

  const title = options.title ?? "Commands";
  const prefix = options.prefix ? ` (prefix: \`${options.prefix}\`)` : "";
  const lines = [`**${title}**${prefix}`];

  for (const section of sections) {
    lines.push("", `**${section.category}**`);
    for (const command of section.commands) {
      const aliases =
        options.aliases === false || !command.aliases.length
          ? ""
          : ` (aliases: ${command.aliases.map((alias) => `\`${alias}\``).join(", ")})`;
      lines.push(`- \`${command.name}\` - ${command.description}${aliases}`);
    }
  }

  return lines.join("\n");
}
