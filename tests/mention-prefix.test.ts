import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createSparkBot, type SparkBot } from "../src/client.js";
import type { SparkClientLike, SparkOptions } from "../src/types.js";

const commandsDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "sparkcord-mention-"));
  writeFileSync(
    join(dir, "ping.js"),
    'export default { name: "ping", description: "pong", run: (ctx) => ctx.reply("pong") };\n',
  );
  return dir;
};

const clientWith = (user: unknown): SparkClientLike => ({ user } as SparkClientLike);

function makeBot(options: Partial<SparkOptions> = {}): Promise<SparkBot> {
  return createSparkBot({
    commandsDir: commandsDir(),
    autoRegister: false,
    client: clientWith({ id: "123", tag: "bot#1" }),
    ...options,
  });
}

function message(content: unknown): { value: unknown; replies: unknown[] } {
  const replies: unknown[] = [];
  const value = {
    author: { bot: false, id: "user-1" },
    content,
    guildId: "guild-1",
    member: { permissions: { toArray: () => [] } },
    reply: async (payload: unknown) => {
      replies.push(payload);
      return payload;
    },
  };
  return { value, replies };
}

describe("mention prefix", () => {
  it("accepts a mention of the bot next to the configured prefix", async () => {
    const bot = await makeBot();
    for (const content of ["<@123> ping", "<@!123> ping", "<@123>ping", "!ping"]) {
      const sent = message(content);
      const result = await bot.handleMessage(sent.value);
      expect(result.ok, content).toBe(true);
      expect(sent.replies, content).toEqual(["pong"]);
    }
  });

  it("ignores a mention of another user", async () => {
    const bot = await makeBot();
    for (const content of ["<@999> ping", "<@!999> ping"]) {
      expect(await bot.handleMessage(message(content).value)).toEqual({
        ok: false,
        reason: "not-command",
      });
    }
  });

  it("can be disabled", async () => {
    const bot = await makeBot({ mentionPrefix: false });

    expect(await bot.handleMessage(message("<@123> ping").value)).toEqual({
      ok: false,
      reason: "not-command",
    });
    expect((await bot.handleMessage(message("!ping").value)).ok).toBe(true);
  });

  it("requires a command after the mention", async () => {
    const bot = await makeBot();
    for (const content of ["<@123>", "<@123>   "]) {
      expect(await bot.handleMessage(message(content).value)).toEqual({
        ok: false,
        reason: "not-command",
      });
    }
  });

  it("does not treat a mention as a prefix without a client user", async () => {
    const bot = await makeBot({ client: clientWith(null) });
    expect(await bot.handleMessage(message("<@123> ping").value)).toEqual({
      ok: false,
      reason: "not-command",
    });
  });

  it("rejects a non-boolean mentionPrefix at load", async () => {
    await expect(makeBot({ mentionPrefix: "yes" as never })).rejects.toThrow(
      /mentionPrefix must be a boolean/,
    );
  });
});
