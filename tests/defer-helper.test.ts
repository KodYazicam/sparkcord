import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import { deferTo } from "../src/utils/slash.js";
import type { CommandContext } from "../src/types.js";

function newBot(): SparkBot {
  return new SparkBot({
    commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-defer-")),
    autoRegister: false,
  });
}

describe("deferTo", () => {
  it("defers an interaction and reports success", async () => {
    const calls: unknown[] = [];
    await expect(
      deferTo({
        deferReply: (payload: unknown) => {
          calls.push(payload);
        },
      }),
    ).resolves.toBe(true);
    expect(calls).toEqual([{}]);
  });

  it("sends the ephemeral flag when asked", async () => {
    const calls: unknown[] = [];
    await deferTo(
      {
        deferReply: (payload: unknown) => {
          calls.push(payload);
        },
      },
      { ephemeral: true },
    );
    expect(calls).toEqual([{ ephemeral: true }]);
  });

  it("returns false when there is nothing to defer", async () => {
    for (const raw of [undefined, null, "x", 5, {}, { deferReply: "nope" }]) {
      await expect(deferTo(raw)).resolves.toBe(false);
    }
  });

  it("returns false when the defer fails", async () => {
    await expect(
      deferTo({
        deferReply: () => {
          throw new Error("expired");
        },
      }),
    ).resolves.toBe(false);
    await expect(
      deferTo({ deferReply: () => Promise.reject(new Error("expired")) }),
    ).resolves.toBe(false);
  });

  it("treats unreadable fields as missing", async () => {
    const hostile = new Proxy(
      {},
      {
        get(): never {
          throw new Error("boom");
        },
      },
    );
    await expect(deferTo(hostile)).resolves.toBe(false);
    const extra = new Proxy(
      {},
      {
        get(): never {
          throw new Error("boom");
        },
      },
    );
    await expect(deferTo({ deferReply: () => "ok" }, extra as never)).resolves.toBe(true);
  });
});

describe("ctx.defer", () => {
  it("defers a slash command and lets reply finish the deferred reply", async () => {
    const calls: unknown[][] = [];
    const bot = newBot();
    bot.commands.register({
      definition: {
        name: "slow",
        description: "slow",
        async run(ctx) {
          await ctx.defer();
          await ctx.reply("done");
        },
      },
      path: "slow.ts",
    });
    let deferred = false;
    await bot.handleInteraction({
      isChatInputCommand: () => true,
      commandName: "slow",
      user: { id: "u1" },
      guildId: "g1",
      member: { permissions: { toArray: () => [] } },
      options: { data: [] },
      get deferred() {
        return deferred;
      },
      replied: false,
      deferReply: async (payload: unknown) => {
        deferred = true;
        calls.push(["defer", payload]);
      },
      editReply: async (payload: unknown) => {
        calls.push(["edit", payload]);
      },
    });
    expect(calls).toEqual([
      ["defer", {}],
      ["edit", "done"],
    ]);
  });

  it("returns false for a prefix message", async () => {
    let deferred: boolean | undefined;
    const bot = newBot();
    bot.commands.register({
      definition: {
        name: "ping",
        description: "ping",
        run: async (ctx: CommandContext) => {
          deferred = await ctx.defer();
        },
      },
      path: "ping.ts",
    });
    await bot.handleMessage({
      author: { bot: false, id: "u1" },
      content: "!ping",
      guildId: "g1",
      channelId: "c1",
      member: { permissions: { toArray: () => [] } },
    });
    expect(deferred).toBe(false);
  });

  it("gives component handlers the same helper", async () => {
    let deferred: boolean | undefined;
    const bot = newBot();
    bot.interactions.onComponent({
      customId: "ticket",
      run: async (ctx) => {
        deferred = await ctx.defer({ ephemeral: true });
      },
    });
    await bot.handleInteraction({
      isButton: () => true,
      customId: "ticket_x",
      user: { id: "u1" },
      deferReply: async () => undefined,
    });
    expect(deferred).toBe(true);
  });
});
