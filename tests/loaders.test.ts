import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  listModules,
  loadCommands,
  loadEvents,
  unwrapModule,
} from "../src/loaders/files.js";
import type { CommandDefinition, EventDefinition } from "../src/types.js";

const moduleDir = (): string => mkdtempSync(join(tmpdir(), "sparkcord-loader-"));

describe("listModules", () => {
  it("walks nested directories and returns the absolute paths sorted", () => {
    const dir = moduleDir();
    mkdirSync(join(dir, "sub", "deep"), { recursive: true });
    writeFileSync(join(dir, "b.js"), "");
    writeFileSync(join(dir, "a.js"), "");
    writeFileSync(join(dir, "e.mts"), "");
    writeFileSync(join(dir, "sub", "c.mjs"), "");
    writeFileSync(join(dir, "sub", "f.cts"), "");
    writeFileSync(join(dir, "sub", "deep", "d.cjs"), "");

    const names = listModules(dir).map((path) => path.slice(dir.length + 1));
    expect(names).toEqual([
      "a.js",
      "b.js",
      "e.mts",
      join("sub", "c.mjs"),
      join("sub", "deep", "d.cjs"),
      join("sub", "f.cts"),
    ]);
    expect(listModules(dir).every((path) => path.startsWith(dir))).toBe(true);
  });

  it("skips hidden entries, non-code files, declarations and colocated tests", () => {
    const dir = moduleDir();
    mkdirSync(join(dir, ".git"));
    writeFileSync(join(dir, ".hidden.js"), "");
    writeFileSync(join(dir, "notes.txt"), "");
    writeFileSync(join(dir, "types.d.ts"), "");
    writeFileSync(join(dir, "types.d.mts"), "");
    writeFileSync(join(dir, "types.d.cts"), "");
    writeFileSync(join(dir, "ping.test.js"), "");
    writeFileSync(join(dir, "ping.spec.ts"), "");
    writeFileSync(join(dir, "ping.test.mts"), "");
    writeFileSync(join(dir, "ping.spec.cts"), "");
    writeFileSync(join(dir, "ping.js"), "");

    expect(listModules(dir).map((path) => path.slice(dir.length + 1))).toEqual(["ping.js"]);
  });

  it("returns an empty list for a directory that does not exist", () => {
    expect(listModules(join(tmpdir(), "sparkcord-missing-loader-dir"))).toEqual([]);
  });
});

describe("unwrapModule", () => {
  it("prefers default, then command, then event, then the module itself", () => {
    const definition = { name: "x", description: "x", run: () => 1 };
    expect(unwrapModule({ default: definition })).toBe(definition);
    expect(unwrapModule({ command: definition })).toBe(definition);
    expect(unwrapModule({ event: definition })).toBe(definition);
    expect(unwrapModule(definition)).toBe(definition);
  });

  it("unwraps a module whose default export is itself a namespace", () => {
    const definition = { name: "x", description: "x", run: () => 1 };
    expect(unwrapModule({ default: { default: definition } })).toBe(definition);
  });

  it("prefers a CommonJS named export over the synthetic default wrapper", () => {
    const definition = { name: "x", description: "x", run: () => 1 };
    expect(unwrapModule({ command: definition, default: { command: definition } })).toBe(definition);
    const event = { name: "ready", run: () => 1 };
    expect(unwrapModule({ event, default: { event } })).toBe(event);
    const plugin = { name: "audit" };
    expect(unwrapModule({ plugin, default: { plugin } }, ["default", "plugin"])).toBe(plugin);
  });

  it("keeps a real nested default ahead of the CommonJS fallback", () => {
    const real = { name: "real", description: "x", run: () => 1 };
    const named = { name: "named", description: "x", run: () => 1 };
    expect(unwrapModule({ command: named, default: { default: real, command: named } })).toBe(real);
  });
});

