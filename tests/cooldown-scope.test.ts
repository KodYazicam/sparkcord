import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import { cooldownKey } from "../src/utils/cooldown.js";
import { hasPermission, isAdministrator, isOwner } from "../src/utils/permissions.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandDefinition } from "../src/types.js";

const base: CommandDefinition = {
  name: "ping",
  description: "pong",
  run: async () => "pong",
};

function botWith(command: CommandDefinition): SparkBot {
  const bot = new SparkBot({ commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")), denyReplies: false });
  bot.commands.register({ definition: command, path: `${command.name}.ts` });
  return bot;
}

const call = (
  bot: SparkBot,
  name: string,
  userId: string,
  guildId: string | null,
  channelId: string | null = null,
) =>
  bot.invoke(name, {
    userId,
    guildId,
    channelId,
    inGuild: Boolean(guildId),
    memberPermissions: new Set(),
    raw: {},
    kind: "slash",
  });

describe("cooldown scopes", () => {
  it("keeps the historical user key by default", () => {
    expect(cooldownKey("ping", "u1")).toBe("ping:u1");
    expect(cooldownKey("ping", "u1", "user", "g1")).toBe("ping:u1");
  });

  it("buckets guild cooldowns by guild and falls back to the user in DMs", () => {
    expect(cooldownKey("ping", "u1", "guild", "g1")).toBe("ping:guild:g1");
    expect(cooldownKey("ping", "u1", "guild", null)).toBe("ping:u1");
    expect(cooldownKey("ping", "u1", "guild")).toBe("ping:u1");
  });

  it("shares one window across guild members but not across guilds", async () => {
    const bot = botWith({ ...base, cooldown: 30, cooldownScope: "guild" });
    expect((await call(bot, "ping", "u1", "g1")).ok).toBe(true);
    expect((await call(bot, "ping", "u2", "g1")).reason).toBe("cooldown");
    expect((await call(bot, "ping", "u2", "g2")).ok).toBe(true);
  });

  it("buckets channel cooldowns by channel and falls back to the user", () => {
    expect(cooldownKey("ping", "u1", "channel", "g1", "chat", "c1")).toBe("ping:channel:c1");
    expect(cooldownKey("ping", "u1", "channel", "g1", "chat", null)).toBe("ping:u1");
    expect(cooldownKey("ping", "u1", "channel")).toBe("ping:u1");
    // Context menu commands keep their type prefix in every scope.
    expect(cooldownKey("report", "u1", "channel", "g1", "user", "c1")).toBe("user:report:channel:c1");
  });

  it("shares one window across members of a channel but not across channels", async () => {
    const bot = botWith({ ...base, cooldown: 30, cooldownScope: "channel" });
    expect((await call(bot, "ping", "u1", "g1", "c1")).ok).toBe(true);
    expect((await call(bot, "ping", "u2", "g1", "c1")).reason).toBe("cooldown");
    expect((await call(bot, "ping", "u2", "g1", "c2")).ok).toBe(true);
  });

  it("exposes channelId from messages and interactions", async () => {
    const seen: Array<string | null> = [];
    const bot = botWith({
      ...base,
      run: (ctx) => {
        seen.push(ctx.channelId);
        return "ok";
      },
    });
    await bot.handleMessage({
      author: { id: "u1", bot: false },
      content: "!ping",
      guildId: "g1",
      channelId: "c1",
      member: { permissions: { toArray: () => [] } },
    });
    await bot.handleInteraction({
      isChatInputCommand: () => true,
      commandName: "ping",
      user: { id: "u1" },
      guildId: "g1",
      channelId: "c2",
      memberPermissions: { toArray: () => [] },
      options: { data: [] },
    });
    // A direct invoke() without a channel keeps the documented null value.
    await call(bot, "ping", "u1", "g1");
    expect(seen).toEqual(["c1", "c2", null]);
  });

  it("keeps per-user windows independent by default", async () => {
    const bot = botWith({ ...base, cooldown: 30 });
    expect((await call(bot, "ping", "u1", "g1")).ok).toBe(true);
    expect((await call(bot, "ping", "u2", "g1")).ok).toBe(true);
    expect((await call(bot, "ping", "u1", "g1")).reason).toBe("cooldown");
  });

  it("gives DMs their own user window even for guild-scoped commands", async () => {
    const bot = botWith({ ...base, cooldown: 30, cooldownScope: "guild" });
    expect((await call(bot, "ping", "u1", "g1")).ok).toBe(true);
    expect((await call(bot, "ping", "u1", null)).ok).toBe(true);
    expect((await call(bot, "ping", "u1", null)).reason).toBe("cooldown");
  });

  it("names the prefix the member actually typed in the cooldown reply", async () => {
    const replies: unknown[] = [];
    const bot = new SparkBot({
      commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")),
      prefix: "!",
      denyReplies: true,
    });
    bot.commands.register({ definition: { ...base, cooldown: 30 }, path: "ping.ts" });
    const ctx = {
      userId: "u1",
      guildId: "g1",
      inGuild: true,
      memberPermissions: new Set<string>(),
      raw: { reply: async (payload: unknown) => replies.push(payload) },
      kind: "prefix" as const,
    };

    expect((await bot.invoke("ping", ctx)).ok).toBe(true);
    expect((await bot.invoke("ping", ctx)).reason).toBe("cooldown");
    expect(replies).toEqual([{ content: "Please wait 30s before using !ping again.", ephemeral: true }]);
  });

  it("passes the guild id to command handlers", async () => {
    const seen: Array<string | null | undefined> = [];
    const bot = botWith({
      ...base,
      run: (ctx) => {
        seen.push(ctx.guildId);
        return "ok";
      },
    });
    await call(bot, "ping", "u1", "g1");
    await call(bot, "ping", "u1", null);
    expect(seen).toEqual(["g1", null]);
  });

  it("wires guildId through handleMessage and handleInteraction", async () => {
    const seen: Array<string | null> = [];
    const bot = botWith({
      ...base,
      run: (ctx) => {
        seen.push(ctx.guildId);
        return "ok";
      },
    });
    await bot.handleMessage({
      author: { id: "u1", bot: false },
      content: "!ping",
      guildId: "g1",
      member: { permissions: { toArray: () => [] } },
    });
    await bot.handleMessage({
      author: { id: "u1", bot: false },
      content: "!ping",
      guildId: null,
    });
    await bot.handleInteraction({
      isChatInputCommand: () => true,
      commandName: "ping",
      user: { id: "u1" },
      guildId: "g2",
      member: { permissions: { toArray: () => [] } },
      options: { data: [] },
    });
    expect(seen).toEqual(["g1", null, "g2"]);
  });
});

describe("permission helpers", () => {
  it("matches owners exactly", () => {
    expect(isOwner("42", ["42", "7"])).toBe(true);
    expect(isOwner("4", ["42"])).toBe(false);
    expect(isOwner("42")).toBe(false);
  });

  it("rejects a non-array owners value instead of substring matching", () => {
    // includes() on the string "42" would answer true for the user id "4".
    expect(isOwner("4", "42" as unknown as string[])).toBe(false);
    expect(isOwner("42", "42" as unknown as string[])).toBe(false);
  });

  it("grants held, aliased, and administrator permissions only in a guild", () => {
    const ctx = { userId: "1", inGuild: true, memberPermissions: new Set(["BanMembers"]) };
    expect(hasPermission(ctx, "banmembers")).toBe(true);
    expect(hasPermission(ctx, "ManageMessages")).toBe(false);
    expect(hasPermission({ ...ctx, memberPermissions: new Set(["Administrator"]) }, "ManageGuild")).toBe(true);
    expect(hasPermission({ ...ctx, inGuild: false }, "BanMembers")).toBe(false);
  });

  it("matches an unknown permission name case-insensitively", () => {
    const ctx = { userId: "1", inGuild: true, memberPermissions: new Set(["FuturePermission"]) };
    expect(hasPermission(ctx, "futurepermission")).toBe(true);
    expect(hasPermission(ctx, "OtherPermission")).toBe(false);
  });

  it("ignores non-string permission entries instead of throwing", () => {
    const mixed = new Set([null, 42, "KickMembers"]) as unknown as Set<string>;
    const ctx = { userId: "1", inGuild: true, memberPermissions: mixed };

    expect(isAdministrator(mixed)).toBe(false);
    expect(hasPermission(ctx, "KickMembers")).toBe(true);
    expect(hasPermission(ctx, "BanMembers")).toBe(false);
    expect(hasPermission({ ...ctx, memberPermissions: new Set([null as unknown as string]) }, "BanMembers")).toBe(false);
    expect(hasPermission(ctx, null as unknown as string)).toBe(false);
  });
});

describe("cooldownScope validation", () => {
  it("accepts user, guild and channel scopes", () => {
    expect(validateDefinition({ ...base, cooldown: 5, cooldownScope: "user" }, "ping.ts")).toEqual([]);
    expect(validateDefinition({ ...base, cooldown: 5, cooldownScope: "guild" }, "ping.ts")).toEqual([]);
    expect(validateDefinition({ ...base, cooldown: 5, cooldownScope: "channel" }, "ping.ts")).toEqual([]);
  });

  it("rejects an unknown scope from an untyped command module", () => {
    const issues = validateDefinition(
      { ...base, cooldown: 5, cooldownScope: "server" } as unknown as CommandDefinition,
      "ping.ts",
    );
    expect(issues.map((issue) => issue.message).join("\n")).toMatch(/cooldownScope must be user, guild, or channel/);
  });

  it("reports an unprintable scope instead of throwing", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    const scopes: unknown[] = [
      1n,
      Symbol("scope"),
      cyclic,
      {
        toJSON: () => {
          throw new Error("boom");
        },
      },
    ];
    for (const cooldownScope of scopes) {
      const issues = validateDefinition(
        { ...base, cooldown: 5, cooldownScope } as unknown as CommandDefinition,
        "ping.ts",
      );
      expect(issues.map((issue) => issue.message).join("\n")).toMatch(/cooldownScope must be user, guild, or channel/);
    }
  });
});
