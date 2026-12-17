import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import type { SparkClientLike } from "../src/types.js";

const commandsDir = (): string => mkdtempSync(join(tmpdir(), "sparkcord-attach-"));

type Listener = (...args: unknown[]) => unknown;

/** Minimal discord.js-shaped client: records listeners and lets each test inject failures. */
function fakeClient(overrides: Partial<SparkClientLike> & { application?: unknown } = {}) {
  const listeners: Record<string, Listener[]> = {};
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
    application: { commands: { set: async () => [] } },
    ...overrides,
  } as unknown as SparkClientLike;
  return { client, listeners };
}

async function captureConsole<T>(fn: () => Promise<T>): Promise<{ result: T; logs: string[] }> {
  const original = console.error;
  const logs: string[] = [];
  console.error = (...args: unknown[]) => {
    logs.push(args.map((arg) => (arg instanceof Error ? arg.message : String(arg))).join(" "));
  };
  try {
    return { result: await fn(), logs };
  } finally {
    console.error = original;
  }
}

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 10));

describe("attach error containment", () => {
  it("logs a failed slash registration instead of rejecting the ready handler", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir() });
    // An empty payload is skipped on purpose; register one command so the
    // failing set() call below is actually reached.
    bot.commands.register({
      definition: { name: "ping", description: "pong", run: () => undefined },
      path: "ping.ts",
    });
    const { client } = fakeClient({
      application: {
        commands: {
          set: async () => {
            throw new Error("missing access");
          },
        },
      },
    });

    const { logs } = await captureConsole(async () => {
      bot.attach(client);
      await tick();
    });

    expect(bot.ready).toBe(true);
    expect(logs.some((line) => line.includes("slash registration failed"))).toBe(true);
    expect(logs.some((line) => line.includes("missing access"))).toBe(true);
  });

  it("contains a malformed interaction without rejecting the listener", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    const { client, listeners } = fakeClient();
    bot.attach(client);

    const { logs } = await captureConsole(async () => {
      listeners.interactionCreate[0]({
        isChatInputCommand: () => true,
        get commandName(): string {
          throw new Error("interaction exploded");
        },
      });
      await tick();
    });

    // handleInteraction() contains the unreadable payload itself and resolves
    // with a result; the listener stays rejection-free.
    expect(logs.some((line) => line.includes("interaction routing failed"))).toBe(true);
    expect(logs.some((line) => line.includes("interaction exploded"))).toBe(true);
  });

  it("contains a malformed message without rejecting the listener", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(), autoRegister: false });
    const { client, listeners } = fakeClient();
    bot.attach(client);

    const { logs } = await captureConsole(async () => {
      listeners.messageCreate[0]({
        get author(): unknown {
          throw new Error("message exploded");
        },
      });
      await tick();
    });

    expect(logs.some((line) => line.includes("message routing failed"))).toBe(true);
    expect(logs.some((line) => line.includes("message exploded"))).toBe(true);
  });
});
