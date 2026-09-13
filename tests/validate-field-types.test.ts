import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateCommands, validateDefinition } from "../src/validate.js";
import { validateDir } from "../src/cli.js";
import type { CommandDefinition } from "../src/types.js";

const ping: CommandDefinition = {
  name: "ping",
  description: "pong",
  run: () => "pong",
};

function messages(definition: unknown, path = "cmd.js"): string[] {
  return validateDefinition(definition as CommandDefinition, path).map((issue) => issue.message);
}

describe("validate command field types", () => {
  it("accepts a fully valid command", () => {
    expect(validateDefinition(ping, "ping.js")).toEqual([]);
  });

  it("rejects a non-string command name instead of testing its string coercion", () => {
    const numberName = messages({ ...ping, name: 42 });
    expect(numberName.some((m) => m.includes("name must be a string"))).toBe(true);

    const objectName = messages({ ...ping, name: { toString: () => "ping" } });
    expect(objectName.some((m) => m.includes("name must be a string"))).toBe(true);
  });

  it("rejects a non-string command description", () => {
    for (const description of [42, {}, [], true]) {
      const found = messages({ ...ping, description });
      expect(found.some((m) => m.includes("description must be a string")), JSON.stringify(description)).toBe(true);
    }
  });

  it("rejects a non-string option name", () => {
    const found = messages({ ...ping, options: [{ name: 42, description: "d" }] });
    expect(found.some((m) => m.includes("option 42") && m.includes("name must be a string"))).toBe(true);
  });

  it("rejects a non-string option description", () => {
    const found = messages({ ...ping, options: [{ name: "target", description: 42 }] });
    expect(found.some((m) => m.includes('option "target"') && m.includes("description must be a string"))).toBe(true);
  });

  it("keeps the existing string checks for valid types", () => {
    expect(messages({ ...ping, name: "Ping" }).some((m) => m.includes("name must be"))).toBe(true);
    expect(messages({ ...ping, description: "" }).some((m) => m.includes("description is required"))).toBe(true);
  });

  it("loads a real module with a numeric description and reports it", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sparkcord-field-types-"));
    writeFileSync(
      join(dir, "broken.js"),
      'export default { name: "broken", description: 42, run: () => "x" };\n',
    );
    const { issues, commands } = await validateCommands(dir);
    expect(commands).toBe(1);
    expect(issues.some((issue) => issue.message.includes("description must be a string"))).toBe(true);
  });

  it("reports values JSON cannot serialize instead of aborting the run", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;

    const bigName = messages({ ...ping, name: 10n });
    expect(bigName.some((m) => m.includes("name must be a string"))).toBe(true);

    const cyclicDescription = messages({ ...ping, description: cyclic });
    expect(cyclicDescription.some((m) => m.includes("description must be a string"))).toBe(true);
  });

  it("reports malformed option containers, permissions and run fields", () => {
    expect(messages({ ...ping, options: [null] }).some((m) => m.includes("not an object"))).toBe(true);
    expect(messages({ ...ping, permissions: "BanMembers" }).some((m) => m.includes("permissions must be an array"))).toBe(true);
    expect(messages({ ...ping, run: undefined }).some((m) => m.includes("run must be a function"))).toBe(true);
  });

  it("reports a non-object command definition instead of reading its fields", () => {
    for (const definition of [null, undefined, 42, "ping"]) {
      expect(messages(definition), JSON.stringify(definition)).toEqual(["module must export a command object"]);
    }
  });

  it("rejects a non-boolean ownerOnly flag", () => {
    expect(messages({ ...ping, ownerOnly: "yes" }).some((m) => m.includes("ownerOnly must be a boolean"))).toBe(true);
  });

  it("reports malformed choice lists and choice entries", () => {
    const withChoices = (choices: unknown) =>
      messages({ ...ping, options: [{ name: "target", description: "d", choices }] });

    expect(withChoices("nope").some((m) => m.includes("choices must be an array"))).toBe(true);
    expect(withChoices([{ value: "a" }]).some((m) => m.includes("choice without a name"))).toBe(true);
    expect(withChoices([{ name: "x".repeat(101), value: "a" }]).some((m) => m.includes("choice name of 101 chars"))).toBe(
      true,
    );
    expect(withChoices([{ name: "a", value: true }]).some((m) => m.includes("choice value that is not a string or number"))).toBe(
      true,
    );
  });

  it("contains a crash while validating one module and keeps going", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sparkcord-validate-contain-"));
    writeFileSync(
      join(dir, "hostile.js"),
      [
        "const options = new Proxy([], { get(target, key) { if (key === 'length') throw new Error('boom'); return target[key]; } });",
        'export default { name: "hostile", description: "hostile", options, run: () => 1 };',
        "",
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "ok.js"),
      'export default { name: "ok", description: "ok", run: () => 1 };\n',
    );

    const { issues, commands } = await validateCommands(dir);
    expect(commands).toBe(2);
    expect(issues.some((issue) => issue.path.endsWith("hostile.js") && issue.message.includes("could not validate command: boom"))).toBe(true);
    expect(issues.some((issue) => issue.path.endsWith("ok.js"))).toBe(false);
  });

  it("the validate CLI exits 1 for a numeric description and 0 for a valid one", async () => {
    const bad = mkdtempSync(join(tmpdir(), "sparkcord-cli-field-bad-"));
    writeFileSync(
      join(bad, "broken.js"),
      'export default { name: "broken", description: 42, run: () => 1 };\n',
    );
    expect(await validateDir(bad, bad)).toBe(1);

    const good = mkdtempSync(join(tmpdir(), "sparkcord-cli-field-good-"));
    writeFileSync(
      join(good, "ok.js"),
      'export default { name: "ping", description: "pong", run: () => "pong" };\n',
    );
    expect(await validateDir(good, good)).toBe(0);
  });
});
