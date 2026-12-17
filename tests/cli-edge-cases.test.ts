import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { run, validateDir } from "../src/cli.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "sparkcord-cli-edge-"));
}

function writeCommand(file: string): void {
  writeFileSync(file, 'export default { name: "ping", description: "pong", run: () => "pong" };\n');
}

describe("CLI path edge cases", () => {
  it("treats a missing or non-array argv as an empty one", () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(run(undefined as never)).toBe(0);
      expect(run(null as never)).toBe(0);
      // A bare string must not be read as a list of single-character arguments.
      expect(run("init" as never)).toBe(0);
      expect(log).toHaveBeenCalledTimes(3);
    } finally {
      log.mockRestore();
    }
  });

  it("rejects a file as the validate target instead of reporting 0 commands OK", async () => {
    const dir = tempDir();
    const file = join(dir, "ping.js");
    writeCommand(file);

    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await validateDir(file, dir)).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("not a directory"));
    } finally {
      error.mockRestore();
    }
  });

  it("skips a src/commands file and falls back to commands/", async () => {
    const cwd = tempDir();
    mkdirSync(join(cwd, "src"));
    writeFileSync(join(cwd, "src", "commands"), "not a directory");
    mkdirSync(join(cwd, "commands"));
    writeCommand(join(cwd, "commands", "ping.js"));

    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    try {
      expect(await validateDir(undefined, cwd)).toBe(0);
      expect(log).toHaveBeenCalledWith(expect.stringContaining("1 command(s) OK"));
    } finally {
      log.mockRestore();
    }
  });

  it("refuses to init over a file and leaves it untouched", () => {
    const dir = tempDir();
    const file = join(dir, "bot");
    writeFileSync(file, "keep me");

    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(run(["init", file])).toBe(1);
      expect(error).toHaveBeenCalledWith(expect.stringContaining("not a directory"));
    } finally {
      error.mockRestore();
    }
    expect(readFileSync(file, "utf8")).toBe("keep me");
  });

  it("reports an unknown command with exit code 1", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(run(["nope"])).toBe(1);
    } finally {
      error.mockRestore();
    }
  });
});
