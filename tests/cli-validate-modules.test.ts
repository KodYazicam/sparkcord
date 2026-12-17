import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { run, validateDir } from "../src/cli.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "sparkcord-validate-modules-"));
}

function writeModule(dir: string, name: string, source: string): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), source);
}

const COMPONENT = 'export default { customId: "ticket", run: () => "ok" };\n';
const EVENT = 'export default { name: "clientReady", once: true, run: () => undefined };\n';
const PLUGIN = 'export default { name: "audit", setup() {} };\n';

afterEach(() => {
  vi.restoreAllMocks();
  // run(["validate"]) reports through process.exitCode; reset it so one case
  // cannot leak into the next.
  process.exitCode = undefined;
});

describe("validate --components/--events/--plugins", () => {
  it("lints component handler modules like the runtime", async () => {
    const cwd = tempDir();
    try {
      writeModule(join(cwd, "src/components"), "ticket.js", COMPONENT);
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      // No commands directory exists: a run that only asked for components
      // must not fail over the absent default one.
      expect(await validateDir(undefined, cwd, { components: "src/components" })).toBe(0);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("1 component handler(s) OK"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("reports duplicate component ids from two files", async () => {
    const cwd = tempDir();
    try {
      writeModule(join(cwd, "components"), "a.js", COMPONENT);
      writeModule(join(cwd, "components"), "b.js", COMPONENT);
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await validateDir(undefined, cwd, { components: "components" })).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("Duplicate component handler: ticket"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("rejects a multi-segment customId and a handler without run", async () => {
    const cwd = tempDir();
    try {
      writeModule(
        join(cwd, "components"),
        "multi.js",
        'export default { customId: "ticket_open", run: () => "ok" };\n',
      );
      writeModule(join(cwd, "components"), "broken.js", 'export default { customId: "broken" };\n');
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await validateDir(undefined, cwd, { components: "components" })).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("single segment"));
      expect(error).toHaveBeenCalledWith(expect.stringContaining("need a run function"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("lints event modules and reports a malformed one", async () => {
    const cwd = tempDir();
    try {
      writeModule(join(cwd, "events"), "ready.js", EVENT);
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      expect(await validateDir(undefined, cwd, { events: "events" })).toBe(0);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("1 event module(s) OK"));

      writeModule(join(cwd, "events"), "broken.js", 'export default { name: "", run: () => {} };\n');
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await validateDir(undefined, cwd, { events: "events" })).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("Invalid event module"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("lints plugin modules and reports duplicate names and bad hooks", async () => {
    const cwd = tempDir();
    try {
      writeModule(join(cwd, "plugins"), "audit.js", PLUGIN);
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      expect(await validateDir(undefined, cwd, { plugins: "plugins" })).toBe(0);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("1 plugin(s) OK"));

      writeModule(join(cwd, "plugins"), "audit-copy.js", PLUGIN);
      writeModule(join(cwd, "plugins"), "bad.js", 'export default { name: "bad", setup: 1 };\n');
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await validateDir(undefined, cwd, { plugins: "plugins" })).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("Duplicate plugin: audit"));
      expect(error).toHaveBeenCalledWith(expect.stringContaining("setup must be a function"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("reports a missing extra directory", async () => {
    const cwd = tempDir();
    try {
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await validateDir(undefined, cwd, { events: "nope" })).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("not a directory"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("validates commands and an extra kind in one run", async () => {
    const cwd = tempDir();
    try {
      writeModule(
        join(cwd, "src/commands"),
        "ping.js",
        'export default { name: "ping", description: "pong", run: () => "pong" };\n',
      );
      writeModule(join(cwd, "src/components"), "ticket.js", COMPONENT);
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      expect(await validateDir(undefined, cwd, { components: "src/components" })).toBe(0);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("1 command(s) OK"));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("1 component handler(s) OK"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("still fails an explicit commands path that does not exist", async () => {
    const cwd = tempDir();
    try {
      writeModule(join(cwd, "events"), "ready.js", EVENT);
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await validateDir("missing-dir", cwd, { events: "events" })).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("no commands directory found"));
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("parses the flags in run() so a flag value is not the commands dir", async () => {
    const cwd = tempDir();
    try {
      writeModule(join(cwd, "src/components"), "ticket.js", COMPONENT);
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(run(["validate", "--components", "src/components"], cwd)).toBe(0);
      await vi.waitFor(() => expect(process.exitCode).toBe(0));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("component handler(s) OK"));
      // The flag value must never be validated as the commands directory.
      expect(error).not.toHaveBeenCalled();
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  it("rejects a flag without a value", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(run(["validate", "--events"])).toBe(1);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("missing value for --events"));
  });
});
