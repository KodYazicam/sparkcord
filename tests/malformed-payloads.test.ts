import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SparkBot } from "../src/client.js";
import {
  InteractionRouter,
  customIdHead,
  focusedOptionType,
  interactionKind,
  messageMemberPermissions,
  normalizeAutocompleteChoices,
} from "../src/utils/interactions.js";
import { optionsFromSlash, subcommandsFromSlash } from "../src/utils/slash.js";

const commandsDir = (): string => mkdtempSync(join(tmpdir(), "sparkcord-malformed-"));

type OptionNode = { name?: string; type?: number; value?: unknown; options?: OptionNode[] };

const slashRaw = (data: OptionNode[]) => ({ options: { data } });

describe("cyclic option payloads", () => {
  it("stops when a subcommand contains itself", () => {
    const node: OptionNode = { name: "admin", type: 1, options: [] };
    node.options?.push(node);

    expect(subcommandsFromSlash(slashRaw([node]))).toEqual({
      subcommand: "admin",
      subcommandGroup: null,
    });
    // The broken branch has no leaves; the subcommand itself is not one.
    expect(optionsFromSlash(slashRaw([node]))).toEqual({});
  });

  it("stops on a two-entry group/subcommand cycle", () => {
    const group: OptionNode = { name: "admin", type: 2, options: [] };
    const sub: OptionNode = { name: "ban", type: 1, options: [] };
    group.options?.push(sub);
    sub.options?.push(group);

    expect(subcommandsFromSlash(slashRaw([group]))).toEqual({
      subcommand: "ban",
      subcommandGroup: "admin",
    });
    expect(optionsFromSlash(slashRaw([group]))).toEqual({});
  });

  it("still reads the leaves of a valid nested command", () => {
    const raw = slashRaw([
      {
        name: "admin",
        type: 2,
        options: [
          {
            name: "member",
            type: 1,
            options: [{ name: "user", type: 6, value: "42" }],
          },
        ],
      },
    ]);
    expect(subcommandsFromSlash(raw)).toEqual({ subcommand: "member", subcommandGroup: "admin" });
    expect(optionsFromSlash(raw)).toEqual({ user: "42" });
  });
});

describe("throwing interaction predicates", () => {
  const boom = (): boolean => {
    throw new Error("predicate exploded");
  };

  it("classifies as unknown instead of throwing", () => {
    expect(interactionKind({ isChatInputCommand: boom })).toBe("unknown");
    expect(interactionKind({ isButton: boom })).toBe("unknown");
    expect(interactionKind({ isModalSubmit: boom })).toBe("unknown");
    expect(interactionKind({ isAutocomplete: boom })).toBe("unknown");
  });

  it("keeps trying the other predicates and the raw type", () => {
    expect(interactionKind({ type: 3, isButton: boom })).toBe("button");
    expect(interactionKind({ type: 2, isChatInputCommand: boom })).toBe("slash");
    // A broken select flavour must not hide a working generic predicate.
    expect(interactionKind({ isStringSelectMenu: boom, isAnySelectMenu: () => true })).toBe("select");
    expect(interactionKind({ isAnySelectMenu: boom })).toBe("unknown");
  });

  it("keeps the interaction as `this` for predicate methods", () => {
    const payload = {
      custom: true,
      isButton() {
        return this.custom;
      },
    };
    expect(interactionKind(payload)).toBe("button");
  });

  it("resolves handleInteraction instead of rejecting", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    const result = await bot.handleInteraction({
      commandName: "ping",
      isChatInputCommand: boom,
      user: { id: "u1" },
    });
    expect(result).toEqual({ ok: false, reason: "not-slash" });
  });
});

