import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { packageVersion } from "../src/version.js";

const dirs: string[] = [];

/** A fake package root with `package.json` next to a `dist/version.js`. */
function packageRoot(pkg: string): string {
  const dir = mkdtempSync(join(tmpdir(), "sparkcord-version-"));
  dirs.push(dir);
  writeFileSync(join(dir, "package.json"), pkg);
  return pathToFileURL(join(dir, "dist", "version.js")).href;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("packageVersion", () => {
  it("returns the version from package.json", () => {
    expect(packageVersion(packageRoot('{"version":"2.3.4"}'))).toBe("2.3.4");
  });

  it.each([
    ["a number", '{"version":42}'],
    ["null", '{"version":null}'],
    ["an empty string", '{"version":""}'],
    ["a missing field", "{}"],
    ["a null document", "null"],
    ["invalid JSON", "not json"],
  ])("falls back to 1.0.0 for %s", (_label, pkg) => {
    expect(packageVersion(packageRoot(pkg))).toBe("1.0.0");
  });

  it("falls back when package.json does not exist", () => {
    expect(packageVersion("file:///nonexistent/version.js")).toBe("1.0.0");
  });
});
