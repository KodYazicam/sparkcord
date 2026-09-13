import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { run } from "../src/cli.js";
import { packageVersion } from "../src/version.js";

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "sparkcord-cli-help-"));
}

function printedLog(spy: { mock: { calls: unknown[][] } }): string {
  return spy.mock.calls.map((call) => call.join(" ")).join("\n");
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CLI subcommand help", () => {
  for (const flag of ["--help", "-h"]) {
    it(`init ${flag} prints help instead of scaffolding`, () => {
      const dir = tempDir();
      try {
        const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
        expect(run(["init", flag], dir)).toBe(0);
        expect(printedLog(log)).toContain("Usage:");
        // The destructive part of the old behaviour: starter files appeared.
        expect(readdirSync(dir)).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  for (const flag of ["--version", "-v"]) {
    it(`init ${flag} prints the version instead of scaffolding`, () => {
      const dir = tempDir();
      try {
        const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
        expect(run(["init", flag], dir)).toBe(0);
        expect(printedLog(log)).toContain(packageVersion());
        // The destructive part of the old behaviour: starter files appeared.
        expect(readdirSync(dir)).toEqual([]);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  it("validate --help prints help instead of validating", () => {
    const dir = tempDir();
    try {
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(run(["validate", "--help"], dir)).toBe(0);
      expect(printedLog(log)).toContain("Usage:");
      // Without the flag guard, validateDir reports the missing directory here.
      expect(error).not.toHaveBeenCalled();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
