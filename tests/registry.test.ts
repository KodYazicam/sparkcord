import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateDir } from "../src/cli.js";
import { CommandRegistry } from "../src/handlers/registry.js";
import { validateCommands } from "../src/validate.js";
import type { CommandDefinition } from "../src/types.js";

function command(
  overrides: Partial<CommandDefinition> & Pick<CommandDefinition, "name">,
): CommandDefinition {
  return { description: "test command", run: () => "ok", ...overrides };
}

describe("registry name/alias collisions", () => {
  it("rejects a command name that is already an alias and keeps the alias working", () => {
    const reg = new CommandRegistry();
    const ban = command({ name: "ban", aliases: ["b"] });
    reg.register({ definition: ban, path: "ban.ts" });

    expect(() => reg.register({ definition: command({ name: "b" }), path: "z-b.ts" })).toThrow(
      /Duplicate command: b \(already an alias of ban\)/,
    );
    expect(reg.resolve("b")?.definition).toBe(ban);
  });

  it("keeps rejecting an alias that is already a command name", () => {
    const reg = new CommandRegistry();
    reg.register({ definition: command({ name: "ping" }), path: "ping.ts" });

    expect(() =>
      reg.register({ definition: command({ name: "other", aliases: ["ping"] }), path: "other.ts" }),
    ).toThrow(/Duplicate alias: ping/);
  });

  it("does not register a command when one of its aliases collides", () => {
    const reg = new CommandRegistry();
    reg.register({ definition: command({ name: "a", aliases: ["x"] }), path: "a.ts" });

    expect(() =>
      reg.register({ definition: command({ name: "b", aliases: ["z", "x"] }), path: "b.ts" }),
    ).toThrow(/Duplicate alias: x/);
    expect(reg.resolve("b")).toBeUndefined();
    expect(reg.resolve("z")).toBeUndefined();
    expect(reg.resolve("a")).toBeDefined();
  });

  it("rejects duplicate aliases inside one definition without keeping the first", () => {
    const reg = new CommandRegistry();

    expect(() =>
      reg.register({ definition: command({ name: "dup", aliases: ["same", "same"] }), path: "dup.ts" }),
    ).toThrow(/Duplicate alias: same/);
    expect(reg.resolve("dup")).toBeUndefined();
    expect(reg.resolve("same")).toBeUndefined();
  });

  it("rejects a malformed aliases field with a clear error instead of a TypeError", () => {
    const reg = new CommandRegistry();
    const malformed = { ...command({ name: "oops" }), aliases: 42 } as unknown as CommandDefinition;

    expect(() => reg.register({ definition: malformed, path: "oops.ts" })).toThrow(/Invalid aliases/);
    expect(reg.resolve("oops")).toBeUndefined();
  });

  it("rejects a non-string command name with a clear error", () => {
    const reg = new CommandRegistry();
    const malformed = { ...command({ name: "oops" }), name: 42 } as unknown as CommandDefinition;

    expect(() => reg.register({ definition: malformed, path: "oops.ts" })).toThrow(/Invalid command name/);
    expect(reg.resolve("oops")).toBeUndefined();
  });

  it("rejects a non-string alias entry without registering the command", () => {
    const reg = new CommandRegistry();
    const malformed = { ...command({ name: "oops" }), aliases: [7] } as unknown as CommandDefinition;

    expect(() => reg.register({ definition: malformed, path: "oops.ts" })).toThrow(/Invalid alias/);
    expect(reg.resolve("oops")).toBeUndefined();
  });

  it("rejects a malformed options field with a clear error instead of a TypeError", () => {
    const reg = new CommandRegistry();
    const malformed = { ...command({ name: "oops" }), options: {} } as unknown as CommandDefinition;

    expect(() => reg.register({ definition: malformed, path: "oops.ts" })).toThrow(/Invalid options/);
    expect(reg.resolve("oops")).toBeUndefined();
  });

  it("rejects a non-object option entry without registering the command", () => {
    const reg = new CommandRegistry();
    const malformed = { ...command({ name: "oops" }), options: [null] } as unknown as CommandDefinition;

    expect(() => reg.register({ definition: malformed, path: "oops.ts" })).toThrow(/Invalid option/);
    expect(reg.resolve("oops")).toBeUndefined();
  });

  it("rejects a cooldown that is not a positive finite number", () => {
    const reg = new CommandRegistry();
    for (const cooldown of ["5", 0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
      const malformed = { ...command({ name: "oops" }), cooldown } as unknown as CommandDefinition;
      expect(() => reg.register({ definition: malformed, path: "oops.ts" })).toThrow(/Invalid cooldown/);
      expect(reg.resolve("oops")).toBeUndefined();
    }
  });

  it("rejects an unknown cooldown scope", () => {
    const reg = new CommandRegistry();
    const malformed = {
      ...command({ name: "oops" }),
      cooldown: 5,
      cooldownScope: "server",
    } as unknown as CommandDefinition;

    expect(() => reg.register({ definition: malformed, path: "oops.ts" })).toThrow(/Invalid cooldownScope/);
    expect(reg.resolve("oops")).toBeUndefined();
  });

  it("keeps a valid cooldown and scope registered", () => {
    const reg = new CommandRegistry();
    reg.register({ definition: command({ name: "slow", cooldown: 5, cooldownScope: "guild" }), path: "slow.ts" });

    expect(reg.resolve("slow")?.definition.cooldown).toBe(5);
    expect(reg.resolve("slow")?.definition.cooldownScope).toBe("guild");
  });
});

describe("registry definition flags", () => {
  it("rejects an unknown command kind without registering the command", () => {
    const reg = new CommandRegistry();
    for (const kind of ["banana", null, 7]) {
      const malformed = { ...command({ name: "oops" }), kind } as unknown as CommandDefinition;
      expect(() => reg.register({ definition: malformed, path: "oops.ts" })).toThrow(/Invalid kind/);
      expect(reg.resolve("oops")).toBeUndefined();
    }
  });

  it("rejects a non-boolean gate instead of routing it by truthiness", () => {
    for (const field of ["guildOnly", "ownerOnly", "nsfw"] as const) {
      const reg = new CommandRegistry();
      const malformed = { ...command({ name: "oops" }), [field]: "yes" } as unknown as CommandDefinition;
      expect(() => reg.register({ definition: malformed, path: "oops.ts" })).toThrow(
        new RegExp(`Invalid ${field}`),
      );
      expect(reg.resolve("oops")).toBeUndefined();
    }
  });

  it("keeps valid flags registered", () => {
    const reg = new CommandRegistry();
    reg.register({
      definition: command({ name: "ok", kind: "prefix", guildOnly: true, ownerOnly: false, nsfw: true }),
      path: "ok.ts",
    });

    expect(reg.resolve("ok")?.definition).toMatchObject({
      kind: "prefix",
      guildOnly: true,
      ownerOnly: false,
      nsfw: true,
    });
  });
});

describe("validate name/alias collisions", () => {
  it("reports a command name that shadows an earlier alias and fails the CLI", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sparkcord-alias-collision-"));
    writeFileSync(
      join(dir, "ban.js"),
      'export default { name: "ban", description: "ban", aliases: ["b"], run: () => "ok" };\n',
    );
    writeFileSync(
      join(dir, "z-b.js"),
      'export default { name: "b", description: "b", run: () => "ok" };\n',
    );

    const { issues, commands } = await validateCommands(dir);
    expect(commands).toBe(2);
    expect(issues.some((issue) => issue.message.includes("Duplicate command: b"))).toBe(true);
    expect(await validateDir(dir, dir)).toBe(1);
  });
});

describe("registry entry shape", () => {
  it("rejects a nullish entry with a clear error instead of a TypeError", () => {
    const reg = new CommandRegistry();

    expect(() => reg.register(null as never)).toThrow(/Invalid command name/);
    expect(() => reg.register({ definition: null, path: "x.ts" } as never)).toThrow(/Invalid command name/);
    expect(reg.all()).toEqual([]);
  });

  it("returns undefined for a non-string lookup instead of throwing", () => {
    const reg = new CommandRegistry();
    reg.register({ definition: command({ name: "ping" }), path: "ping.ts" });

    for (const malformed of [null, undefined, 7, {}, Symbol("ping")]) {
      expect(reg.resolve(malformed as never)).toBeUndefined();
      expect(reg.prefixable(malformed as never)).toBeUndefined();
    }
    expect(reg.resolve("ping")?.definition.name).toBe("ping");
  });

  it("rejects an entry without a run function at registration", () => {
    const reg = new CommandRegistry();

    expect(() =>
      reg.register({ definition: { name: "ping", description: "x" } as never, path: "ping.ts" }),
    ).toThrow(/Invalid run for ping: expected a function/);
    expect(reg.all()).toEqual([]);
  });
});
