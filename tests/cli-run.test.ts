import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { run } from "../src/cli.js";
import { packageVersion } from "../src/version.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "sparkcord-cli-run-"));
}

afterEach(() => {
  vi.restoreAllMocks();
  // run(["validate"]) reports through process.exitCode instead of its return
  // value; reset it so a failing case cannot leak into the next test.
  process.exitCode = undefined;
});

describe("CLI run() wiring", () => {
  for (const flag of ["--version", "-v"]) {
    it(`${flag} prints the package version`, () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      expect(run([flag])).toBe(0);
      expect(log).toHaveBeenCalledWith(packageVersion());
    });
  }

  it("validate reports a failing exit code for an invalid command", async () => {
    const dir = tempDir();
    try {
      mkdirSync(join(dir, "commands"));
      writeFileSync(
        join(dir, "commands", "broken.js"),
        'export default { name: "Bad Name", description: "", run: () => {} };\n',
      );
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(run(["validate"], dir)).toBe(0);
      await vi.waitFor(() => expect(process.exitCode).toBe(1));
      expect(error).toHaveBeenCalledWith(expect.stringContaining("validate"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("validate reports a passing exit code for a valid command", async () => {
    const dir = tempDir();
    try {
      mkdirSync(join(dir, "commands"));
      writeFileSync(
        join(dir, "commands", "ping.js"),
        'export default { name: "ping", description: "pong", run: () => "pong" };\n',
      );
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      // Start from a failing code so the assertion proves validate assigned 0
      // instead of passing because the code was never touched.
      process.exitCode = 1;
      expect(run(["validate"], dir)).toBe(0);
      await vi.waitFor(() => expect(process.exitCode).toBe(0));
      expect(log).toHaveBeenCalledWith(expect.stringContaining("1 command(s) OK"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
