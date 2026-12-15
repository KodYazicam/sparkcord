import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createSparkBot } from "../src/client.js";
import type { SparkClientLike } from "../src/types.js";

type Listener = (...args: unknown[]) => unknown;

interface Captured {
  calls: Array<Record<string, unknown>>;
  events: Array<Record<string, unknown>>;
}

/**
 * Minimal discord.js-shaped client: a mocked gateway that records listeners
 * instead of opening a websocket and lets each test dispatch raw events.
 */
function fakeGateway() {
  const listeners: Record<string, Listener[]> = {};
  const registrations: Array<{ payload: unknown; guildId?: string }> = [];

  const client = {
    user: { id: "bot", tag: "bot#0001" },
    on: (event: string, listener: Listener) => {
      (listeners[event] ??= []).push(listener);
      return client;
    },
    once: (event: string, listener: Listener) => {
      (listeners[event] ??= []).push(listener);
      return client;
    },
    application: {
      commands: {
        set: async (payload: unknown, guildId?: string) => {
          registrations.push({ payload, guildId });
          return [];
        },
      },
    },
  } as unknown as SparkClientLike;

  const dispatch = (event: string, ...args: unknown[]): unknown[] =>
    (listeners[event] ?? []).map((listener) => listener(...args));

  return { client, listeners, registrations, dispatch };
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

/** A real on-disk project: the framework loads these modules exactly as a user's bot would. */
function makeProject(): { commandsDir: string; eventsDir: string; captured: Captured } {
  const dir = mkdtempSync(join(tmpdir(), "sparkcord-e2e-"));
  const commandsDir = join(dir, "commands");
  const eventsDir = join(dir, "events");
  mkdirSync(commandsDir);
  mkdirSync(eventsDir);

  const captured: Captured = { calls: [], events: [] };
  (globalThis as { __sparkcordE2E?: Captured }).__sparkcordE2E = captured;

  writeFileSync(
    join(commandsDir, "ping.js"),
    `export default {
  name: "ping",
  description: "pong",
  kind: "both",
  cooldown: 60,
  options: [{ name: "count", description: "how many", type: "integer" }],
  run: async (ctx) => {
    globalThis.__sparkcordE2E.calls.push({
      name: "ping",
      kind: ctx.kind,
      userId: ctx.userId,
      guildId: ctx.guildId,
      args: ctx.args ?? null,
      options: ctx.options,
    });
    await ctx.reply("pong");
    return "pong";
  },
};
`,
  );

  writeFileSync(
    join(commandsDir, "secret.js"),
    `export default {
  name: "secret",
  description: "owner only",
  kind: "prefix",
  ownerOnly: true,
  run: async (ctx) => {
    globalThis.__sparkcordE2E.calls.push({ name: "secret", userId: ctx.userId });
    await ctx.reply("classified");
  },
};
`,
  );

  writeFileSync(
    join(eventsDir, "ready.js"),
    `export default {
  name: "ready",
  once: true,
  run: (ctx, ...args) => {
    globalThis.__sparkcordE2E.events.push({
      hasBot: Boolean(ctx.bot),
      hasClient: Boolean(ctx.client),
      args,
    });
  },
};
`,
  );

  return { commandsDir, eventsDir, captured };
}

function message(content: string, userId = "user-1", options: { reply?: boolean } = {}) {
  const replies: unknown[] = [];
  const value = {
    author: { bot: false, id: userId },
    content,
    guildId: "guild-1",
    member: { permissions: { toArray: () => [] } },
    ...(options.reply === false
      ? {}
      : {
          reply: async (payload: unknown) => {
            replies.push(payload);
            return payload;
          },
        }),
  };
  return { value, replies };
}

function slash(commandName: string, userId = "user-2", optionData: Array<{ name: string; value: unknown }> = []) {
  const replies: unknown[] = [];
  const value = {
    isChatInputCommand: () => true,
    commandName,
    user: { id: userId },
    guildId: "guild-1",
    member: { permissions: { toArray: () => [] } },
    options: { data: optionData },
    reply: async (payload: unknown) => {
      replies.push(payload);
      return payload;
    },
  };
  return { value, replies };
}

describe("end-to-end against a mocked gateway", () => {
  it("boots real command/event files, registers slash commands, and routes both invocation kinds", async () => {
    const { commandsDir, eventsDir, captured } = makeProject();
    const bot = await createSparkBot({
      commandsDir,
      eventsDir,
      prefix: "!",
      owners: ["owner-1"],
    });
    const gateway = fakeGateway();

    bot.attach(gateway.client);
    await tick();

    // The ready handler registered the loaded slashable commands.
    expect(gateway.registrations).toHaveLength(1);
    expect(gateway.registrations[0].payload).toEqual(bot.slashPayload());
    expect(gateway.registrations[0].guildId).toBeUndefined();

    // The event file is wired to the gateway and receives the framework context.
    gateway.dispatch("ready", "first-arg");
    expect(captured.events).toEqual([{ hasBot: true, hasClient: true, args: ["first-arg"] }]);

    // Prefix invocation: parsed args and typed options reach the command.
    const prefix = message("!ping 5");
    const prefixResult = await bot.handleMessage(prefix.value);
    expect(prefixResult.ok).toBe(true);
    expect(prefix.replies).toEqual(["pong"]);
    expect(captured.calls[0]).toMatchObject({
      name: "ping",
      kind: "prefix",
      userId: "user-1",
      guildId: "guild-1",
      args: ["5"],
      options: { count: 5 },
    });

    // Slash invocation of the same command, from another member.
    const slashCall = slash("ping", "user-2", [{ name: "count", value: 7 }]);
    const slashResult = await bot.handleInteraction(slashCall.value);
    expect(slashResult.ok).toBe(true);
    expect(slashCall.replies).toEqual(["pong"]);
    expect(captured.calls[1]).toMatchObject({
      name: "ping",
      kind: "slash",
      userId: "user-2",
      options: { count: 7 },
    });
  });

  it("enforces cooldowns and owner-only commands through the mocked gateway", async () => {
    const { commandsDir, eventsDir, captured } = makeProject();
    const bot = await createSparkBot({ commandsDir, eventsDir, prefix: "!", owners: ["owner-1"] });
    const gateway = fakeGateway();
    bot.attach(gateway.client);
    await tick();

    const first = message("!ping", "user-3");
    expect((await bot.handleMessage(first.value)).ok).toBe(true);
    expect(first.replies).toEqual(["pong"]);

    // Same member, inside the 60 s cooldown: denied and replied to.
    const second = message("!ping", "user-3");
    const secondResult = await bot.handleMessage(second.value);
    expect(secondResult.ok).toBe(false);
    expect(secondResult.reason).toBe("cooldown");
    expect(second.replies).toEqual([
      {
        content: expect.stringMatching(/Please wait \d+s before using !ping again\./),
        ephemeral: true,
      },
    ]);
    expect(captured.calls.filter((call) => call.name === "ping")).toHaveLength(1);

    // Owner-only command: a regular member is denied, the owner runs it.
    const denied = message("!secret", "user-4");
    const deniedResult = await bot.handleMessage(denied.value);
    expect(deniedResult.ok).toBe(false);
    expect(denied.replies[0]).toMatchObject({ ephemeral: true });
    expect(captured.calls.some((call) => call.name === "secret")).toBe(false);

    const allowed = message("!secret", "owner-1");
    expect((await bot.handleMessage(allowed.value)).ok).toBe(true);
    expect(allowed.replies).toEqual(["classified"]);
  });

  it("registers commands in the dev guild when devGuildId is set", async () => {
    const { commandsDir, eventsDir } = makeProject();
    const bot = await createSparkBot({
      commandsDir,
      eventsDir,
      devGuildId: "guild-99",
    });
    const gateway = fakeGateway();
    bot.attach(gateway.client);
    await tick();

    expect(gateway.registrations).toHaveLength(1);
    expect(gateway.registrations[0].guildId).toBe("guild-99");
  });
});
