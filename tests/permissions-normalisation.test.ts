import { describe, expect, it } from "vitest";
import { CommandRegistry } from "../src/handlers/registry.js";
import { defaultMemberPermissions } from "../src/utils/discord-permissions.js";
import { checkCommandAccess } from "../src/utils/permissions.js";
import { toSlashPayload } from "../src/utils/slash.js";
import type { CommandDefinition } from "../src/types.js";

const command = (overrides: Partial<CommandDefinition> = {}): CommandDefinition => ({
  name: "ban",
  description: "Ban a member",
  run: () => "ok",
  ...overrides,
});

const ctx = { userId: "1", inGuild: true, memberPermissions: new Set(["BanMembers"]) };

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
