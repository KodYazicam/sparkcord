import { describe, expect, it } from "vitest";
import { groupCommandsByCategory, renderHelp } from "../src/utils/help.js";
import type { CommandDefinition, LoadedCommand } from "../src/types.js";

function command(
  overrides: Partial<CommandDefinition> & Pick<CommandDefinition, "name">,
): CommandDefinition {
  return { description: `${overrides.name} command`, run: () => "ok", ...overrides };
}

describe("help category grouping", () => {
  it("puts uncategorised commands in general and sorts everything", () => {
    const sections = groupCommandsByCategory([
      command({ name: "zebra" }),
      command({ name: "ban", category: "Moderation" }),
      command({ name: "alpha" }),
      command({ name: "kick", category: "moderation" }),
      command({ name: "meme", category: "fun" }),
    ]);

    expect(sections.map((section) => section.category)).toEqual(["general", "fun", "Moderation"]);
    expect(sections[0].commands.map((entry) => entry.name)).toEqual(["alpha", "zebra"]);
    expect(sections[2].commands.map((entry) => entry.name)).toEqual(["ban", "kick"]);
  });

  it("trims categories, ignores empty ones, and accepts a custom fallback", () => {
    const sections = groupCommandsByCategory(
      [
        command({ name: "ping", category: "  " }),
        command({ name: "ban", category: " Moderation " }),
      ],
      { fallbackCategory: "core" },
    );

    expect(sections.map((section) => section.category)).toEqual(["core", "Moderation"]);
  });

  it("honours categoryOrder case-insensitively and appends the rest", () => {
    const sections = groupCommandsByCategory(
      [
        command({ name: "meme", category: "fun" }),
        command({ name: "ban", category: "Moderation" }),
        command({ name: "ping" }),
      ],
      { categoryOrder: ["MODERATION", "general"] },
    );

    expect(sections.map((section) => section.category)).toEqual(["Moderation", "general", "fun"]);
  });

  it("accepts registry entries and keeps aliases", () => {
    const loaded: LoadedCommand = {
      definition: command({ name: "ban", aliases: ["b", "banhammer"] }),
      path: "ban.ts",
    };

    const [section] = groupCommandsByCategory([loaded]);
    expect(section.commands[0]).toEqual({
      name: "ban",
      description: "ban command",
      aliases: ["b", "banhammer"],
      kind: "both",
      type: "chat",
      subcommands: [],
    });
  });

  it("skips nullish and primitive entries instead of throwing", () => {
    const sections = groupCommandsByCategory([
      null,
      undefined,
      42,
      "not a command",
      command({ name: "ping" }),
    ] as unknown as CommandDefinition[]);

    expect(sections).toHaveLength(1);
    expect(sections[0].commands.map((entry) => entry.name)).toEqual(["ping"]);
  });

  it("skips entries without a usable name and filters malformed aliases", () => {
    const malformed = {
      ...command({ name: "oops" }),
      aliases: ["ok", 42, ""],
    } as unknown as CommandDefinition;

    const sections = groupCommandsByCategory([
      command({ name: "" }),
      malformed,
    ]);

    expect(sections).toHaveLength(1);
    expect(sections[0].commands[0].aliases).toEqual(["ok"]);
  });

  it("stays total when HelpOptions is malformed at runtime", () => {
    const commands = [
      command({ name: "ping" }),
      command({ name: "ban", category: "Moderation" }),
    ];

    expect(() => groupCommandsByCategory(commands, null as unknown as object)).not.toThrow();
    expect(
      groupCommandsByCategory(commands, {
        categoryOrder: "moderation" as unknown as string[],
        fallbackCategory: 42 as unknown as string,
      }).map((section) => section.category),
    ).toEqual(["general", "Moderation"]);
    expect(
      groupCommandsByCategory(commands, {
        categoryOrder: ["moderation", 7 as unknown as string],
      }).map((section) => section.category),
    ).toEqual(["Moderation", "general"]);
  });
});

