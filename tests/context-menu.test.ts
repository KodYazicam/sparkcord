import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot, createSparkBot } from "../src/client.js";
import { CommandRegistry } from "../src/handlers/registry.js";
import { groupCommandsByCategory, renderHelp } from "../src/utils/help.js";
import { toSlashPayload } from "../src/utils/slash.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandContext, CommandDefinition } from "../src/types.js";

const base: CommandDefinition = {
  name: "ban-user",
  description: "Ban a member from the context menu.",
  run: () => undefined,
};

const messages = (definition: CommandDefinition): string[] =>
  validateDefinition(definition, "ban-user.js").map((issue) => issue.message);

describe("context menu payloads", () => {
  it("builds a USER command payload with type 2 and no description or options", () => {
    expect(toSlashPayload({ ...base, type: "user" })).toEqual({ name: "ban-user", type: 2 });
  });

  it("builds a MESSAGE command payload with type 3 and keeps the display name", () => {
    expect(toSlashPayload({ ...base, name: "Report Message", type: "message" })).toEqual({
      name: "Report Message",
      type: 3,
    });
  });

  it("keeps dm_permission and default_member_permissions for context menus", () => {
    const payload = toSlashPayload({
      ...base,
      type: "user",
      guildOnly: true,
      permissions: ["BanMembers"],
    });
    expect(payload.type).toBe(2);
    expect(payload.dm_permission).toBe(false);
    expect(payload.default_member_permissions).toBe("4");
  });

  it("keeps chat-input payloads unchanged (no type field)", () => {
    const payload = toSlashPayload({
      ...base,
      name: "ping",
      description: "Pong.",
      options: [{ name: "count", description: "How many", type: "integer" }],
    });
    expect(payload.type).toBeUndefined();
    expect(payload.description).toBe("Pong.");
    expect(payload.options).toHaveLength(1);
  });

  it("rejects an unknown command type", () => {
    expect(() => toSlashPayload({ ...base, type: "menu" as never })).toThrow(/Invalid command type/);
  });

  it("refuses to build a chat-input payload without a description", () => {
    expect(() => toSlashPayload({ name: "ping", run: () => undefined })).toThrow(
      /needs a description/,
    );
  });
});

describe("context menu validation", () => {
  it("accepts a context menu without a description, including spaces and capitals", () => {
    expect(
      validateDefinition({ name: "Ban User", type: "user", run: () => "ok" }, "ban-user.js"),
    ).toEqual([]);
    expect(
      validateDefinition({ name: "Report Message", type: "message", run: () => "ok" }, "report.js"),
    ).toEqual([]);
  });

  it("rejects options on a context menu but allows an empty array", () => {
    expect(
      messages({
        ...base,
        type: "user",
        options: [{ name: "target", description: "who", type: "user" }],
      }).some((message) => message.includes("cannot have options")),
    ).toBe(true);
    expect(validateDefinition({ ...base, type: "message", options: [] }, "x.js")).toEqual([]);
  });

  it("rejects aliases and a prefix kind", () => {
    const issues = messages({ ...base, type: "user", aliases: ["bu"], kind: "prefix" });
    expect(issues.some((message) => message.includes("aliases are not supported"))).toBe(true);
    expect(issues.some((message) => message.includes("slash-only"))).toBe(true);
  });

  it("rejects empty or overlong context menu names", () => {
    expect(messages({ ...base, type: "user", name: "  " }).some((m) => m.includes("1-32"))).toBe(true);
    expect(
      messages({ ...base, type: "user", name: "x".repeat(33) }).some((m) => m.includes("1-32")),
    ).toBe(true);
  });

  it("reports an invalid type", () => {
    expect(
      messages({ ...base, type: "menu" as never }).some((m) =>
        m.includes("type must be chat, user, or message"),
      ),
    ).toBe(true);
  });

  it("still enforces the chat-input name pattern and description", () => {
    expect(messages({ name: "Bad Name", run: () => "ok" }).some((m) => m.includes("[a-z0-9_-]"))).toBe(
      true,
    );
    expect(
      messages({ name: "ping", run: () => "ok" }).some((m) => m.includes("description is required")),
    ).toBe(true);
  });
});

describe("context menu registry", () => {
  it("resolves a context menu by name but never as a prefix command", () => {
    const registry = new CommandRegistry();
    registry.register({ definition: { ...base, name: "Ban User", type: "user" }, path: "u.js" });
    expect(registry.resolve("ban user")?.definition.name).toBe("Ban User");
    expect(registry.prefixable("ban user")).toBeUndefined();
    expect(registry.slashable().map((command) => command.name)).toEqual(["Ban User"]);
  });

  it("rejects a prefix kind and an unknown type at registration", () => {
    const registry = new CommandRegistry();
    expect(() =>
      registry.register({ definition: { ...base, type: "message", kind: "prefix" }, path: "m.js" }),
    ).toThrow(/slash-only/);
    expect(() =>
      registry.register({ definition: { ...base, type: "menu" as never }, path: "m.js" }),
    ).toThrow(/Invalid command type/);
  });
});

function makeBot(
  definition: CommandDefinition,
  options: { denyReplies?: boolean } = {},
): { bot: SparkBot; seen: CommandContext[] } {
  const bot = new SparkBot({
    commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-context-")),
    autoRegister: false,
    denyReplies: options.denyReplies ?? false,
  });
  const seen: CommandContext[] = [];
  bot.commands.register({
    definition: {
      ...definition,
      run: (ctx) => {
        seen.push(ctx as CommandContext);
        return "ok";
      },
    },
    path: `${definition.name}.ts`,
  });
  return { bot, seen };
}

