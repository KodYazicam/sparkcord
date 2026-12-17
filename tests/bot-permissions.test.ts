import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import { CommandRegistry } from "../src/handlers/registry.js";
import { checkCommandAccess } from "../src/utils/permissions.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandDefinition } from "../src/types.js";

const banCommand = {
  name: "ban",
  description: "Ban a member",
  botPermissions: ["BanMembers"],
  run: () => "banned",
} as CommandDefinition;

const baseContext = { userId: "u1", inGuild: true, memberPermissions: new Set<string>() };

describe("botPermissions access check", () => {
  it("denies when the bot lacks a declared permission", () => {
    expect(
      checkCommandAccess(banCommand, { ...baseContext, botPermissions: new Set(["KickMembers"]) }),
    ).toBe("I am missing permission: BanMembers");
  });

  it("allows when the bot holds it, and Administrator satisfies every entry", () => {
    expect(checkCommandAccess(banCommand, { ...baseContext, botPermissions: new Set(["BanMembers"]) })).toBeNull();
    expect(checkCommandAccess(banCommand, { ...baseContext, botPermissions: new Set(["Administrator"]) })).toBeNull();
  });

  it("is guild-only, like member permissions", () => {
    expect(
      checkCommandAccess(banCommand, {
        userId: "u1",
        inGuild: false,
        memberPermissions: new Set(["Administrator"]),
        botPermissions: new Set(["Administrator"]),
      }),
    ).toBe("This command can only be used in a server.");
  });

  it("leaves commands without botPermissions untouched", () => {
    expect(
      checkCommandAccess(
        { name: "ping", description: "p", run: () => "pong" },
        { ...baseContext, botPermissions: new Set() },
      ),
    ).toBeNull();
  });

  it("fails closed on a malformed field", () => {
    expect(
      checkCommandAccess(
        { name: "ban", description: "b", botPermissions: "BanMembers", run: () => "x" } as unknown as CommandDefinition,
        { ...baseContext, botPermissions: new Set(["BanMembers"]) },
      ),
    ).toBe("This command has an invalid permission configuration.");
  });
});

async function makeBot(): Promise<{ bot: SparkBot; cleanup: () => void }> {
  const root = mkdtempSync(join(tmpdir(), "sparkcord-bot-perms-"));
  const dir = join(root, "commands");
  mkdirSync(dir);
  const bot = new SparkBot({ commandsDir: dir });
  await bot.load();
  bot.commands.register({ definition: banCommand, path: "ban.js" });
  return { bot, cleanup: () => rmSync(root, { recursive: true, force: true }) };
}

describe("botPermissions at runtime", () => {
  it("denies a slash invocation when appPermissions lacks the flag", async () => {
    const { bot, cleanup } = await makeBot();
    try {
      const replies: unknown[] = [];
      const interaction = {
        isChatInputCommand: () => true,
        commandName: "ban",
        user: { id: "u1" },
        guildId: "g1",
        memberPermissions: { toArray: () => [] },
        appPermissions: { toArray: () => [] },
        options: { data: [] },
        reply: async (payload: unknown) => replies.push(payload),
      };
      const result = await bot.handleInteraction(interaction);
      expect(result).toMatchObject({ ok: false, reason: "I am missing permission: BanMembers" });
      expect(replies).toEqual([{ content: "I am missing permission: BanMembers", ephemeral: true }]);
    } finally {
      cleanup();
    }
  });

  it("runs a slash invocation when appPermissions has the flag", async () => {
    const { bot, cleanup } = await makeBot();
    try {
      const interaction = {
        isChatInputCommand: () => true,
        commandName: "ban",
        user: { id: "u1" },
        guildId: "g1",
        memberPermissions: { toArray: () => [] },
        appPermissions: { toArray: () => ["BanMembers"] },
        options: { data: [] },
        reply: async () => undefined,
      };
      expect(await bot.handleInteraction(interaction)).toMatchObject({ ok: true, value: "banned" });
    } finally {
      cleanup();
    }
  });

  it("denies a prefix invocation from the channel-scoped bot member permissions", async () => {
    const { bot, cleanup } = await makeBot();
    try {
      const replies: unknown[] = [];
      const message = {
        author: { bot: false, id: "u1" },
        content: "!ban",
        guildId: "g1",
        member: { permissions: { toArray: () => [] } },
        guild: { members: { me: { id: "bot" } } },
        channel: { permissionsFor: () => ({ toArray: () => [] }) },
        reply: async (payload: unknown) => replies.push(payload),
      };
      const result = await bot.handleMessage(message);
      expect(result).toMatchObject({ ok: false, reason: "I am missing permission: BanMembers" });
      expect(replies).toHaveLength(1);
    } finally {
      cleanup();
    }
  });

  it("runs a prefix invocation when the bot member has the flag", async () => {
    const { bot, cleanup } = await makeBot();
    try {
      const message = {
        author: { bot: false, id: "u1" },
        content: "!ban",
        guildId: "g1",
        member: { permissions: { toArray: () => [] } },
        guild: { members: { me: { id: "bot" } } },
        channel: { permissionsFor: () => ({ toArray: () => ["BanMembers"] }) },
        reply: async () => undefined,
      };
      expect(await bot.handleMessage(message)).toMatchObject({ ok: true, value: "banned" });
    } finally {
      cleanup();
    }
  });

  it("treats an unreadable appPermissions field as missing instead of crashing", async () => {
    const { bot, cleanup } = await makeBot();
    try {
      const interaction = {
        isChatInputCommand: () => true,
        commandName: "ban",
        user: { id: "u1" },
        guildId: "g1",
        memberPermissions: { toArray: () => [] },
        get appPermissions(): never {
          throw new Error("hostile getter");
        },
        options: { data: [] },
        reply: async () => undefined,
      };
      expect(await bot.handleInteraction(interaction)).toMatchObject({
        ok: false,
        reason: "I am missing permission: BanMembers",
      });
    } finally {
      cleanup();
    }
  });
});

describe("botPermissions validation", () => {
  it("reports unknown names and malformed values", () => {
    const messages = (value: unknown): string[] =>
      validateDefinition(
        { name: "ban", description: "b", botPermissions: value, run: () => "x" } as never,
        "ban.js",
      ).map((issue) => issue.message);
    expect(messages(["BanMembers"])).toEqual([]);
    expect(messages(["Nope"]).join(" ")).toContain("unknown Discord permission \"Nope\" in botPermissions");
    expect(messages("BanMembers").join(" ")).toContain("botPermissions must be an array");
    expect(messages([1]).join(" ")).toContain("unknown Discord permission 1 in botPermissions");
  });

  it("warns when a DM context is combined with botPermissions", () => {
    const issues = validateDefinition(
      {
        name: "ban",
        description: "b",
        botPermissions: ["BanMembers"],
        contexts: ["guild", "botDm"],
        run: () => "x",
      } as never,
      "ban.js",
    );
    expect(issues.some((issue) => issue.message.includes("permissions are guild-only"))).toBe(true);
  });

  it("rejects a malformed field at registration", () => {
    const registry = new CommandRegistry();
    expect(() =>
      registry.register({
        definition: { name: "ban", description: "b", botPermissions: "BanMembers", run: () => "x" } as never,
        path: "ban.js",
      }),
    ).toThrow(/Invalid botPermissions for ban/);
  });
});
