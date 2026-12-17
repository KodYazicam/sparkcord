import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import { CommandRegistry } from "../src/handlers/registry.js";
import { toSlashPayload, validateDefinition } from "../src/index.js";

const base = { description: "does things", run: () => "ok" };

function issues(definition: Record<string, unknown>): string[] {
  return validateDefinition(definition as never, "cmd.js").map((issue) => issue.message);
}

describe("Unicode command names", () => {
  it("accepts the same name set Discord documents", () => {
    // Turkish, Russian, Devanagari (combining marks), Thai, ASCII, and U+02BC.
    for (const name of ["yardım", "помощь", "नमस्ते", "ทดสอบ", "ping", "a-b_c", "modʼerator"]) {
      expect(issues({ ...base, name }), name).toEqual([]);
    }
  });

  it("still requires the lowercase form and a valid character set", () => {
    for (const name of ["Yardım", "yardım!", "x".repeat(33), "with space"]) {
      expect(issues({ ...base, name }).join(" "), name).toContain("Discord name");
    }
  });

  it("sends the name to Discord unchanged", () => {
    expect(toSlashPayload({ name: "yardım", description: "yardım eder", run: () => "ok" })).toMatchObject({
      name: "yardım",
    });
  });

  it("registers and resolves through the registry", () => {
    const registry = new CommandRegistry();
    registry.register({
      definition: { name: "yardım", description: "d", run: () => "ok" },
      path: "cmd.js",
    });
    expect(registry.resolve("yardım")?.definition.name).toBe("yardım");
  });

  it("keeps aliases ASCII-only", () => {
    expect(issues({ ...base, name: "ping", aliases: ["yardım"] }).join(" ")).toContain("[a-z0-9_-]");
  });

  it("registers a unicode-named slash command loaded from a file", async () => {
    const root = mkdtempSync(join(tmpdir(), "sparkcord-unicode-"));
    const dir = join(root, "commands");
    try {
      mkdirSync(dir);
      writeFileSync(
        join(dir, "yardim.js"),
        'export default { name: "yardım", description: "yardım eder", run: () => "ok" };\n',
      );
      const bot = new SparkBot({ commandsDir: dir });
      await bot.load();
      // slashPayload() validates before building: a rejected name would leave
      // this list empty and the command unregistered without a visible error.
      expect(bot.slashPayload()).toMatchObject([{ name: "yardım" }]);
      const result = await bot.invoke("yardım", {
        userId: "u1",
        inGuild: false,
        memberPermissions: new Set<string>(),
        raw: {},
        kind: "prefix",
        args: [],
      });
      expect(result).toMatchObject({ ok: true, value: "ok" });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