describe("loadCommands and loadEvents", () => {
  it("imports every module and keeps the file that produced it", async () => {
    const dir = moduleDir();
    writeFileSync(
      join(dir, "ping.js"),
      'export default { name: "ping", description: "pong", run: () => "pong" };\n',
    );
    writeFileSync(
      join(dir, "pong.js"),
      'export const command = { name: "pong", description: "ping", run: () => "ping" };\n',
    );

    const loaded = await loadCommands(dir);
    expect(loaded.map((entry) => entry.definition.name)).toEqual(["ping", "pong"]);
    expect(loaded.map((entry) => entry.path)).toEqual([join(dir, "ping.js"), join(dir, "pong.js")]);
  });

  it("loads a CommonJS module that assigns a named export", async () => {
    const dir = moduleDir();
    writeFileSync(
      join(dir, "ping.cjs"),
      'exports.command = { name: "ping", description: "pong", run: () => "pong" };\n',
    );

    const loaded = await loadCommands(dir);
    expect(loaded.map((entry) => entry.definition.name)).toEqual(["ping"]);
  });

  it("honours a custom importer instead of the filesystem", async () => {
    const seen: string[] = [];
    const importer = async (url: string) => {
      seen.push(url);
      return { default: { name: "ping", description: "pong", run: () => "pong" } };
    };
    const dir = moduleDir();
    writeFileSync(join(dir, "ping.js"), "");

    const loaded = await loadCommands(dir, importer);
    expect(loaded).toHaveLength(1);
    expect(seen).toEqual([pathToFileURL(join(dir, "ping.js")).href]);
  });

  it("rejects a command module without a name or a run function", async () => {
    const dir = moduleDir();
    writeFileSync(join(dir, "broken.js"), 'export default { description: "missing name and run" };\n');
    await expect(loadCommands(dir)).rejects.toThrow(/Invalid command module/);
  });

  it("rejects a command module whose name is not a non-empty string", async () => {
    const numeric = moduleDir();
    writeFileSync(join(numeric, "numeric.js"), 'export default { name: 123, description: "numeric", run: () => 1 };\n');
    await expect(loadCommands(numeric)).rejects.toThrow(/Invalid command module/);

    const empty = moduleDir();
    writeFileSync(join(empty, "empty.js"), 'export default { name: "", description: "empty", run: () => 1 };\n');
    await expect(loadCommands(empty)).rejects.toThrow(/Invalid command module/);
  });

  it("collects failing modules through onError and keeps loading the rest", async () => {
    const dir = moduleDir();
    writeFileSync(join(dir, "good.js"), 'export default { name: "good", description: "ok", run: () => 1 };\n');
    writeFileSync(join(dir, "broken.js"), 'export default { description: "missing name and run" };\n');
    const failures: Array<{ file: string; error: unknown }> = [];
    const loaded = await loadCommands(dir, undefined, (file, error) => failures.push({ file, error }));

    expect(loaded.map((entry) => entry.definition.name)).toEqual(["good"]);
    expect(failures).toHaveLength(1);
    expect(failures[0]?.file).toBe(join(dir, "broken.js"));
    expect((failures[0]?.error as Error).message).toMatch(/Invalid command module/);
  });

  it("collects failing event modules through onError too", async () => {
    const dir = moduleDir();
    writeFileSync(join(dir, "ready.js"), 'export default { name: "ready", run: () => 1 };\n');
    writeFileSync(join(dir, "broken.js"), 'export default { name: "broken" };\n');
    const failures: string[] = [];
    const loaded = await loadEvents(dir, undefined, (file) => failures.push(file));

    expect(loaded.map((entry) => entry.definition.name)).toEqual(["ready"]);
    expect(failures).toEqual([join(dir, "broken.js")]);
  });

  it("loads event modules and rejects ones without a name or a run function", async () => {
    const dir = moduleDir();
    writeFileSync(join(dir, "ready.js"), 'export default { name: "ready", once: true, run: () => 1 };\n');
    const events = await loadEvents(dir);
    expect(events.map((entry) => entry.definition.name)).toEqual(["ready"]);
    expect((events[0].definition as EventDefinition).once).toBe(true);

    const broken = moduleDir();
    writeFileSync(join(broken, "bad.js"), 'export default { name: "bad" };\n');
    await expect(loadEvents(broken)).rejects.toThrow(/Invalid event module/);
  });

  it("rejects an event module whose name is not a non-empty string", async () => {
    // client.on() stringifies a number, so `name: 123` used to register a
    // listener for "123" and never run the handler.
    const numeric = moduleDir();
    writeFileSync(join(numeric, "numeric.js"), 'export default { name: 123, run: () => 1 };\n');
    await expect(loadEvents(numeric)).rejects.toThrow(/Invalid event module/);

    const empty = moduleDir();
    writeFileSync(join(empty, "empty.js"), 'export default { name: "", run: () => 1 };\n');
    await expect(loadEvents(empty)).rejects.toThrow(/Invalid event module/);
  });

  it("exposes the definition exactly as the module wrote it", async () => {
    const dir = moduleDir();
    writeFileSync(
      join(dir, "list.js"),
      'export default { name: "list", description: "list things", options: [], run: () => [] };\n',
    );
    const [loaded] = await loadCommands(dir);
    const definition = loaded.definition as CommandDefinition;
    expect(definition.description).toBe("list things");
    expect(definition.options).toEqual([]);
  });
});

