import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import type { CommandContext } from "../src/types.js";

function botWith(run: (ctx: CommandContext) => unknown): SparkBot {
  const bot = new SparkBot({
    commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-invoke-")),
    autoRegister: false,
  });
  bot.commands.register({
    definition: { name: "ctx", description: "context probe", run },
    path: "ctx.ts",
  });
  return bot;
}

describe("invoke context normalisation", () => {
  it("rejects a context that is not an object", async () => {
    const bot = botWith(() => "ok");
    for (const ctx of [undefined, null, 5, "x", true, 1n, Symbol("s"), []]) {
      await expect(bot.invoke("ctx", ctx as never)).rejects.toThrow(
        "invoke requires a context object",
      );
    }
  });

  it("maps untyped fields to the documented CommandContext shape", async () => {
    let seen: CommandContext | undefined;
    const bot = botWith((ctx) => {
      seen = ctx;
      return "ok";
    });
    await bot.invoke("ctx", {
      userId: 42,
      guildId: 7,
      channelId: 9,
      inGuild: 1,
      memberPermissions: ["BanMembers", 5],
      botPermissions: ["KickMembers"],
      raw: null,
      args: ["ok", 5],
      kind: "weird",
      commandType: "menu",
      targetId: 3,
      subcommand: 4,
      subcommandGroup: 5,
      options: "nope",
    } as never);

    expect(seen).toMatchObject({
      userId: "",
      guildId: null,
      channelId: null,
      inGuild: true,
      kind: "slash",
      commandType: "chat",
      targetId: null,
      subcommand: null,
      subcommandGroup: null,
      options: {},
    });
    expect(seen?.memberPermissions).toEqual(new Set(["BanMembers"]));
    expect(seen?.args).toEqual(["ok"]);
  });

  it("keeps a valid context unchanged", async () => {
    let seen: CommandContext | undefined;
    const bot = botWith((ctx) => {
      seen = ctx;
      return "ok";
    });
    const memberPermissions = new Set(["BanMembers"]);
    const options = { user: "42" };
    const raw = {};
    await bot.invoke("ctx", {
      userId: "u1",
      guildId: "g1",
      channelId: "c1",
      inGuild: true,
      memberPermissions,
      raw,
      args: ["a"],
      kind: "prefix",
      commandType: "chat",
      targetId: "t1",
      subcommand: "sub",
      subcommandGroup: "group",
      options,
    });

    expect(seen).toMatchObject({
      userId: "u1",
      guildId: "g1",
      channelId: "c1",
      inGuild: true,
      kind: "prefix",
      commandType: "chat",
      targetId: "t1",
      subcommand: "sub",
      subcommandGroup: "group",
    });
    expect(seen?.memberPermissions).toBe(memberPermissions);
    expect(seen?.options).toBe(options);
    expect(seen?.raw).toBe(raw);
  });

  it("accepts a permission iterable but not a bare string", async () => {
    let seen: CommandContext | undefined;
    const bot = botWith((ctx) => {
      seen = ctx;
      return "ok";
    });
    function* names(): Generator<unknown> {
      yield "BanMembers";
      yield 5;
      yield "KickMembers";
    }
    await bot.invoke("ctx", {
      userId: "u1",
      inGuild: true,
      memberPermissions: names(),
      raw: {},
      kind: "slash",
    } as never);
    expect(seen?.memberPermissions).toEqual(new Set(["BanMembers", "KickMembers"]));

    await bot.invoke("ctx", {
      userId: "u1",
      inGuild: true,
      memberPermissions: "BanMembers",
      raw: {},
      kind: "slash",
    } as never);
    // A string is not a permission list: iterating it would grant single letters.
    expect(seen?.memberPermissions).toEqual(new Set());
  });

  it("treats an unreadable args array as no words", async () => {
    let seen: CommandContext | undefined;
    const bot = botWith((ctx) => {
      seen = ctx;
      return "ok";
    });
    const args = new Proxy([], {
      get(): never {
        throw new Error("args exploded");
      },
    });
    await bot.invoke("ctx", {
      userId: "u1",
      inGuild: true,
      raw: {},
      kind: "prefix",
      args,
    } as never);
    expect(seen?.args).toBeUndefined();
  });

  it("treats unreadable context fields as missing", async () => {
    let seen: CommandContext | undefined;
    const bot = botWith((ctx) => {
      seen = ctx;
      return "ok";
    });
    const hostile = new Proxy(
      {},
      {
        get(): never {
          throw new Error("boom");
        },
      },
    );
    await bot.invoke("ctx", hostile as never);
    expect(seen).toMatchObject({
      userId: "",
      guildId: null,
      channelId: null,
      inGuild: false,
      kind: "slash",
      options: {},
    });
    expect(seen?.memberPermissions).toEqual(new Set());
  });
});
