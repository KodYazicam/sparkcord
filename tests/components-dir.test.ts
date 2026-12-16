import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SparkBot } from "../src/client.js";
import { loadInteractionHandlers } from "../src/loaders/files.js";

const moduleDir = (): string => mkdtempSync(join(tmpdir(), "sparkcord-handlers-"));

function writeModule(dir: string, name: string, source: string): string {
  const file = join(dir, name);
  writeFileSync(file, source);
  return file;
}

describe("loadInteractionHandlers", () => {
  it("loads component and autocomplete handlers with their file paths", async () => {
    const dir = moduleDir();
    const component = writeModule(
      dir,
      "ticket.js",
      'export default { customId: "ticket", run: () => "opened" };\n',
    );
    const autocomplete = writeModule(
      dir,
      "ban.js",
      'export default { command: "ban", run: () => [{ name: "a", value: "a" }] };\n',
    );

    const loaded = await loadInteractionHandlers(dir);
    // Modules come back sorted by path: ban.js before ticket.js.
    expect(loaded).toEqual([
      { kind: "autocomplete", handler: { command: "ban", run: expect.any(Function) }, path: autocomplete },
      { kind: "component", handler: { customId: "ticket", run: expect.any(Function) }, path: component },
    ]);
  });

  it("accepts component and autocomplete named exports", async () => {
    const dir = moduleDir();
    writeModule(dir, "button.js", 'export const component = { customId: "buy", run: () => 1 };\n');
    writeModule(dir, "search.js", 'export const autocomplete = { command: "search", run: () => [] };\n');

    const loaded = await loadInteractionHandlers(dir);
    expect(loaded.map((entry) => entry.kind)).toEqual(["component", "autocomplete"]);
  });

  it("rejects a module that sets both customId and command", async () => {
    const dir = moduleDir();
    writeModule(dir, "both.js", 'export default { customId: "a", command: "b", run: () => 1 };\n');
    await expect(loadInteractionHandlers(dir)).rejects.toThrow(/exactly one of customId/);
  });

  it("rejects a module that sets neither customId nor command", async () => {
    const dir = moduleDir();
    writeModule(dir, "neither.js", 'export default { run: () => 1 };\n');
    await expect(loadInteractionHandlers(dir)).rejects.toThrow(/exactly one of customId/);
  });

  it("rejects a non-string customId, a non-string command, and a missing run", async () => {
    const numeric = moduleDir();
    writeModule(numeric, "numeric.js", 'export default { customId: 123, run: () => 1 };\n');
    await expect(loadInteractionHandlers(numeric)).rejects.toThrow(/customId must be a non-empty string/);

    const empty = moduleDir();
    writeModule(empty, "empty.js", 'export default { command: "", run: () => 1 };\n');
    await expect(loadInteractionHandlers(empty)).rejects.toThrow(/command must be a non-empty string/);

    const noRun = moduleDir();
    writeModule(noRun, "no-run.js", 'export default { customId: "x" };\n');
    await expect(loadInteractionHandlers(noRun)).rejects.toThrow(/need a run function/);
  });

  it("collects failing modules through onError and keeps loading the rest", async () => {
    const dir = moduleDir();
    writeModule(dir, "good.js", 'export default { customId: "good", run: () => 1 };\n');
    writeModule(dir, "broken.js", 'export default { customId: "broken" };\n');
    const failures: Array<{ file: string; error: unknown }> = [];

    const loaded = await loadInteractionHandlers(dir, undefined, (file, error) =>
      failures.push({ file, error }),
    );
    expect(loaded.map((entry) => entry.path)).toEqual([join(dir, "good.js")]);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.file).toBe(join(dir, "broken.js"));
    expect((failures[0]?.error as Error).message).toMatch(/need a run function/);
  });
});

describe("SparkBot componentsDir", () => {
  function makeBot(componentsDir?: string): SparkBot {
    return new SparkBot({
      commandsDir: mkdtempSync(join(tmpdir(), "sparkcord-")),
      componentsDir,
      autoRegister: false,
    });
  }

  it("registers component and autocomplete handlers from the directory", async () => {
    const dir = moduleDir();
    writeModule(dir, "ticket.js", 'export default { customId: "ticket", run: () => "opened" };\n');
    writeModule(dir, "ban.js", 'export default { command: "ban", run: () => [] };\n');
    const bot = makeBot(dir);
    await bot.load();

    const result = await bot.handleInteraction({
      isButton: () => true,
      customId: "ticket_open_42",
    });
    expect(result).toEqual({ ok: true, value: "opened" });
    expect(bot.interactions.components.has("ticket")).toBe(true);
    expect(bot.interactions.autocomplete.has("ban")).toBe(true);
  });

  it("rejects a componentsDir that is missing or a file", async () => {
    const missing = makeBot(join(tmpdir(), "sparkcord-missing-components"));
    await expect(missing.load()).rejects.toThrow(/componentsDir is not a directory/);

    const dir = moduleDir();
    const file = writeModule(dir, "file.js", "");
    await expect(makeBot(file).load()).rejects.toThrow(/componentsDir is not a directory/);
  });

  it("rejects two files that register the same customId", async () => {
    const dir = moduleDir();
    const first = writeModule(dir, "a.js", 'export default { customId: "dup", run: () => 1 };\n');
    const second = writeModule(dir, "b.js", 'export default { customId: "DUP", run: () => 2 };\n');
    await expect(makeBot(dir).load()).rejects.toThrow(
      new RegExp(`Duplicate handler for dup in ${second.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} \\(already loaded from`),
    );
    expect(first).toContain("a.js");
  });

  it("rejects two files that register the same autocomplete command", async () => {
    const dir = moduleDir();
    writeModule(dir, "a.js", 'export default { command: "ban", run: () => [] };\n');
    writeModule(dir, "b.js", 'export default { command: "BAN", run: () => [] };\n');
    await expect(makeBot(dir).load()).rejects.toThrow(/Duplicate handler for ban/);
  });

  it("reports the offending file for an invalid customId", async () => {
    const dir = moduleDir();
    const file = writeModule(dir, "bad.js", 'export default { customId: "two_segments", run: () => 1 };\n');
    await expect(makeBot(dir).load()).rejects.toThrow(
      new RegExp(`${file.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}: Component customId must be a single segment`),
    );
  });
});