function contextInteraction(
  commandName: string,
  type: "user" | "message",
  extra: Record<string, unknown> = {},
) {
  const replies: unknown[] = [];
  const value = {
    ...(type === "user"
      ? { isUserContextMenuCommand: () => true }
      : { isMessageContextMenuCommand: () => true }),
    commandName,
    commandType: type === "user" ? 2 : 3,
    targetId: type === "user" ? "user-42" : "message-42",
    user: { id: "author-1" },
    guildId: "guild-1",
    memberPermissions: { toArray: () => [] },
    reply: async (payload: unknown) => {
      replies.push(payload);
      return payload;
    },
    ...extra,
  };
  return { value, replies };
}

describe("context menu routing", () => {
  it("loads a context menu module from commandsDir", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sparkcord-context-load-"));
    writeFileSync(
      join(dir, "ban-user.js"),
      'export default { name: "Ban User", type: "user", run: () => "ok" };\n',
    );
    const bot = await createSparkBot({ commandsDir: dir, autoRegister: false });
    expect(bot.commands.resolve("ban user")?.definition.type).toBe("user");
  });

  it("runs a USER context menu with its target and command type", async () => {
    const { bot, seen } = makeBot({ ...base, type: "user" });
    const interaction = contextInteraction("ban-user", "user");
    const result = await bot.handleInteraction(interaction.value);
    expect(result.ok).toBe(true);
    expect(seen[0]).toMatchObject({
      commandType: "user",
      targetId: "user-42",
      kind: "slash",
      options: {},
      guildId: "guild-1",
    });
  });

  it("runs a MESSAGE context menu and falls back to targetMessage.id", async () => {
    const { bot, seen } = makeBot({ ...base, name: "report", type: "message" });
    const interaction = contextInteraction("report", "message", {
      targetId: undefined,
      targetMessage: { id: "message-7" },
    });
    expect((await bot.handleInteraction(interaction.value)).ok).toBe(true);
    expect(seen[0]?.commandType).toBe("message");
    expect(seen[0]?.targetId).toBe("message-7");
  });

  it("does not run a chat command from a context menu, or the reverse", async () => {
    const chat = makeBot({ ...base, name: "shared", type: "chat" });
    const menu = contextInteraction("shared", "user");
    expect(await chat.bot.handleInteraction(menu.value)).toEqual({ ok: false, reason: "unknown" });
    expect(chat.seen).toHaveLength(0);

    const context = makeBot({ ...base, name: "shared", type: "user" });
    const slash = await context.bot.handleInteraction({
      isChatInputCommand: () => true,
      commandName: "shared",
      user: { id: "1" },
      guildId: "2",
      memberPermissions: { toArray: () => [] },
      options: { data: [] },
    });
    expect(slash).toEqual({ ok: false, reason: "unknown" });
    expect(context.seen).toHaveLength(0);
  });

  it("never invokes a context menu command through the prefix parser", async () => {
    const { bot, seen } = makeBot({ ...base, type: "user" });
    const result = await bot.handleMessage({
      author: { bot: false, id: "1" },
      content: "!ban-user",
      guildId: "guild-1",
      member: { permissions: { toArray: () => [] } },
    });
    expect(result).toEqual({ ok: false, reason: "unknown" });
    expect(seen).toHaveLength(0);
  });

  it("applies permission checks to context menus", async () => {
    const { bot, seen } = makeBot(
      { ...base, type: "user", permissions: ["BanMembers"] },
      { denyReplies: true },
    );
    const interaction = contextInteraction("ban-user", "user");
    const result = await bot.handleInteraction(interaction.value);
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Missing permission: BanMembers/);
    expect(seen).toHaveLength(0);
    expect(interaction.replies[0]).toMatchObject({ ephemeral: true });
  });

  it("applies ownerOnly to context menus", async () => {
    const { bot, seen } = makeBot({ ...base, type: "user", ownerOnly: true });
    const denied = contextInteraction("ban-user", "user");
    expect((await bot.handleInteraction(denied.value)).ok).toBe(false);
    expect(seen).toHaveLength(0);

    const owner = new SparkBot({
      commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-context-")),
      autoRegister: false,
      owners: ["author-1"],
      denyReplies: false,
    });
    owner.commands.register({ definition: { ...base, type: "user", ownerOnly: true }, path: "x.ts" });
    const allowed = contextInteraction("ban-user", "user");
    expect((await owner.handleInteraction(allowed.value)).ok).toBe(true);
  });

  it("applies cooldowns and names the context menu in the denial reply", async () => {
    const { bot } = makeBot({ ...base, type: "user", cooldown: 30 }, { denyReplies: true });
    expect((await bot.handleInteraction(contextInteraction("ban-user", "user").value)).ok).toBe(true);
    const second = contextInteraction("ban-user", "user");
    const result = await bot.handleInteraction(second.value);
    expect(result).toMatchObject({ ok: false, reason: "cooldown" });
    expect(second.replies).toEqual([
      {
        content: expect.stringMatching(/before using the user menu command ban-user again/),
        ephemeral: true,
      },
    ]);
  });
});

describe("context menus in help", () => {
  it("tags context menu commands and hides their aliases", () => {
    const text = renderHelp([
      { ...base, name: "Ban User", type: "user", aliases: ["bu"] },
      { ...base, name: "Report Message", type: "message" },
    ]);
    expect(text).toContain("`Ban User` - Ban a member from the context menu. (user menu)");
    expect(text).toContain("`Report Message` - Ban a member from the context menu. (message menu)");
    expect(text).not.toContain("aliases:");
  });

  it("reports type and a slash-only kind for context menu entries", () => {
    const [section] = groupCommandsByCategory([{ ...base, type: "message", kind: "both" }]);
    expect(section?.commands[0]).toMatchObject({ type: "message", kind: "slash" });
  });
});
