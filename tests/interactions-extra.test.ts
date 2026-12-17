import { describe, expect, it } from "vitest";
import {
  InteractionRouter,
  customIdHead,
  interactionKind,
  type AutocompleteContext,
  type ComponentContext,
} from "../src/utils/interactions.js";

describe("interactionKind fallbacks", () => {
  it("maps the numeric Discord types when no predicate is available", () => {
    expect(interactionKind({ type: 2 })).toBe("slash");
    expect(interactionKind({ type: 3 })).toBe("button");
    expect(interactionKind({ type: 4 })).toBe("autocomplete");
    expect(interactionKind({ type: 5 })).toBe("modal");
  });

  it("returns unknown for an unrecognised or missing type", () => {
    expect(interactionKind({ type: 99 })).toBe("unknown");
    expect(interactionKind({})).toBe("unknown");
  });

  it("returns unknown for a nullish or primitive payload", () => {
    expect(interactionKind(null)).toBe("unknown");
    expect(interactionKind(undefined)).toBe("unknown");
    expect(interactionKind(42)).toBe("unknown");
  });

  it("prefers the discord.js predicate over the numeric type", () => {
    expect(
      interactionKind({ type: 3, isChatInputCommand: () => true }),
    ).toBe("slash");
    expect(
      interactionKind({ type: 2, isModalSubmit: () => true }),
    ).toBe("modal");
  });
});

describe("customIdHead", () => {
  it("rejects ids that are missing, non-string, empty or unsafe", () => {
    expect(customIdHead(null)).toBeNull();
    expect(customIdHead(undefined)).toBeNull();
    expect(customIdHead(42)).toBeNull();
    expect(customIdHead({})).toBeNull();
    expect(customIdHead({ customId: 42 })).toBeNull();
    expect(customIdHead({ customId: "" })).toBeNull();
    expect(customIdHead({ customId: "bad id" })).toBeNull();
    expect(customIdHead({ customId: "../etc/passwd" })).toBeNull();
    expect(customIdHead({ customId: `${"a".repeat(65)}_x` })).toBeNull();
  });

  it("lowercases the head and drops the underscore arguments", () => {
    expect(customIdHead({ customId: "Ticket_Close_1" })).toBe("ticket");
    expect(customIdHead({ customId: "ticket" })).toBe("ticket");
    expect(customIdHead({ customId: "my-ticket_v2" })).toBe("my-ticket");
  });
});

describe("InteractionRouter results", () => {
  it("reports a missing handler instead of throwing", async () => {
    const router = new InteractionRouter();
    expect(await router.dispatch({ isAutocomplete: () => true, commandName: "nope" }, null)).toEqual({
      ok: false,
      reason: "no-autocomplete",
    });
    expect(await router.dispatch({ isButton: () => true, customId: "nope_1" }, null)).toEqual({
      ok: false,
      reason: "no-component",
    });
    expect(await router.dispatch({ isButton: () => true, customId: "../escape" }, null)).toEqual({
      ok: false,
      reason: "bad-custom-id",
    });
    expect(await router.dispatch({ type: 99 }, null)).toEqual({ ok: false, reason: "unknown" });
  });

  it("routes a modal submission and passes the bot, id and arguments", async () => {
    const router = new InteractionRouter();
    const bot = { name: "bot" };
    let seen: unknown;
    router.onComponent({
      customId: "profile",
      run: (ctx) => {
        seen = ctx;
        return "saved";
      },
    });

    const raw = { isModalSubmit: () => true, customId: "profile_save_7" };
    expect(await router.dispatch(raw, bot)).toEqual({ ok: true, value: "saved" });
    expect(seen).toEqual({
      raw,
      customId: "profile_save_7",
      args: ["save", "7"],
      bot,
      guildId: null,
      inGuild: false,
      channelId: null,
      locale: null,
      guildLocale: null,
      memberPermissions: new Set(),
      userId: null,
      values: [],
      fields: {},
      reply: expect.any(Function),
      defer: expect.any(Function),
    });
  });

  it("matches command and custom id lookups case-insensitively", async () => {
    const router = new InteractionRouter();
    router.onAutocomplete({ command: "Search", run: () => ["a"] });
    router.onComponent({ customId: "Ticket", run: () => "opened" });

    expect(
      await router.dispatch({ isAutocomplete: () => true, commandName: "SEARCH" }, null),
    ).toEqual({ ok: true, value: ["a"] });
    expect(await router.dispatch({ isButton: () => true, customId: "TICKET_1" }, null)).toEqual({
      ok: true,
      value: "opened",
    });
  });

  it("rejects a nullish component handler with a clear error", () => {
    const router = new InteractionRouter();
    for (const malformed of [null, undefined, 7]) {
      expect(() => router.onComponent(malformed as never)).toThrow(/Invalid component handler/);
    }
  });

  it("does not throw when an autocomplete payload has a non-string commandName", async () => {
    const router = new InteractionRouter();
    const hostile = {
      toString() {
        throw new Error("hostile command name");
      },
    };
    for (const commandName of [hostile, 7, null]) {
      expect(await router.dispatch({ isAutocomplete: () => true, commandName }, null)).toEqual({
        ok: false,
        reason: "no-autocomplete",
      });
    }
  });
});

