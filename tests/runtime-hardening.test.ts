import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot, createSparkBot } from "../src/client.js";
import { loadCommands } from "../src/loaders/files.js";
import { validateCommands } from "../src/validate.js";
import { InteractionRouter } from "../src/utils/interactions.js";
import type { CommandDefinition, SparkClientLike } from "../src/types.js";

const commandsDir = (): string => mkdtempSync(join(tmpdir(), "sparkcord-hardening-"));

function captureConsole<T>(fn: () => T): { result: T; logs: string[] } {
  const original = console.error;
  const logs: string[] = [];
  console.error = (...args: unknown[]) => {
    logs.push(args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(" "));
  };
  try {
    return { result: fn(), logs };
  } finally {
    console.error = original;
  }
}

const ping: CommandDefinition = { name: "ping", description: "pong", run: () => "pong" };

describe("slash payload hardening", () => {
  it("skips a malformed command and keeps the valid ones", () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    // An uppercase name registers (the registry lowercases its lookup key) but
    // Discord rejects the whole bulk payload for it.
    bot.commands.register({
      definition: { name: "Bad Name", description: "x", run: () => undefined },
      path: "bad.js",
    });

    const { result, logs } = captureConsole(() => bot.slashPayload());

    expect(result.map((payload) => payload.name)).toEqual(["ping"]);
    expect(logs.some((line) => line.includes("bad.js"))).toBe(true);
    expect(logs.some((line) => line.includes("ping.ts"))).toBe(false);
  });

  it("skips a command whose payload cannot even be built", () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    bot.commands.register({
      definition: {
        name: "hostile",
        get description(): string {
          throw new Error("description exploded");
        },
        run: () => undefined,
      },
      path: "hostile.js",
    });

    const { result, logs } = captureConsole(() => bot.slashPayload());

    expect(result.map((payload) => payload.name)).toEqual(["ping"]);
    expect(logs.some((line) => line.includes("hostile.js") && line.includes("description exploded"))).toBe(true);
  });
});

describe("command kind enforcement", () => {
  it("does not run a prefix-only command from a slash invocation", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    const calls: string[] = [];
    bot.commands.register({
      definition: {
        name: "prefixonly",
        description: "x",
        kind: "prefix",
        run: () => {
          calls.push("ran");
        },
      },
      path: "prefixonly.ts",
    });

    const result = await bot.invoke("prefixonly", {
      userId: "u1",
      inGuild: false,
      memberPermissions: new Set(),
      raw: {},
      kind: "slash",
      options: {},
    });

    expect(result).toEqual({ ok: false, reason: "unknown" });
    expect(calls).toEqual([]);
  });
});

describe("loader hardening", () => {
  it("does not import files inside node_modules", async () => {
    const dir = commandsDir();
    mkdirSync(join(dir, "node_modules", "dep"), { recursive: true });
    writeFileSync(join(dir, "ping.js"), 'export default { name: "ping", description: "pong", run: () => "pong" };\n');
    writeFileSync(
      join(dir, "node_modules", "dep", "index.js"),
      'export default { name: "dep", description: "dep", run: () => "dep" };\n',
    );

    const loaded = await loadCommands(dir);

    expect(loaded.map((entry) => entry.definition.name)).toEqual(["ping"]);
  });

  it("rejects an eventsDir that is not a directory", async () => {
    const dir = commandsDir();
    const file = join(dir, "events.txt");
    writeFileSync(file, "");

    await expect(createSparkBot({ commandsDir: dir, eventsDir: file })).rejects.toThrow(
      /eventsDir is not a directory/,
    );
    await expect(
      createSparkBot({ commandsDir: dir, eventsDir: join(dir, "missing") }),
    ).rejects.toThrow(/eventsDir is not a directory/);
  });
});

describe("validate directory hardening", () => {
  it("reports a missing commands directory instead of 0 commands OK", async () => {
    const { issues, commands } = await validateCommands(join(tmpdir(), "sparkcord-hardening-missing"));

    expect(commands).toBe(0);
    expect(issues).toHaveLength(1);
    expect(issues[0].message).toMatch(/commandsDir is not a directory/);
  });
});

describe("client attach bookkeeping", () => {
  function readyClient() {
    const listeners: Record<string, Array<(...args: unknown[]) => unknown>> = {};
    const sets: unknown[] = [];
    const client: SparkClientLike = {
      user: { id: "1", tag: "bot#0000" },
      on: (event, listener) => {
        (listeners[event] ??= []).push(listener);
        return client;
      },
      once: (event, listener) => {
        (listeners[event] ??= []).push(listener);
        return client;
      },
      application: {
        commands: {
          set: async () => {
            sets.push("set");
            return [];
          },
        },
      },
    };
    return { client, listeners, sets };
  }

  it("registers each attached client exactly once", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    const first = readyClient();
    const second = readyClient();

    bot.attach(first.client);
    bot.attach(second.client);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(first.sets).toHaveLength(1);
    expect(second.sets).toHaveLength(1);
  });

  it("does not register again when the ready event follows an immediate registration", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    bot.commands.register({ definition: ping, path: "ping.ts" });
    const { client, listeners, sets } = readyClient();

    bot.attach(client);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(sets).toHaveLength(1);

    // discord.js may emit ready after client.user was already set.
    for (const listener of listeners.ready ?? []) await listener();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(sets).toHaveLength(1);
  });
});

describe("interaction router registration", () => {
  it("rejects a non-string autocomplete command", () => {
    const router = new InteractionRouter();
    const handler = { command: 42, run: () => [] } as unknown as Parameters<
      InteractionRouter["onAutocomplete"]
    >[0];

    expect(() => router.onAutocomplete(handler)).toThrow(/non-empty string/);
  });
});
