import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { SparkBot } from "../src/client.js";
import type { SparkClientLike } from "../src/types.js";
import { MAX_SLASH_COMMANDS, validateCommands } from "../src/validate.js";

function commandsDir(count: number): string {
  const dir = mkdtempSync(join(tmpdir(), "sparkcord-limit-"));
  for (let i = 0; i < count; i += 1) {
    writeFileSync(
      join(dir, `cmd${i}.js`),
      `export default { name: "cmd${i}", description: "command ${i}", run() {} };\n`,
    );
  }
  return dir;
}

function register(bot: SparkBot, count: number): void {
  for (let i = 0; i < count; i += 1) {
    bot.commands.register({
      definition: { name: `cmd${i}`, description: `command ${i}`, run: () => undefined },
      path: `cmd${i}.ts`,
    });
  }
}

function fakeClient(set: (payload: unknown) => Promise<unknown> = async () => []): {
  client: SparkClientLike;
  ready: () => (() => unknown) | undefined;
} {
  let ready: (() => unknown) | undefined;
  const client: SparkClientLike = {
    user: null,
    on: () => client,
    once: (event, listener) => {
      if (event === "clientReady") ready = listener as () => unknown;
      return client;
    },
    application: { commands: { set } },
  };
  return { client, ready: () => ready };
}

describe("Discord's slash command cap", () => {
  // This test really imports 201 command modules (100 + 101) through
  // validateCommands(); with v8 coverage instrumentation that regularly
  // exceeds Vitest's 5 s default on a loaded machine, while the assertions
  // themselves are instant. Give it room instead of reducing the coverage.
  it(
    "validate reports nothing at exactly 100 and an issue at 101",
    async () => {
      const atLimit = await validateCommands(commandsDir(MAX_SLASH_COMMANDS));
      expect(atLimit.commands).toBe(MAX_SLASH_COMMANDS);
      expect(atLimit.issues).toEqual([]);

      const overLimit = await validateCommands(commandsDir(MAX_SLASH_COMMANDS + 1));
      expect(overLimit.commands).toBe(MAX_SLASH_COMMANDS + 1);
      expect(overLimit.issues).toHaveLength(1);
      expect(overLimit.issues[0]?.message).toMatch(/at most 100 per scope/);
    },
    30_000,
  );

  it("registerSlash refuses to send a payload Discord would reject", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(0) });
    register(bot, MAX_SLASH_COMMANDS + 1);
    const { client } = fakeClient();

    await expect(bot.registerSlash(client)).rejects.toThrow(/at most 100/);
  });

  it("registerSlash still sends exactly 100 commands", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(0) });
    register(bot, MAX_SLASH_COMMANDS);
    let sent: unknown;
    const { client } = fakeClient(async (payload) => {
      sent = payload;
      return [];
    });

    await bot.registerSlash(client);
    expect(sent).toHaveLength(MAX_SLASH_COMMANDS);
  });

  it("logs a nullish registration rejection instead of raising an unhandled rejection", async () => {
    const bot = new SparkBot({ commandsDir: commandsDir(0) });
    register(bot, 1);
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { client, ready } = fakeClient(async () => {
      throw undefined;
    });

    bot.attach(client);
    await ready()?.();

    expect(logged).toHaveBeenCalledWith("[sparkcord] slash registration failed:", undefined);
    logged.mockRestore();
  });
});
