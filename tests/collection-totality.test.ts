import { describe, expect, it } from "vitest";
import { groupCommandsByCategory, renderHelp } from "../src/utils/help.js";
import {
  hasAnyPermission,
  hasPermission,
  isAdministrator,
} from "../src/utils/permissions.js";
import {
  checkPrefixInvocation,
  optionsFromPrefix,
  parsePrefixInvocation,
  replyTo,
} from "../src/utils/slash.js";
import type { CommandOption } from "../src/types.js";

/**
 * A Proxy around an array: `Array.isArray()` still accepts it, but every
 * property read (a method like `filter`, `Symbol.iterator`, an index) throws.
 * This is the worst case an untyped JavaScript caller can hand a helper.
 */
function hostileArray(): unknown[] {
  return new Proxy([], {
    get(): never {
      throw new Error("array read exploded");
    },
  });
}

/** An array whose entries are readable but whose iterator is not. */
function iteratorLineArray(): unknown[] {
  return new Proxy(["a", "b"] as unknown[], {
    get(target, property, receiver) {
      if (property === Symbol.iterator) throw new Error("iterator read exploded");
      return Reflect.get(target, property, receiver);
    },
  });
}

/** An iterable that yields `entries` and then throws from its iterator. */
function iterableBreakingAfter<T>(entries: T[]): Iterable<T> {
  return {
    [Symbol.iterator]() {
      let index = 0;
      return {
        next(): IteratorResult<T> {
          if (index < entries.length) {
            return { value: entries[index++] as T, done: false };
          }
          throw new Error("iterator next exploded");
        },
      };
    },
  };
}

/** An iterable whose iterator throws when a caller stops early (`for...of` calls `return()`). */
function iterableWithThrowingReturn(value: string): Iterable<string> {
  return {
    [Symbol.iterator]() {
      let emitted = false;
      return {
        next(): IteratorResult<string> {
          if (emitted) return { value: undefined, done: true };
          emitted = true;
          return { value, done: false };
        },
        return(): IteratorResult<string> {
          throw new Error("iterator return exploded");
        },
      };
    },
  };
}

describe("prefix helpers with hostile arrays", () => {
  it("treats a proxy array as empty", () => {
    expect(optionsFromPrefix(hostileArray() as string[], [])).toEqual({});
    expect(parsePrefixInvocation(hostileArray() as string[], [])).toEqual({
      subcommand: null,
      subcommandGroup: null,
      options: {},
    });
  });

  it("skips an unreadable spec instead of throwing", () => {
    const spec = hostileArray() as CommandOption[];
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
  });

  it("does not iterate a proxy array as an argument list", () => {
    const spec: CommandOption[] = [{ name: "sub", description: "sub", type: "subcommand" }];
    expect(() => parsePrefixInvocation(iteratorLineArray() as string[], spec)).not.toThrow();
    expect(() => checkPrefixInvocation(iteratorLineArray() as string[], spec)).not.toThrow();
  });

  it("reads an unreadable choices list as empty", () => {
    const spec = [
      {
        name: "reason",
        description: "why",
        choices: hostileArray(),
      },
    ] as unknown as CommandOption[];
    expect(checkPrefixInvocation(["x"], spec).issues).toEqual([]);
  });
});

describe("help helpers with hostile iterables", () => {
  const ping = { name: "ping", description: "pong", run: () => undefined };

  it("keeps the sections read before an iterator fails", () => {
    expect(groupCommandsByCategory(iterableBreakingAfter([ping]))).toEqual([
      { category: "general", commands: [expect.objectContaining({ name: "ping" })] },
    ]);
    expect(renderHelp(iterableBreakingAfter([ping]))).toContain("- `ping`");
  });

  it("renders nothing for an iterable that fails immediately", () => {
    expect(renderHelp(iterableBreakingAfter([]))).toBe("No commands loaded.");
  });
});

describe("permission helpers with hostile iterables", () => {
  it("keeps the names read before an iterator fails", () => {
    const ctx = { inGuild: true, memberPermissions: iterableBreakingAfter(["BanMembers"]) as never };
    expect(hasPermission(ctx, "BanMembers")).toBe(true);
    expect(hasAnyPermission(ctx, ["BanMembers"])).toBe(true);
    expect(isAdministrator(iterableBreakingAfter(["KickMembers"]) as never)).toBe(false);
  });

  it("contains a throwing return() when it stops early", () => {
    expect(isAdministrator(iterableWithThrowingReturn("Administrator") as never)).toBe(true);
  });

  it("stops quietly when the iterator itself is unreadable", () => {
    const throwsOnCall = {
      [Symbol.iterator](): never {
        throw new Error("iterator call exploded");
      },
    };
    const throwsOnNext = {
      [Symbol.iterator]() {
        return {
          get next(): never {
            throw new Error("next read exploded");
          },
        };
      },
    };
    const throwsOnStep = {
      [Symbol.iterator]() {
        return {
          next() {
            return new Proxy(
              {},
              {
                get(): never {
                  throw new Error("step read exploded");
                },
              },
            );
          },
        };
      },
    };
    for (const value of [throwsOnCall, throwsOnNext, throwsOnStep]) {
      expect(isAdministrator(value as never)).toBe(false);
    }
  });
});

describe("replyTo", () => {
  it("ignores an unreadable extra object", async () => {
    const sent: unknown[] = [];
    const raw = {
      reply: (payload: unknown) => {
        sent.push(payload);
        return "replied";
      },
    };
    const extra = new Proxy(
      {},
      {
        get(): never {
          throw new Error("extra exploded");
        },
      },
    );
    await expect(replyTo(raw, "hi", extra as never)).resolves.toBe("replied");
    expect(sent).toEqual(["hi"]);
  });
});
