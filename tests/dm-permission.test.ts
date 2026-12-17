import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import { toSlashPayload } from "../src/utils/slash.js";
import type { CommandDefinition } from "../src/types.js";

const guildOnly: CommandDefinition = {
  name: "ban",
  description: "Ban a member",
  kind: "slash",
  guildOnly: true,
  run: () => "ok",
};

describe("guild-only slash registration", () => {
  it("sets dm_permission false so Discord hides the command in DMs", () => {
    expect(toSlashPayload(guildOnly).dm_permission).toBe(false);
  });

  it("omits dm_permission for commands that work in DMs", () => {
    expect(toSlashPayload({ ...guildOnly, guildOnly: false })).not.toHaveProperty("dm_permission");
    expect(toSlashPayload({ ...guildOnly, guildOnly: undefined })).not.toHaveProperty("dm_permission");
  });

  it("hides permission-gated commands from DMs too", () => {
    // checkCommandAccess denies a permission-gated command outside a guild
    // (guild permissions do not exist in DMs), so the picker must not offer it.
    const gated = { ...guildOnly, guildOnly: false, permissions: ["BanMembers"] };
    expect(toSlashPayload(gated).dm_permission).toBe(false);
    expect(toSlashPayload({ ...gated, guildOnly: true }).dm_permission).toBe(false);
  });

  it("keeps Discord's DM default when the permissions list is empty", () => {
    expect(toSlashPayload({ ...guildOnly, guildOnly: false, permissions: [] })).not.toHaveProperty(
      "dm_permission",
    );
  });

  it("hides bot-permission-gated commands from DMs too", () => {
    // checkCommandAccess denies a botPermissions-gated command outside a guild
    // exactly like a member-permission gate: guild permissions do not exist in
    // DMs, so the picker must not offer it there either.
    const gated = { ...guildOnly, guildOnly: false, botPermissions: ["BanMembers"] };
    expect(toSlashPayload(gated).dm_permission).toBe(false);
    expect(toSlashPayload({ ...gated, guildOnly: true }).dm_permission).toBe(false);
  });

  it("hides a bot-permission-gated context menu from DMs", () => {
    const payload = toSlashPayload({
      ...guildOnly,
      type: "user",
      guildOnly: false,
      botPermissions: ["ManageMessages"],
    });
    expect(payload.type).toBe(2);
    expect(payload.dm_permission).toBe(false);
  });

  it("keeps Discord's DM default when the bot permissions list is empty", () => {
    expect(
      toSlashPayload({ ...guildOnly, guildOnly: false, botPermissions: [] }),
    ).not.toHaveProperty("dm_permission");
  });

  it("rejects a malformed bot permissions field while building the payload", () => {
    // Same contract as `permissions`: the payload builder normalises the field
    // instead of silently registering a command whose gate cannot be checked.
    expect(() =>
      toSlashPayload({ ...guildOnly, botPermissions: "BanMembers" as never }),
    ).toThrow(/Invalid botPermissions/);
  });

  it("keeps the flag when SparkBot builds the registration payload", () => {
    const bot = new SparkBot({ commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")), autoRegister: false });
    bot.commands.register({ definition: guildOnly, path: "ban.ts" });
    const [payload] = bot.slashPayload();
    expect(payload.dm_permission).toBe(false);
  });

  it("keeps the flag for a bot-permission gate in SparkBot's payload", () => {
    const bot = new SparkBot({ commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")), autoRegister: false });
    bot.commands.register({
      definition: { ...guildOnly, guildOnly: false, botPermissions: ["BanMembers"] },
      path: "ban.ts",
    });
    const [payload] = bot.slashPayload();
    expect(payload.dm_permission).toBe(false);
  });
});