describe("renderHelp", () => {
  it("renders a Discord-ready block with prefix and aliases", () => {
    const text = renderHelp(
      [
        command({ name: "ping", aliases: ["p"] }),
        command({ name: "ban", category: "Moderation", description: "Ban a member." }),
      ],
      { prefix: "!" },
    );

    expect(text).toBe(
      [
        "**Commands** (prefix: `!`)",
        "",
        "**general**",
        "- `ping` - ping command (aliases: `p`)",
        "",
        "**Moderation**",
        "- `ban` - Ban a member.",
      ].join("\n"),
    );
  });

  it("marks slash-only and prefix-only commands but not both", () => {
    const lines = renderHelp([
      command({ name: "purge", kind: "slash", aliases: ["p"] }),
      command({ name: "say", kind: "prefix" }),
      command({ name: "ping" }),
      command({ name: "Report", type: "user" }),
    ]).split("\n");

    expect(lines).toContain("- `purge` - purge command (slash only) (aliases: `p`)");
    expect(lines).toContain("- `say` - say command (prefix only)");
    // "both" (the default) and context menus get no kind marker.
    expect(lines).toContain("- `ping` - ping command");
    expect(lines).toContain("- `Report` - Report command (user menu)");
  });

  it("can hide aliases and override the title", () => {
    const text = renderHelp([command({ name: "ping", aliases: ["p"] })], {
      title: "Available",
      aliases: false,
    });

    expect(text).toContain("**Available**");
    expect(text).not.toContain("aliases:");
  });

  it("returns a friendly message for an empty registry", () => {
    expect(renderHelp([])).toBe("No commands loaded.");
    expect(renderHelp([], { emptyText: "Nothing here." })).toBe("Nothing here.");
    expect(renderHelp([], { emptyText: 5 as unknown as string })).toBe("No commands loaded.");
  });

  it("stays total when options are malformed at runtime", () => {
    const text = renderHelp([command({ name: "ping" })], {
      prefix: 5 as unknown as string,
      title: 7 as unknown as string,
    });

    expect(text).toContain("**Commands**");
    expect(text).toContain("`ping`");
    expect(renderHelp([], null as unknown as object)).toBe("No commands loaded.");

    // A Symbol or a throwing toString used to abort the header template literal.
    const symbolPrefix = renderHelp([command({ name: "ping" })], {
      prefix: Symbol("!") as unknown as string,
    });
    expect(symbolPrefix).toContain("**Commands**");
    expect(symbolPrefix).not.toContain("prefix:");

    const hostilePrefix = {
      toString() {
        throw new Error("hostile prefix");
      },
    } as unknown as string;
    expect(renderHelp([command({ name: "ping" })], { prefix: hostilePrefix })).toContain("`ping`");
  });
});

describe("malformed command lists", () => {
  it("treats a non-iterable list as empty instead of throwing", () => {
    const brokenIterable = {
      [Symbol.iterator]: 5,
    };
    for (const malformed of [null, undefined, 7, {}, brokenIterable]) {
      expect(groupCommandsByCategory(malformed as never)).toEqual([]);
      expect(renderHelp(malformed as never)).toBe("No commands loaded.");
    }
  });
});

describe("help subcommands", () => {
  const admin = command({
    name: "admin",
    options: [
      { name: "ban", description: "ban a member", type: "subcommand" },
      {
        name: "member",
        description: "member tools",
        type: "subcommandGroup",
        options: [{ name: "kick", description: "kick a member", type: "subcommand" }],
      },
    ],
  });

  it("lists the invoked subcommand paths of a command", () => {
    const [section] = groupCommandsByCategory([admin]);
    expect(section.commands[0]?.subcommands).toEqual(["ban", "member kick"]);
  });

  it("renders them next to the command and can hide them", () => {
    expect(renderHelp([admin])).toContain(
      "- `admin` - admin command (subcommands: `ban`, `member kick`)",
    );
    expect(renderHelp([admin], { subcommands: false })).not.toContain("subcommands:");
  });

  it("skips unreadable entries and an unreadable options tree", () => {
    const malformed = {
      ...command({ name: "admin" }),
      options: [null, { name: "sub", type: "subcommand" }, { get name(): never { throw new Error("name exploded"); } }],
    } as unknown as CommandDefinition;
    expect(groupCommandsByCategory([malformed])[0]?.commands[0]?.subcommands).toEqual(["sub"]);

    const unreadable = Object.defineProperty(command({ name: "admin" }), "options", {
      get(): never {
        throw new Error("options exploded");
      },
      enumerable: true,
      configurable: true,
    });
    expect(groupCommandsByCategory([unreadable])[0]?.commands[0]).toMatchObject({
      name: "admin",
      subcommands: [],
    });
  });
});
