import { describe, expect, it } from "vitest";
import { CommandRegistry } from "../src/handlers/registry.js";
import { defaultMemberPermissions } from "../src/utils/discord-permissions.js";
import { checkCommandAccess, hasAllPermissions, hasAnyPermission, hasPermission, isAdministrator } from "../src/utils/permissions.js";
import { toSlashPayload } from "../src/utils/slash.js";
import type { CommandDefinition } from "../src/types.js";

const command = (overrides: Partial<CommandDefinition> = {}): CommandDefinition => ({
  name: "ban",
  description: "Ban a member",
  run: () => "ok",
  ...overrides,
});

const ctx = { userId: "1", inGuild: true, memberPermissions: new Set(["BanMembers"]) };

describe("hasAnyPermission / hasAllPermissions", () => {
  const member = new Set(["SendMessages", "ManageMessages"]);
  const context = (memberPermissions: Set<string>, inGuild = true) => ({ inGuild, memberPermissions });

  it("requires one for any and every one for all", () => {
    expect(hasAnyPermission(context(member), ["BanMembers", "ManageMessages"])).toBe(true);
    expect(hasAnyPermission(context(member), ["BanMembers", "KickMembers"])).toBe(false);
    expect(hasAllPermissions(context(member), ["SendMessages", "ManageMessages"])).toBe(true);
    expect(hasAllPermissions(context(member), ["SendMessages", "BanMembers"])).toBe(false);
  });

  it("keeps Administrator implying every named permission", () => {
    const admin = context(new Set(["Administrator"]));
    expect(hasAnyPermission(admin, ["BanMembers"])).toBe(true);
    expect(hasAllPermissions(admin, ["BanMembers", "ManageGuild"])).toBe(true);
  });

  it("treats an empty list as false for any and true for all", () => {
    expect(hasAnyPermission(context(member), [])).toBe(false);
    expect(hasAllPermissions(context(member), [])).toBe(true);
  });

  it("fails closed outside a guild", () => {
    expect(hasAnyPermission(context(member, false), ["SendMessages"])).toBe(false);
    expect(hasAllPermissions(context(member, false), ["SendMessages"])).toBe(false);
  });

  it("ignores non-string entries from an untyped caller", () => {
    const junk = ["ManageMessages", 7, null] as unknown as string[];
    expect(hasAnyPermission(context(member), junk)).toBe(true);
    expect(hasAllPermissions(context(member), junk)).toBe(true);
    const onlyJunk = [7, null] as unknown as string[];
    expect(hasAnyPermission(context(member), onlyJunk)).toBe(false);
    expect(hasAllPermissions(context(member), onlyJunk)).toBe(true);
  });

  it("fails closed when the permission list is not an array", () => {
    // "ManageMessages" is a string, not a list: normalising it to [] used to
    // make hasAllPermissions() return true without checking anything.
    for (const malformed of ["ManageMessages", null, 7, new Set(["ManageMessages"])]) {
      const value = malformed as unknown as string[];
      expect(hasAnyPermission(context(member), value)).toBe(false);
      expect(hasAllPermissions(context(member), value)).toBe(false);
    }
  });
});

describe("malformed member permission set", () => {
  it("fails closed instead of throwing when the set is not iterable", () => {
    // Downstream code builds these sets by hand: a raw number, a plain object
    // or a boolean used to crash isAdministrator()/hasPermission() with
    // "permissions is not iterable" instead of denying the check.
    for (const malformed of [5, {}, true]) {
      const value = malformed as unknown as Set<string>;
      expect(isAdministrator(value)).toBe(false);
      expect(hasPermission({ inGuild: true, memberPermissions: value }, "BanMembers")).toBe(false);
      expect(hasAnyPermission({ inGuild: true, memberPermissions: value }, ["BanMembers"])).toBe(false);
      expect(hasAllPermissions({ inGuild: true, memberPermissions: value }, ["BanMembers"])).toBe(false);
    }
    // A bare string is not a set of names: iterating it would compare single
    // characters, so "Administrator" must not grant anything either.
    const text = "Administrator" as unknown as Set<string>;
    expect(isAdministrator(text)).toBe(false);
    expect(hasPermission({ inGuild: true, memberPermissions: text }, "BanMembers")).toBe(false);
  });

  it("still accepts arrays and other iterables of names", () => {
    const asArray = ["Administrator"] as unknown as Set<string>;
    expect(isAdministrator(asArray)).toBe(true);
    expect(
      hasPermission({ inGuild: true, memberPermissions: new Set(["BanMembers"]) }, "BanMembers"),
    ).toBe(true);
  });
});

describe("malformed permissions field", () => {
  it("rejects a string at registration instead of disabling the gate", () => {
    const registry = new CommandRegistry();
    const bad = { ...command(), permissions: "BanMembers" } as unknown as CommandDefinition;
    expect(() => registry.register({ definition: bad, path: "ban.ts" })).toThrow(
      /Invalid permissions for ban/,
    );
    expect(registry.all()).toHaveLength(0);
  });

  it("rejects a Set, a bitfield and a non-string entry", () => {
    const registry = new CommandRegistry();
    for (const permissions of [new Set(["BanMembers"]), 8, [7]]) {
      const bad = { ...command(), permissions } as unknown as CommandDefinition;
      expect(() => registry.register({ definition: bad, path: "ban.ts" })).toThrow(
        /Invalid permissions/,
      );
    }
    expect(registry.all()).toHaveLength(0);
  });

  it("denies instead of throwing in the runtime access check", () => {
    for (const permissions of ["BanMembers", new Set(["BanMembers"]), 8]) {
      const bad = { ...command(), permissions } as unknown as CommandDefinition;
      expect(checkCommandAccess(bad, ctx)).toBe(
        "This command has an invalid permission configuration.",
      );
    }
  });

  it("throws while building the slash payload rather than registering public", () => {
    const bad = { ...command(), permissions: new Set(["BanMembers"]) } as unknown as CommandDefinition;
    expect(() => toSlashPayload(bad)).toThrow(/Invalid permissions/);
    expect(() => defaultMemberPermissions(bad)).toThrow(/Invalid permissions/);
  });

  it("keeps a valid array gated", () => {
    const good = command({ permissions: ["BanMembers"] });
    expect(defaultMemberPermissions(good)).toBe("4");
    expect(toSlashPayload(good).dm_permission).toBe(false);
    expect(checkCommandAccess(good, ctx)).toBeNull();
    expect(checkCommandAccess(good, { ...ctx, memberPermissions: new Set() })).toMatch(
      /Missing permission: BanMembers/,
    );
  });
});

describe("malformed permission context", () => {
  it("fails closed instead of throwing when the context is not an object", () => {
    for (const malformed of [null, undefined, 7, "guild"]) {
      const value = malformed as never;
      expect(hasPermission(value, "BanMembers")).toBe(false);
      expect(hasAnyPermission(value, ["BanMembers"])).toBe(false);
      expect(hasAllPermissions(value, ["BanMembers"])).toBe(false);
      // Even the vacuous empty list must not pass a malformed context.
      expect(hasAllPermissions(value, [])).toBe(false);
      // A public command has no gate to trip over a missing context...
      expect(checkCommandAccess(command(), value)).toBeNull();
      // ...but a guild-only one still denies.
      expect(checkCommandAccess(command({ guildOnly: true }), value)).toMatch(/server/);
    }
  });

  it("denies instead of throwing when the command is not an object", () => {
    for (const malformed of [null, undefined, 7, "ban"]) {
      expect(checkCommandAccess(malformed as never, ctx)).toBe(
        "This command has an invalid permission configuration.",
      );
    }
  });
});
