import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../src/cli.js";

const dirs: string[] = [];

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sparkcord-template-"));
  dirs.push(dir);
  return dir;
}

describe("init template", () => {
  // npm's packlist always drops a template `.gitignore` from the tarball, so
  // the starter ships it as `gitignore` and init restores the dot name. A
  // packed install without this leaves `.env` (the bot token) stageable.
  it("writes a .gitignore that keeps the token out of git", () => {
    const parent = tempDir();
    const target = join(parent, "my-bot");

    expect(run(["init", target], parent)).toBe(0);

    const ignorePath = join(target, ".gitignore");
    expect(existsSync(ignorePath)).toBe(true);
    const lines = readFileSync(ignorePath, "utf8")
      .split(/\r?\n/)
      .map((line) => line.trim());
    expect(lines).toContain(".env");
    expect(existsSync(join(target, "gitignore"))).toBe(false);
  });
});
