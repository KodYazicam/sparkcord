import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateDir } from "../src/cli.js";
import { validateCommands } from "../src/validate.js";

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