describe("TypeScript command support detection", () => {
  const originalExecArgv = process.execArgv;
  const originalNodeOptions = process.env.NODE_OPTIONS;
  const originalFeatures = Object.getOwnPropertyDescriptor(process.features, "typescript");

  function stubSupport(mode: string | false, execArgv: string[], nodeOptions?: string): void {
    Object.defineProperty(process.features, "typescript", { value: mode, configurable: true });
    process.execArgv = execArgv;
    if (nodeOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = nodeOptions;
  }

  afterEach(() => {
    if (originalFeatures) Object.defineProperty(process.features, "typescript", originalFeatures);
    process.execArgv = originalExecArgv;
    if (originalNodeOptions === undefined) delete process.env.NODE_OPTIONS;
    else process.env.NODE_OPTIONS = originalNodeOptions;
  });

  const importer = async () => ({
    default: { name: "ping", description: "pong", run: () => "pong" },
  });

  function tsCommandDir(ext = ".ts"): string {
    const dir = moduleDir();
    writeFileSync(join(dir, `ping${ext}`), "");
    return dir;
  }

  it("refuses a TypeScript command when node has no type support", async () => {
    stubSupport(false, []);
    await expect(loadCommands(tsCommandDir(), importer)).rejects.toThrow(
      /Cannot import TypeScript/,
    );
  });

  it("refuses .mts and .cts commands without type support too", async () => {
    stubSupport(false, []);
    for (const ext of [".mts", ".cts"]) {
      await expect(loadCommands(tsCommandDir(ext), importer)).rejects.toThrow(
        /Cannot import TypeScript/,
      );
    }
  });

  it("accepts .mts and .cts commands when type stripping is available", async () => {
    stubSupport("strip", []);
    for (const ext of [".mts", ".cts"]) {
      await expect(loadCommands(tsCommandDir(ext), importer)).resolves.toHaveLength(1);
    }
  });

  it("does not treat --no-experimental-strip-types as support", async () => {
    stubSupport(false, ["--no-experimental-strip-types"]);
    await expect(loadCommands(tsCommandDir(), importer)).rejects.toThrow(
      /Cannot import TypeScript/,
    );
  });

  it("accepts --experimental-transform-types, which also strips types", async () => {
    stubSupport(false, ["--experimental-transform-types"]);
    await expect(loadCommands(tsCommandDir(), importer)).resolves.toHaveLength(1);
  });

  it("honours a loader flag from NODE_OPTIONS", async () => {
    stubSupport(false, [], "--experimental-strip-types");
    await expect(loadCommands(tsCommandDir(), importer)).resolves.toHaveLength(1);
  });

  it("trusts native support reported by process.features", async () => {
    stubSupport("strip", []);
    await expect(loadCommands(tsCommandDir(), importer)).resolves.toHaveLength(1);
  });
});
