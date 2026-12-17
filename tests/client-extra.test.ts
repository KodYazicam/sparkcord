import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { Client } from "discord.js";
import { SparkBot, createSparkBot } from "../src/client.js";
import type { CommandDefinition, SparkClientLike } from "../src/types.js";

// Compile-time contract: a real discord.js Client types `application` as
// `ClientApplication | null`, so SparkClientLike must accept the nullish case
// or the documented TypeScript example stops compiling under strict mode.
type AssertTrue<T extends true> = T;
type _ClientSatisfiesSparkClient = AssertTrue<Client extends SparkClientLike ? true : false>;

const commandsDir = (): string => mkdtempSync(join(tmpdir(), "sparkcord-client-"));

const ping: CommandDefinition = {
  name: "ping",
  description: "pong",
  run: () => "pong",
};

const slashOnly: CommandDefinition = {
  name: "slashonly",
  description: "slash only",
  kind: "slash",
  run: () => "slash",
};

describe("SparkBot lifecycle", () => {
  it("loads command and event modules from disk", async () => {
    const dir = commandsDir();
    mkdirSync(join(dir, "commands"));
    mkdirSync(join(dir, "events"));
    writeFileSync(
      join(dir, "commands", "ping.js"),
      'export default { name: "ping", description: "pong", run: () => "pong" };\n',
    );
    writeFileSync(
      join(dir, "events", "ready.js"),
      'export default { name: "ready", once: true, run: () => undefined };\n',
    );

    const bot = await createSparkBot({
      commandsDir: join(dir, "commands"),
      eventsDir: join(dir, "events"),
    });
    expect(bot.commands.all().map((entry) => entry.definition.name)).toEqual(["ping"]);
    expect(bot.events.map((entry) => entry.definition.name)).toEqual(["ready"]);
  });

  it("refuses to load a commands directory that is missing or not a directory", async () => {
    const dir = commandsDir();
    // A typo'd path used to load zero commands and then bulk-overwrite the
    // guild/global command list with an empty payload on ready.
    await expect(new SparkBot({ commandsDir: join(dir, "missing") }).load()).rejects.toThrow(
      /commandsDir is not a directory/,
    );
    const file = join(dir, "ping.js");
    writeFileSync(file, "export default {};\n");
    await expect(new SparkBot({ commandsDir: file }).load()).rejects.toThrow(
      /commandsDir is not a directory/,
    );
  });

  it("refuses to register slash commands before the client application exists", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    await expect(bot.registerSlash()).rejects.toThrow(/application/);
  });

  it("registers slash commands in the dev guild when one is configured", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), devGuildId: "g1" });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    const calls: Array<{ payload: unknown; guildId?: string }> = [];
    const client = {
      on: () => client,
      once: () => client,
      application: {
        commands: {
          set: async (payload: unknown, guildId?: string) => {
            calls.push({ payload, guildId });
            return [];
          },
        },
      },
    };

    await bot.registerSlash(client);
    expect(calls).toHaveLength(1);
    expect(calls[0].guildId).toBe("g1");
    expect(calls[0].payload).toEqual([expect.objectContaining({ name: "ping" })]);
  });

  it("does not overwrite the command list when nothing is slashable", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    bot.commands.register({
      definition: { ...ping, name: "pref", kind: "prefix" },
      path: "pref.ts",
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let sets = 0;
    let ready: (() => unknown) | undefined;
    const client = {
      user: null,
      on: () => client,
      once: (event: string, listener: () => unknown) => {
        // discord.js 14.16+ emits clientReady; `ready` is deprecated.
        if (event === "clientReady") ready = listener;
        return client;
      },
      application: {
        commands: {
          set: async () => {
            sets += 1;
            return [];
          },
        },
      },
    };

    bot.attach(client);
    await ready?.();

    // set([]) is a bulk overwrite: it would delete every command in the scope.
    expect(sets).toBe(0);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("skipping slash registration"));
  });

  it("registers slash commands on clientReady by default", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    const registrations: unknown[] = [];
    let ready: (() => unknown) | undefined;
    const client = {
      user: null,
      on: () => client,
      once: (event: string, listener: () => unknown) => {
        if (event === "clientReady") ready = listener;
        return client;
      },
      application: {
        commands: {
          set: async (payload: unknown) => {
            registrations.push(payload);
            return [];
          },
        },
      },
    };

    bot.attach(client);
    expect(ready).toBeDefined();
    await ready?.();

    expect(registrations).toHaveLength(1);
  });

  it("validates the slash payload once per ready", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    // The registry accepts it; validate (inside slashPayload) rejects it.
    bot.commands.register({
      definition: { ...ping, name: "Bad Name" },
      path: "bad.ts",
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const registrations: unknown[] = [];
    let ready: (() => unknown) | undefined;
    const client = {
      user: null,
      on: () => client,
      once: (event: string, listener: () => unknown) => {
        if (event === "clientReady") ready = listener;
        return client;
      },
      application: {
        commands: {
          set: async (payload: unknown) => {
            registrations.push(payload);
            return [];
          },
        },
      },
    };

    bot.attach(client);
    await ready?.();

    // The invalid file is reported once, not once for the emptiness check and
    // once for the registration, and the valid command is still registered.
    expect(error.mock.calls.filter((args) => String(args[0]).includes("bad.ts"))).toHaveLength(1);
    expect(registrations).toHaveLength(1);
    expect(registrations[0]).toEqual([expect.objectContaining({ name: "ping" })]);
  });

  it("can listen for the legacy ready event instead of clientReady", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), readyEvent: "ready" });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    const registrations: unknown[] = [];
    let ready: (() => unknown) | undefined;
    const client = {
      user: null,
      on: () => client,
      once: (event: string, listener: () => unknown) => {
        if (event === "ready") ready = listener;
        return client;
      },
      application: {
        commands: {
          set: async (payload: unknown) => {
            registrations.push(payload);
            return [];
          },
        },
      },
    };

    bot.attach(client);
    await ready?.();

    expect(registrations).toHaveLength(1);
  });

  it("rejects attaching without a client and attaches the same client only once", () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    expect(() => bot.attach()).toThrow(/No Discord client/);

    let registrations = 0;
    const client = {
      user: null,
      on: () => {
        registrations += 1;
        return client;
      },
      once: () => {
        registrations += 1;
        return client;
      },
    };
    bot.attach(client);
    bot.attach(client);
    // ready + interactionCreate + messageCreate, registered once.
    expect(registrations).toBe(3);
  });

  it("rejects a client that cannot listen instead of throwing a native error", () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    for (const malformed of [{}, { on: () => undefined }, { once: () => undefined }, 7]) {
      expect(() => bot.attach(malformed as never)).toThrow(
        /client must be a discord.js Client/,
      );
    }
  });
});

