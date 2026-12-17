import { describe, expect, it } from "vitest";
import { toSlashPayload } from "../src/utils/slash.js";
import { validateDefinition } from "../src/validate.js";
import type { CommandDefinition } from "../src/types.js";

const base: CommandDefinition = {
  name: "ping",
  description: "Pong with latency.",
  run: () => "pong",
};

const messages = (command: CommandDefinition): string[] =>
  validateDefinition(command, "ping.js").map((issue) => issue.message);

describe("command contexts and integration types", () => {
  it("maps readable contexts to Discord's numeric values in declared order", () => {
    expect(toSlashPayload({ ...base, contexts: ["guild", "botDm", "privateChannel"] })).toMatchObject({
      contexts: [0, 1, 2],
    });
    expect(toSlashPayload({ ...base, contexts: ["privateChannel", "guild"] })).toMatchObject({
      contexts: [2, 0],
    });
  });

  it("maps integration types to Discord's numeric values", () => {
    expect(toSlashPayload({ ...base, integrationTypes: ["guildInstall"] })).toMatchObject({
      integration_types: [0],
    });
    expect(toSlashPayload({ ...base, integrationTypes: ["userInstall"] })).toMatchObject({
      integration_types: [1],
    });
    expect(toSlashPayload({ ...base, integrationTypes: ["guildInstall", "userInstall"] })).toMatchObject({
      integration_types: [0, 1],
    });
  });

  it("sends no field when the value is absent, empty or entirely unknown", () => {
    expect(toSlashPayload(base)).not.toHaveProperty("contexts");
    expect(toSlashPayload(base)).not.toHaveProperty("integration_types");
    expect(toSlashPayload({ ...base, contexts: [] })).not.toHaveProperty("contexts");
    expect(toSlashPayload({ ...base, contexts: "guild" as never })).not.toHaveProperty("contexts");
    // Untyped .js modules can carry anything: unknown entries are dropped and
    // duplicates collapse instead of reaching commands.set().
    expect(toSlashPayload({ ...base, contexts: ["guild", "nope", "guild"] as never })).toMatchObject({
      contexts: [0],
    });
    expect(toSlashPayload({ ...base, integrationTypes: [1, null] as never })).not.toHaveProperty(
      "integration_types",
    );
  });

  it("replaces the derived dm_permission once contexts are declared", () => {
    const guildOnly = toSlashPayload({
      ...base,
      guildOnly: true,
      contexts: ["guild", "botDm"],
    });
    expect(guildOnly.dm_permission).toBeUndefined();
    expect(guildOnly.contexts).toEqual([0, 1]);

    const gated = toSlashPayload({
      ...base,
      permissions: ["BanMembers"],
      contexts: ["guild"],
    });
    expect(gated.dm_permission).toBeUndefined();
    expect(gated.default_member_permissions).toBe("4");
    expect(gated.contexts).toEqual([0]);
  });

  it("keeps deriving dm_permission when contexts are not declared", () => {
    expect(toSlashPayload({ ...base, guildOnly: true })).toMatchObject({ dm_permission: false });
    expect(toSlashPayload({ ...base, permissions: ["BanMembers"] })).toMatchObject({
      dm_permission: false,
      default_member_permissions: "4",
    });
    expect(toSlashPayload(base)).not.toHaveProperty("dm_permission");
  });

  it("applies to context menu commands too", () => {
    expect(
      toSlashPayload({
        name: "Ban User",
        type: "user",
        contexts: ["guild"],
        integrationTypes: ["userInstall"],
        run: () => undefined,
      }),
    ).toMatchObject({ type: 2, contexts: [0], integration_types: [1] });
  });

  it("validates the context list", () => {
    expect(messages({ ...base, contexts: ["guild"] })).toEqual([]);
    expect(messages({ ...base, contexts: ["guild", "botDm", "privateChannel"] })).toEqual([]);
    expect(messages({ ...base, contexts: "guild" } as never)).toContain(
      'contexts must be an array of "guild", "botDm" or "privateChannel"',
    );
    expect(messages({ ...base, contexts: [] })).toContain(
      "contexts must list at least one context; Discord rejects an empty array",
    );
    expect(messages({ ...base, contexts: ["guild", "guild"] })).toContain('context "guild" is duplicated');
    expect(messages({ ...base, contexts: ["guild", "nope"] } as never)).toContain(
      "unknown context \"nope\" (allowed: guild, botDm, privateChannel)",
    );
  });

  it("validates the integration type list", () => {
    expect(messages({ ...base, integrationTypes: ["userInstall"] })).toEqual([]);
    expect(messages({ ...base, integrationTypes: "userInstall" } as never)).toContain(
      'integrationTypes must be an array of "guildInstall" or "userInstall"',
    );
    expect(messages({ ...base, integrationTypes: [] })).toContain(
      "integrationTypes must list at least one type; Discord rejects an empty array",
    );
    expect(messages({ ...base, integrationTypes: ["userInstall", "userInstall"] })).toContain(
      'integration type "userInstall" is duplicated',
    );
    expect(messages({ ...base, integrationTypes: ["nope"] } as never)).toContain(
      "unknown integration type \"nope\" (allowed: guildInstall, userInstall)",
    );
  });

  it("rejects a DM context a guild-only gate would always deny", () => {
    const expected =
      'contexts "botDm" include a DM context but guildOnly is true; the command would always be denied there';
    expect(messages({ ...base, guildOnly: true, contexts: ["guild", "botDm"] })).toContain(expected);
    expect(messages({ ...base, guildOnly: true, contexts: ["guild"] })).toEqual([]);
    expect(messages({ ...base, guildOnly: false, contexts: ["botDm"] })).toEqual([]);
    // A context menu command runs through the same gate.
    expect(
      messages({ name: "Ban User", type: "user", guildOnly: true, contexts: ["privateChannel"], run: () => undefined }),
    ).toContain(
      'contexts "privateChannel" include a DM context but guildOnly is true; the command would always be denied there',
    );
  });

  it("rejects a DM context next to a guild-only permission gate", () => {
    const expected =
      'contexts "botDm", "privateChannel" include a DM context but permissions are guild-only; the command would always be denied there';
    expect(messages({ ...base, permissions: ["ManageGuild"], contexts: ["guild", "botDm", "privateChannel"] })).toContain(
      expected,
    );
    // No permissions (or an empty list) leaves the DM context usable.
    expect(messages({ ...base, permissions: [], contexts: ["botDm"] })).toEqual([]);
    expect(messages({ ...base, contexts: ["botDm"] })).toEqual([]);
  });
});
