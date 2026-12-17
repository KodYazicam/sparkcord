import { describe, expect, it } from "vitest";
import {
  checkCommandAccess,
  hasAllPermissions,
  hasAnyPermission,
  hasPermission,
  isAdministrator,
  isOwner,
} from "../src/utils/permissions.js";
import { CooldownStore, cooldownKey } from "../src/utils/cooldown.js";
import {
  checkPrefixInvocation,
  optionsFromPrefix,
  optionsFromSlash,
  parsePrefixInvocation,
  subcommandsFromSlash,
} from "../src/utils/slash.js";
import { groupCommandsByCategory, renderHelp } from "../src/utils/help.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandOption } from "../src/types.js";

/** An object with one getter that throws, like a malformed untyped payload. */
const throwing = (key: string): Record<string, unknown> =>
  Object.defineProperty({}, key, {
    get(): never {
      throw new Error(`${key} exploded`);
    },
    enumerable: true,
    configurable: true,
  });

/** Every property read throws: the worst case a plain JavaScript caller can pass. */
const hostileProxy = new Proxy(
  {},
  {
    get(): never {
      throw new Error("get exploded");
    },
    has(): never {
      throw new Error("has exploded");
    },
  },
);

describe("slash option helpers", () => {
  it("treats an unreadable options field as missing", () => {
    expect(optionsFromSlash(throwing("options"))).toEqual({});
    expect(subcommandsFromSlash(throwing("options"))).toEqual({
      subcommand: null,
      subcommandGroup: null,
    });
    expect(optionsFromSlash(hostileProxy)).toEqual({});
  });

  it("keeps reading the other entries when one is unreadable", () => {
    const raw = {
      options: { data: [throwing("options"), { name: "user", type: 6, value: "42" }] },
    };
    expect(optionsFromSlash(raw)).toEqual({ user: "42" });
  });

  it("maps an argument with a hostile toString to an empty word", () => {
    const args = [
      {
        toString(): never {
          throw new Error("toString exploded");
        },
      },
    ] as unknown as string[];
    const spec: CommandOption[] = [{ name: "reason", description: "why" }];
    expect(() => optionsFromPrefix(args, spec)).not.toThrow();
    expect(optionsFromPrefix(args, spec)).toEqual({ reason: "" });
  });

  it("skips an unreadable option entry in a prefix spec", () => {
    for (const spec of [[throwing("name") as never], [hostileProxy as never]]) {
      expect(optionsFromPrefix(["5"], spec)).toEqual({});
      expect(parsePrefixInvocation(["5"], spec)).toEqual({
        subcommand: null,
        subcommandGroup: null,
        options: {},
      });
      expect(checkPrefixInvocation(["5"], spec)).toEqual({
        subcommand: null,
        subcommandGroup: null,
        options: {},
        issues: [],
      });
    }
  });

  it("keeps mapping and checking the rest of a prefix spec after an unreadable entry", () => {
    const positional = [throwing("name") as never, { name: "reason", description: "why" }];
    // The unreadable entry consumes no positional word, exactly like a
    // nameless one: the next option still receives the first argument.
    expect(optionsFromPrefix(["a", "b"], positional)).toEqual({ reason: "a" });

    const checked = [
      throwing("type") as never,
      { name: "count", description: "how many", type: "integer", required: true } satisfies CommandOption,
    ];
    expect(checkPrefixInvocation([], checked).issues).toEqual(["Missing required option: count"]);
  });

  it("reads a subcommand branch whose options field is unreadable as empty", () => {
    const group = {
      name: "member",
      description: "member tools",
      type: "subcommandGroup",
      get options(): never {
        throw new Error("options exploded");
      },
    } as unknown as CommandOption;
    expect(parsePrefixInvocation(["member", "ban"], [group])).toEqual({
      subcommand: null,
      subcommandGroup: "member",
      options: {},
    });
    const sub: CommandOption = {
      name: "ban",
      description: "ban",
      type: "subcommand",
      options: [{ name: "user", description: "who", type: "user", required: true }],
    };
    expect(parsePrefixInvocation(["ban", "42"], [throwing("options") as never, sub])).toEqual({
      subcommand: "ban",
      subcommandGroup: null,
      options: { user: "42" },
    });
  });
});

describe("cooldown helpers", () => {
  it("builds a key from values that cannot be stringified", () => {
    expect(cooldownKey("ping", "1")).toBe("ping:1");
    expect(typeof cooldownKey(Symbol("cmd") as never, Symbol("user") as never)).toBe("string");
    expect(cooldownKey("ping", "1", "channel", null, "chat", Symbol("ch") as never)).toContain(
      ":channel:",
    );
  });

  it("ignores a window that is not a finite number", () => {
    const store = new CooldownStore();

    expect(store.remaining("k", Symbol("seconds") as never)).toBe(0);
    expect(store.size).toBe(0);

    // A BigInt is coerced like a numeric string, so the window still opens.
    expect(store.remaining("k", 5n as never, 1000)).toBe(0);
    expect(store.size).toBe(1);
    expect(store.remaining("k", 5, 1000)).toBe(5000);
  });
});

describe("permission helpers", () => {
  it("fails closed for an unreadable context", () => {
    expect(hasPermission(throwing("inGuild") as never, "BanMembers")).toBe(false);
    expect(
      hasPermission({ inGuild: true, memberPermissions: throwing("x") as never }, "BanMembers"),
    ).toBe(false);
    expect(hasAnyPermission(hostileProxy as never, ["BanMembers"])).toBe(false);
    expect(hasAllPermissions(hostileProxy as never, ["BanMembers"])).toBe(false);
  });

  it("fails closed for an unreadable permission iterable", () => {
    expect(isAdministrator(throwing("x") as never)).toBe(false);
    expect(isAdministrator(hostileProxy as never)).toBe(false);
    expect(
      hasPermission({ inGuild: true, memberPermissions: hostileProxy as never }, "BanMembers"),
    ).toBe(false);
  });

  it("grants nothing for an unreadable owners list", () => {
    expect(isOwner("1", hostileProxy as never)).toBe(false);
  });

  it("tolerates unreadable command gates and reports unreadable permissions", () => {
    const ctx = { userId: "1", inGuild: true };
    expect(checkCommandAccess(throwing("ownerOnly") as never, ctx)).toBeNull();
    expect(checkCommandAccess(throwing("permissions") as never, ctx)).toMatch(
      /invalid permission configuration/,
    );
  });
});

describe("help helpers", () => {
  const ping = { name: "ping", description: "pong", run: () => undefined };

  it("ignores unreadable option fields", () => {
    expect(renderHelp([ping], throwing("title") as never)).toContain("**Commands**");
    expect(renderHelp([ping], throwing("prefix") as never)).toContain("- `ping`");
    expect(renderHelp([], throwing("emptyText") as never)).toBe("No commands loaded.");
    expect(groupCommandsByCategory([ping], throwing("categoryOrder") as never)).toHaveLength(1);
  });

  it("skips an unreadable command entry", () => {
    expect(groupCommandsByCategory([throwing("name") as never, ping])).toEqual([
      { category: "general", commands: [expect.objectContaining({ name: "ping" })] },
    ]);
  });
});

describe("validateDefinition", () => {
  it("reports an unreadable definition instead of throwing", () => {
    for (const definition of [throwing("type"), hostileProxy]) {
      const issues = validateDefinition(definition as never, "commands/x.js");
      expect(issues).toEqual([
        {
          path: "commands/x.js",
          message: expect.stringMatching(/could not validate command/),
        },
      ]);
    }
  });
});