describe("SparkBot interaction and message routing", () => {
  it("rejects non-chat-input interactions and payloads without a command name", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    expect(await bot.handleInteraction({ isChatInputCommand: () => false })).toEqual({
      ok: false,
      reason: "not-slash",
    });
    expect(await bot.handleInteraction({})).toEqual({ ok: false, reason: "not-slash" });
    // Both entry points are public and typed `unknown`: a nullish payload is
    // not a command, and reading a predicate off it must not throw.
    expect(await bot.handleInteraction(null)).toEqual({ ok: false, reason: "not-slash" });
    expect(await bot.handleInteraction(undefined)).toEqual({ ok: false, reason: "not-slash" });
    // A truthy non-string command name used to reach `name.toLowerCase()` and
    // throw out of a method documented to return an InvokeResult.
    expect(await bot.handleInteraction({ isChatInputCommand: () => true, commandName: 5 })).toEqual({
      ok: false,
      reason: "not-slash",
    });
    expect(await bot.handleInteraction({ isAutocomplete: () => true, commandName: {} })).toEqual({
      ok: false,
      reason: "no-autocomplete",
    });
  });

  it("dispatches a chat-input interaction to the registered command", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    const result = await bot.handleInteraction({
      isChatInputCommand: () => true,
      commandName: "ping",
      user: { id: "u1" },
      guildId: "g1",
      member: { permissions: { toArray: () => [] } },
      options: { data: [] },
    });
    expect(result).toEqual({ ok: true, value: "pong" });
  });

  it("ignores bot authors, non-command messages and unknown commands", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), prefix: "!" });
    expect(await bot.handleMessage({ author: { bot: true, id: "b" }, content: "!ping" })).toEqual({
      ok: false,
      reason: "bot",
    });
    expect(await bot.handleMessage({ author: { bot: false, id: "u" }, content: "hello" })).toEqual({
      ok: false,
      reason: "not-command",
    });
    expect(await bot.handleMessage({ author: { bot: false, id: "u" }, content: "!nope" })).toEqual({
      ok: false,
      reason: "unknown",
    });
    expect(await bot.handleMessage(null)).toEqual({ ok: false, reason: "not-command" });
    expect(await bot.handleMessage(undefined)).toEqual({ ok: false, reason: "not-command" });
    // A malformed payload can carry a non-string content; parsing it must not
    // throw out of a method whose contract is `unknown` in, InvokeResult out.
    expect(await bot.handleMessage({ author: { bot: false, id: "u" }, content: 5 })).toEqual({
      ok: false,
      reason: "not-command",
    });
  });

  it("runs prefix commands but refuses slash-only ones", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), prefix: "!" });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    bot.commands.register({ definition: slashOnly, path: "slashonly.ts" });

    expect(
      await bot.handleMessage({ author: { bot: false, id: "u" }, content: "!ping", guildId: "g" }),
    ).toEqual({ ok: true, value: "pong" });
    expect(
      await bot.handleMessage({ author: { bot: false, id: "u" }, content: "!slashonly", guildId: "g" }),
    ).toEqual({ ok: false, reason: "unknown" });
  });
});