describe("throwing interaction getters", () => {
  const throwing = (key: string): Record<string, unknown> =>
    Object.defineProperty({}, key, {
      get(): never {
        throw new Error(`${key} exploded`);
      },
      enumerable: true,
      configurable: true,
    });

  /** An object with `key` as a throwing getter and the given working fields. */
  const throwingOn = (key: string, fields: Record<string, unknown>): Record<string, unknown> =>
    Object.defineProperty({ ...fields }, key, {
      get(): never {
        throw new Error(`${key} exploded`);
      },
      enumerable: true,
      configurable: true,
    });

  /** Runs `fn` with console.error captured, so expected logs stay out of the report. */
  async function capture<T>(fn: () => Promise<T>): Promise<{ result: T; logs: string[] }> {
    const logs: string[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
      logs.push(args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(" "));
    });
    try {
      return { result: await fn(), logs };
    } finally {
      spy.mockRestore();
    }
  }

  it("classifies a payload whose property getter throws", () => {
    expect(interactionKind(throwing("isChatInputCommand"))).toBe("unknown");
    expect(interactionKind(throwing("type"))).toBe("unknown");
    // A broken flavour getter must not hide a working generic predicate.
    expect(interactionKind(throwingOn("isStringSelectMenu", { isAnySelectMenu: () => true }))).toBe(
      "select",
    );
  });

  it("returns null from customIdHead when the custom id getter throws", () => {
    expect(customIdHead(throwing("customId"))).toBeNull();
  });

  it("resolves handleInteraction for a payload the router cannot read", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });

    const { result, logs } = await capture(() => bot.handleInteraction(throwing("commandName")));

    expect(result).toEqual({ ok: false, reason: "malformed-interaction" });
    expect(logs.some((line) => line.includes("interaction routing failed"))).toBe(true);
    expect(logs.some((line) => line.includes("commandName exploded"))).toBe(true);
  });

  it("resolves handleMessage for a message the router cannot read", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });

    const { result, logs } = await capture(() =>
      bot.handleMessage(throwingOn("content", { author: { id: "u1" } })),
    );

    expect(result).toEqual({ ok: false, reason: "malformed-message" });
    expect(logs.some((line) => line.includes("message routing failed"))).toBe(true);
    expect(logs.some((line) => line.includes("content exploded"))).toBe(true);
  });

  it("drops an unreadable choice instead of the whole autocomplete response", async () => {
    expect(normalizeAutocompleteChoices([throwing("name")], 3)).toEqual([]);
    expect(normalizeAutocompleteChoices([throwing("value")], 3)).toEqual([]);
    expect(normalizeAutocompleteChoices([throwing("name_localizations")], 3)).toEqual([]);

    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    bot.interactions.onAutocomplete({
      command: "ban",
      run: () => [throwing("name"), { name: "ok", value: "v" }, throwing("value")],
    });
    const sent: unknown[] = [];
    const raw = {
      type: 4,
      commandName: "ban",
      user: { id: "u1" },
      options: { getFocused: () => "x", data: [] },
      respond: async (choices: unknown[]) => {
        sent.push(choices);
      },
    };
    const { result, logs } = await capture(() => bot.handleInteraction(raw));
    expect(result.ok).toBe(true);
    expect(sent).toEqual([[{ name: "ok", value: "v" }]]);
    expect(logs).toEqual([]);
  });

  it("runs a component handler when every context field is unreadable", async () => {
    const router = new InteractionRouter();
    let seen: Record<string, unknown> | null = null;
    router.onComponent({
      customId: "ticket",
      run: (ctx) => {
        seen = {
          values: ctx.values,
          fields: ctx.fields,
          guildId: ctx.guildId,
          channelId: ctx.channelId,
          userId: ctx.userId,
          memberPermissions: ctx.memberPermissions,
        };
      },
    });
    const raw = {
      type: 3,
      customId: "ticket",
      get values(): never {
        throw new Error("values exploded");
      },
      get fields(): never {
        throw new Error("fields exploded");
      },
      get guildId(): never {
        throw new Error("guildId exploded");
      },
      get channelId(): never {
        throw new Error("channelId exploded");
      },
      get user(): never {
        throw new Error("user exploded");
      },
      get member(): never {
        throw new Error("member exploded");
      },
      get memberPermissions(): never {
        throw new Error("memberPermissions exploded");
      },
    };
    const result = await router.dispatch(raw, {});
    expect(result).toEqual({ ok: true, value: undefined });
    expect(seen).toEqual({
      values: [],
      fields: {},
      guildId: null,
      channelId: null,
      userId: null,
      memberPermissions: new Set(),
    });
  });

  it("treats unreadable message permission sources as missing", () => {
    const hostile = new Proxy(
      {},
      {
        get(): never {
          throw new Error("get exploded");
        },
      },
    );
    expect(messageMemberPermissions(undefined as never)).toEqual(new Set());
    expect(messageMemberPermissions(null as never)).toEqual(new Set());
    expect(messageMemberPermissions(hostile as never)).toEqual(new Set());
    expect(messageMemberPermissions(throwing("channel") as never)).toEqual(new Set());
    expect(messageMemberPermissions(throwing("member") as never)).toEqual(new Set());
    expect(messageMemberPermissions(throwing("memberPermissions") as never)).toEqual(new Set());
  });

  it("falls back to member permissions when permissionsFor is unreadable", () => {
    const channel = throwing("permissionsFor");
    const member = { permissions: { toArray: () => ["BanMembers"] } };
    expect(messageMemberPermissions({ channel, member } as never)).toEqual(new Set(["BanMembers"]));
  });

  it("reads the focused option through unreadable fields", () => {
    const hostile = new Proxy(
      {},
      {
        get(): never {
          throw new Error("get exploded");
        },
      },
    );
    expect(focusedOptionType(throwing("options"))).toBeNull();
    expect(focusedOptionType(hostile)).toBeNull();
    expect(focusedOptionType({ options: throwing("getFocused") })).toBeNull();
    expect(
      focusedOptionType({ options: { getFocused: () => throwingOn("type", { value: "x" }) } }),
    ).toBeNull();
    // The readable full object still provides the option type.
    expect(
      focusedOptionType({ options: { getFocused: () => ({ name: "user", type: 6, value: "42" }) } }),
    ).toBe(6);
  });

  it("dispatches autocomplete with an unreadable command name", async () => {
    const router = new InteractionRouter();
    router.onAutocomplete({ command: "ping", run: () => [] });
    const raw = throwingOn("commandName", { type: 4, options: { getFocused: () => "x" } });
    expect(await router.dispatch(raw, {})).toEqual({ ok: false, reason: "no-autocomplete" });
  });

  it("acknowledges autocomplete through an unreadable respond field", async () => {
    const router = new InteractionRouter();
    router.onAutocomplete({
      command: "ping",
      run: (ctx) => ctx.respond([{ name: "x", value: "y" }]),
    });
    const raw = throwingOn("respond", {
      type: 4,
      commandName: "ping",
      options: { getFocused: () => "x", data: [] },
    });
    expect(await router.dispatch(raw, {})).toEqual({ ok: true, value: undefined });
  });

  it("rejects a component whose custom id turns unreadable on the second read", async () => {
    const router = new InteractionRouter();
    router.onComponent({ customId: "ticket", run: () => "ok" });
    let reads = 0;
    const raw = Object.defineProperty({ type: 3 }, "customId", {
      get(): string {
        reads += 1;
        if (reads === 1) return "ticket_1";
        throw new Error("customId exploded");
      },
    });
    expect(await router.dispatch(raw, {})).toEqual({ ok: false, reason: "bad-custom-id" });
  });
});
