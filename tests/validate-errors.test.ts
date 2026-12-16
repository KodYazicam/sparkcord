import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateDir } from "../src/cli.js";
import { validateCommands, validateDefinition } from "../src/validate.js";
import type { CommandDefinition } from "../src/types.js";

function tempCommandsDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sparkcord-validate-error-"));
  writeFileSync(join(dir, "ping.js"), "export default {};\n");
  return dir;
}

describe("validate module errors", () => {
  it("reports any thrown value instead of crashing on a nullish one", async () => {
    const cases: Array<{ thrown: unknown; message: string }> = [
      { thrown: null, message: "null" },
      { thrown: undefined, message: "undefined" },
      { thrown: "", message: "unknown error" },
      { thrown: "boom", message: "boom" },
      { thrown: Symbol("boom"), message: "Symbol(boom)" },
      { thrown: Object.create(null), message: "unknown error" },
      { thrown: new Error("boom"), message: "boom" },
    ];
    for (const [index, { thrown, message }] of cases.entries()) {
      const { issues, commands } = await validateCommands(tempCommandsDir(), async () => {
        throw thrown;
      });
      expect(commands, `case ${index}`).toBe(0);
      expect(issues, `case ${index}`).toHaveLength(1);
      expect(issues[0]?.message, `case ${index}`).toBe(message);
    }
  });

  it("keeps the validate CLI alive when a real module throws null", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sparkcord-validate-throw-"));
    writeFileSync(join(dir, "boom.js"), "throw null;\n");
    await expect(validateDir(dir, dir)).resolves.toBe(1);
  });

  it("reports a load failure and still validates the other command modules", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sparkcord-validate-continue-"));
    writeFileSync(join(dir, "boom.js"), "throw null;\n");
    writeFileSync(
      join(dir, "bad-name.js"),
      'export default { name: "Bad Name", description: "", run() {} };\n',
    );

    const { issues, commands } = await validateCommands(dir);

    expect(commands).toBe(1);
    expect(issues.some((issue) => issue.path.endsWith("boom.js") && issue.message === "null")).toBe(true);
    expect(
      issues.some((issue) => issue.path.endsWith("bad-name.js") && /name must be/.test(issue.message)),
    ).toBe(true);
  });
});

describe("validate aliases", () => {
  const base: CommandDefinition = { name: "ping", description: "Pong", run: () => 1 };
  const messages = (aliases: unknown): string[] =>
    validateDefinition({ ...base, aliases } as never, "ping.js").map((issue) => issue.message);

  it("rejects an alias that repeats the command name", () => {
    expect(messages(["ping"])).toContain(
      'alias "ping" repeats the command name; the registry rejects it as a duplicate',
    );
    // Case-insensitive, exactly like the registry's Map key.
    expect(messages(["PING"])).toEqual([
      'alias "PING" must be a lowercase name of 1-32 chars [a-z0-9_-]',
    ]);
  });

  it("rejects duplicate aliases", () => {
    expect(messages(["p", "p"])).toContain(
      'alias "p" is duplicated; aliases are matched case-insensitively',
    );
  });

  it("accepts distinct aliases", () => {
    expect(messages(["p", "ping2"])).toEqual([]);
  });

  it("reports every repetition after the first", () => {
    const issues = messages(["x", "x", "x"]);
    expect(issues).toHaveLength(2);
    for (const message of issues) expect(message).toContain("duplicated");
  });
});