describe("SparkBot invoke denials", () => {
  it("replies ephemerally with the denial and cooldown reasons", async () => {
    const replies: unknown[] = [];
    const bot = new SparkBot({ commandsDir: commandsDir(), owners: [] });
    bot.commands.register({
      definition: { name: "secret", description: "owner", ownerOnly: true, run: () => "ok" },
      path: "secret.ts",
    });
    bot.commands.register({
      definition: { name: "slow", description: "slow", cooldown: 5, run: () => "ok" },
      path: "slow.ts",
    });
    const ctx = {
      userId: "u1",
      inGuild: true,
      memberPermissions: new Set<string>(),
      raw: { reply: async (payload: unknown) => replies.push(payload) },
      kind: "slash" as const,
    };

    expect(await bot.invoke("secret", ctx)).toEqual({
      ok: false,
      reason: "This command is owner-only.",
    });
    expect(await bot.invoke("slow", ctx)).toMatchObject({ ok: true });
    const cooling = await bot.invoke("slow", ctx);
    expect(cooling.ok).toBe(false);
    expect(cooling.reason).toBe("cooldown");

    expect(replies).toEqual([
      { content: "This command is owner-only.", ephemeral: true },
      { content: "Please wait 5s before using /slow again.", ephemeral: true },
    ]);
  });

  it("stays silent when denyReplies is false", async () => {
    const replies: unknown[] = [];
    const bot = new SparkBot({ commandsDir: commandsDir(), denyReplies: false });
    bot.commands.register({
      definition: { name: "secret", description: "owner", ownerOnly: true, run: () => "ok" },
      path: "secret.ts",
    });

    const result = await bot.invoke("secret", {
      userId: "u1",
      inGuild: true,
      memberPermissions: new Set(),
      raw: { reply: async (payload: unknown) => replies.push(payload) },
      kind: "slash",
    });
    expect(result.ok).toBe(false);
    expect(replies).toEqual([]);
  });

  it("reports an unknown command without running anything", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    expect(
      await bot.invoke("nope", {
        userId: "u1",
        inGuild: true,
        memberPermissions: new Set(),
        raw: {},
        kind: "slash",
      }),
    ).toEqual({ ok: false, reason: "unknown" });
  });
});