describe("focused autocomplete value", () => {
  const dispatchWith = async (options: unknown): Promise<string> => {
    const router = new InteractionRouter();
    let focused = "unset";
    router.onAutocomplete({
      command: "search",
      run: ({ focused: value }) => {
        focused = value;
        return [];
      },
    });
    await router.dispatch({ isAutocomplete: () => true, commandName: "search", options }, null);
    return focused;
  };

  it("stringifies numeric focused values", async () => {
    expect(await dispatchWith({ getFocused: () => 42 })).toBe("42");
  });

  it("reads .value when the resolver returns the full option object", async () => {
    expect(
      await dispatchWith({ getFocused: () => ({ name: "query", value: 7, focused: true }) }),
    ).toBe("7");
  });

  it("falls back to getFocused(true) when the argument-less call yields nothing", async () => {
    const resolver = {
      getFocused: (full?: boolean) => (full ? { name: "query", value: "spark" } : undefined),
    };
    expect(await dispatchWith(resolver)).toBe("spark");
  });

  it("returns an empty query when the interaction has no options resolver", async () => {
    expect(await dispatchWith(undefined)).toBe("");
    expect(await dispatchWith({})).toBe("");
  });
});

describe("rich handler contexts", () => {
  it("passes select menu values and ignores non-string entries", async () => {
    const router = new InteractionRouter();
    let seen: ComponentContext | undefined;
    router.onComponent({
      customId: "pick",
      run: (ctx) => {
        seen = ctx;
      },
    });

    await router.dispatch(
      { isAnySelectMenu: () => true, customId: "pick_1", values: ["a", "b", 7, null] },
      null,
    );
    expect(seen?.values).toEqual(["a", "b"]);
    expect(seen?.fields).toEqual({});

    await router.dispatch({ isButton: () => true, customId: "pick" }, null);
    expect(seen?.values).toEqual([]);
  });

  it("passes modal text inputs by customId from a Collection-like map", async () => {
    const router = new InteractionRouter();
    let seen: ComponentContext | undefined;
    router.onComponent({
      customId: "profile",
      run: (ctx) => {
        seen = ctx;
      },
    });
    const fields = new Map<string, { customId: string; value: string }>([
      ["name", { customId: "name", value: "Ada" }],
      ["bio", { customId: "bio", value: "" }],
      ["__proto__", { customId: "__proto__", value: "safe" }],
    ]);

    await router.dispatch(
      { isModalSubmit: () => true, customId: "profile", fields: { fields } },
      null,
    );
    expect(seen?.fields).toMatchObject({ name: "Ada", bio: "" });
    // A "__proto__" customId stays an own key instead of rewriting the map.
    expect(Object.getOwnPropertyDescriptor(seen?.fields, "__proto__")?.value).toBe("safe");
    expect(Object.getPrototypeOf(seen?.fields)).toBe(Object.prototype);
  });

  it("reads modal fields from an array or a bare collection and survives junk", async () => {
    const router = new InteractionRouter();
    const seen: ComponentContext[] = [];
    router.onComponent({
      customId: "profile",
      run: (ctx) => {
        seen.push(ctx);
      },
    });

    await router.dispatch(
      { isModalSubmit: () => true, customId: "profile", fields: { fields: [{ customId: "x", value: "1" }, null] } },
      null,
    );
    await router.dispatch(
      { isModalSubmit: () => true, customId: "profile", fields: new Map([["y", { customId: "y", value: "2" }]]) },
      null,
    );
    await router.dispatch(
      { isModalSubmit: () => true, customId: "profile", fields: { fields: { [Symbol.iterator]: 5 } } },
      null,
    );

    expect(seen[0]?.fields).toEqual({ x: "1" });
    expect(seen[1]?.fields).toEqual({ y: "2" });
    expect(seen[2]?.fields).toEqual({});
  });

  it("exposes the focused option when the resolver returns the full object", async () => {
    const router = new InteractionRouter();
    let seen: AutocompleteContext | undefined;
    router.onAutocomplete({
      command: "search",
      run: (ctx) => {
        seen = ctx;
      },
    });

    await router.dispatch(
      {
        isAutocomplete: () => true,
        commandName: "search",
        options: {
          getFocused: (full?: boolean) => (full ? { name: "query", type: 3, value: "spark" } : "spark"),
        },
      },
      null,
    );

    expect(seen?.focused).toBe("spark");
    expect(seen?.focusedOption).toEqual({ name: "query", type: 3, value: "spark" });
  });

  it("keeps focusedOption null for a value-only resolver", async () => {
    const router = new InteractionRouter();
    let seen: AutocompleteContext | undefined;
    router.onAutocomplete({
      command: "search",
      run: (ctx) => {
        seen = ctx;
      },
    });

    await router.dispatch(
      { isAutocomplete: () => true, commandName: "search", options: { getFocused: () => "sp" } },
      null,
    );

    expect(seen?.focused).toBe("sp");
    expect(seen?.focusedOption).toBeNull();
  });
});
