import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import type { CommandDefinition } from "../src/types.js";

function makeBot(command: CommandDefinition): { bot: SparkBot; calls: () => number } {
  const bot = new SparkBot({
    commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")),
    autoRegister: false,
  });
  let calls = 0;
  bot.commands.register({
    definition: {
      ...command,
      run: (ctx) => {
        calls += 1;
        return command.run(ctx);
      },
    },
    path: `${command.name}.ts`,
  });
  return { bot, calls: () => calls };
}

const banCommand: CommandDefinition = {
  name: "ban",
  description: "permission gated",
  guildOnly: true,
  permissions: ["BanMembers"],
  run: () => "banned",
};

interface SlashOptions {
  memberPermissions?: { toArray?: () => string[] } | null;
  member?: { permissions?: { toArray?: () => string[] } };
}

function slashInteraction(options: SlashOptions = {}): unknown {
  return {
    isChatInputCommand: () => true,
    commandName: "ban",
    user: { id: "1" },
    guildId: "2",
    options: { data: [] },
    ...options,
    reply: async () => undefined,
  };
}

describe("interaction permission source", () => {
  it("runs a gated slash command from memberPermissions when the member is uncached", async () => {
    // A raw (uncached) API member carries `permissions` as a string bitfield
    // without toArray(); memberPermissions is the only usable source.
    const { bot, calls } = makeBot(banCommand);
    const result = await bot.handleInteraction(
      slashInteraction({
        member: { permissions: "4" as unknown as { toArray?: () => string[] } },
        memberPermissions: { toArray: () => ["BanMembers"] },
      }),
    );
    expect(result.ok).toBe(true);
    expect(calls()).toBe(1);
  });

  it("denies a gated slash command when channel overwrites remove the permission", async () => {
    // member.permissions is guild-wide; memberPermissions is channel-scoped.
    // The channel-scoped set is authoritative.
    const { bot, calls } = makeBot(banCommand);
    const result = await bot.handleInteraction(
      slashInteraction({
        member: { permissions: { toArray: () => ["BanMembers"] } },
        memberPermissions: { toArray: () => [] },
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Missing permission/);
    expect(calls()).toBe(0);
  });

  it("falls back to member.permissions when memberPermissions is absent", async () => {
    const { bot, calls } = makeBot(banCommand);
    const result = await bot.handleInteraction(
      slashInteraction({ member: { permissions: { toArray: () => ["BanMembers"] } } }),
    );
    expect(result.ok).toBe(true);
    expect(calls()).toBe(1);
  });

  it("falls back to member.permissions when memberPermissions is null (DM-shaped payload)", async () => {
    const { bot, calls } = makeBot({ ...banCommand, guildOnly: false });
    const result = await bot.handleInteraction(
      slashInteraction({
        memberPermissions: null,
        member: { permissions: { toArray: () => ["BanMembers"] } },
      }),
    );
    expect(result.ok).toBe(true);
    expect(calls()).toBe(1);
  });

  it("fails closed when memberPermissions.toArray throws", async () => {
    const { bot, calls } = makeBot(banCommand);
    const result = await bot.handleInteraction(
      slashInteraction({
        memberPermissions: {
          toArray: () => {
            throw new Error("hostile mock");
          },
        },
      }),
    );
    expect(result.ok).toBe(false);
    expect(calls()).toBe(0);
  });

  it("ignores non-string permission entries", async () => {
    const { bot, calls } = makeBot(banCommand);
    const result = await bot.handleInteraction(
      slashInteraction({
        memberPermissions: { toArray: () => [123, null, "BanMembers"] as unknown as string[] },
      }),
    );
    expect(result.ok).toBe(true);
    expect(calls()).toBe(1);
  });

  it("gates autocomplete handlers by memberPermissions too", async () => {
    const bot = new SparkBot({
      commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")),
      autoRegister: false,
    });
    bot.commands.register({ definition: banCommand, path: "ban.ts" });
    let calls = 0;
    bot.interactions.onAutocomplete({
      command: "ban",
      run: () => {
        calls += 1;
        return [];
      },
    });
    const responses: unknown[] = [];
    const result = await bot.handleInteraction({
      isAutocomplete: () => true,
      commandName: "ban",
      user: { id: "1" },
      guildId: "2",
      member: { permissions: "4" },
      memberPermissions: { toArray: () => [] },
      options: { getFocused: () => "x" },
      respond: (choices: unknown[]) => {
        responses.push(choices);
      },
    });
    expect(result.ok).toBe(false);
    expect(calls).toBe(0);
    expect(responses).toEqual([[]]);
  });

  it("keeps using member.permissions for prefix messages", async () => {
    const { bot, calls } = makeBot(banCommand);
    const result = await bot.handleMessage({
      author: { bot: false, id: "1" },
      content: "!ban",
      guildId: "2",
      member: { permissions: { toArray: () => ["BanMembers"] } },
    });
    expect(result.ok).toBe(true);
    expect(calls()).toBe(1);
  });

  it("denies a prefix command when the channel overwrite removes the permission", async () => {
    // member.permissions is guild-wide: the channel-scoped set is authoritative
    // for a real message, exactly like interaction.memberPermissions is for slash.
    const { bot, calls } = makeBot(banCommand);
    const result = await bot.handleMessage({
      author: { bot: false, id: "1" },
      content: "!ban",
      guildId: "2",
      member: { permissions: { toArray: () => ["BanMembers"] } },
      channel: { permissionsFor: () => ({ toArray: () => [] }) },
    });
    expect(result.ok).toBe(false);
    expect(result.reason).toMatch(/Missing permission/);
    expect(calls()).toBe(0);
  });

  it("grants a prefix command when only the channel overwrite grants the permission", async () => {
    const { bot, calls } = makeBot(banCommand);
    const result = await bot.handleMessage({
      author: { bot: false, id: "1" },
      content: "!ban",
      guildId: "2",
      member: { permissions: { toArray: () => [] } },
      channel: { permissionsFor: () => ({ toArray: () => ["BanMembers"] }) },
    });
    expect(result.ok).toBe(true);
    expect(calls()).toBe(1);
  });

  it("falls back to member.permissions when permissionsFor throws or returns null", async () => {
    const { bot, calls } = makeBot(banCommand);
    const message = {
      author: { bot: false, id: "1" },
      content: "!ban",
      guildId: "2",
      member: { permissions: { toArray: () => ["BanMembers"] } },
    };
    const throwing = await bot.handleMessage({
      ...message,
      channel: {
        permissionsFor: () => {
          throw new Error("uncached member");
        },
      },
    });
    expect(throwing.ok).toBe(true);
    const nullish = await bot.handleMessage({
      ...message,
      channel: { permissionsFor: () => null },
    });
    expect(nullish.ok).toBe(true);
    expect(calls()).toBe(2);
  });
});
