import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const script = fileURLToPath(new URL("../scripts/prepare.mjs", import.meta.url));
const dirs: string[] = [];

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sparkcord-prepare-"));
  dirs.push(dir);
  return dir;
}

function runPrepare(cwd: string): { status: number | null; stderr: string } {
  const result = spawnSync(process.execPath, [script], { cwd, encoding: "utf8" });
  return { status: result.status, stderr: result.stderr };
}

function fakeCompiler(dir: string, exitCode = 0): string {
  const bin = join(dir, "node_modules", "typescript", "bin");
  mkdirSync(bin, { recursive: true });
  const tsc = join(bin, "tsc");
  writeFileSync(
    tsc,
    [
      'const { writeFileSync } = require("node:fs");',
      'const { join } = require("node:path");',
      `writeFileSync(join(__dirname, "args.txt"), process.argv.slice(2).join(" "));`,
      `process.exit(${exitCode});`,
    ].join("\n"),
  );
  return tsc;
}

describe("prepare lifecycle", () => {
  // `prepare` also runs for tarball/local-path installs, where devDependencies
  // (TypeScript) are absent. It must never break that install with tsc: not found.
  it("keeps the shipped dist when TypeScript is not installed", () => {
    const dir = tempDir();
    mkdirSync(join(dir, "dist"), { recursive: true });
    writeFileSync(join(dir, "dist", "index.js"), "export {};\n");

    const result = runPrepare(dir);

    expect(result.status).toBe(0);
    expect(result.stderr).toContain("keeping the shipped dist");
  });

  it("fails with an actionable message when neither compiler nor dist exists", () => {
    const result = runPrepare(tempDir());

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("dist/ is missing");
    expect(result.stderr).toContain("npm install");
  });

  it("builds with the local compiler when it is installed", () => {
    const dir = tempDir();
    const tsc = fakeCompiler(dir);

    const result = runPrepare(dir);

    expect(result.status).toBe(0);
    expect(readFileSync(join(tsc, "..", "args.txt"), "utf8")).toBe("-p tsconfig.build.json");
  });

  it("propagates a compiler failure instead of hiding it", () => {
    const dir = tempDir();
    fakeCompiler(dir, 2);

    expect(runPrepare(dir).status).toBe(2);
  });
});
