import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isPackageTarget, run } from "../src/cli.js";

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "sparkcord-init-safety-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("init containment", () => {
  it("does not write through a directory symlink that points outside the target", () => {
    const parent = tempDir();
    const target = join(parent, "bot");
    const outside = join(parent, "outside");
    mkdirSync(target);
    mkdirSync(outside);
    symlinkSync(outside, join(target, "src"), "dir");

    expect(run(["init", target], parent)).toBe(0);

    // The template's src/ tree stayed on the other side of the link.
    expect(readdirSync(outside)).toEqual([]);
    // The link is kept like any other existing entry, and the rest is scaffolded.
    expect(lstatSync(join(target, "src")).isSymbolicLink()).toBe(true);
    expect(existsSync(join(target, "package.json"))).toBe(true);
    expect(existsSync(join(target, "README.md"))).toBe(true);
  });

  it("does not create the target of a dangling file symlink", () => {
    const parent = tempDir();
    const target = join(parent, "bot");
    const outsideFile = join(parent, "outside.txt");
    mkdirSync(target);
    symlinkSync(outsideFile, join(target, "README.md"));

    expect(run(["init", target], parent)).toBe(0);

    expect(existsSync(outsideFile)).toBe(false);
    expect(lstatSync(join(target, "README.md")).isSymbolicLink()).toBe(true);
  });

  it("keeps a symlink that stays inside the target untouched", () => {
    const parent = tempDir();
    const target = join(parent, "bot");
    const shared = join(target, "shared");
    mkdirSync(shared, { recursive: true });
    symlinkSync(shared, join(target, "src"), "dir");

    expect(run(["init", target], parent)).toBe(0);

    expect(readdirSync(shared)).toEqual([]);
    expect(lstatSync(join(target, "src")).isSymbolicLink()).toBe(true);
  });
});

describe("isPackageTarget", () => {
  it("matches the package root itself, also through a symlink", () => {
    const parent = tempDir();
    const pkg = join(parent, "pkg");
    mkdirSync(pkg);
    const link = join(parent, "link");
    symlinkSync(pkg, link, "dir");

    expect(isPackageTarget(pkg, pkg)).toBe(true);
    expect(isPackageTarget(link, pkg)).toBe(true);
  });

  it("does not match a sibling or a child directory", () => {
    const parent = tempDir();
    const pkg = join(parent, "pkg");
    mkdirSync(pkg);
    const sub = join(pkg, "sub");
    mkdirSync(sub);

    expect(isPackageTarget(join(parent, "other"), pkg)).toBe(false);
    expect(isPackageTarget(sub, pkg)).toBe(false);
  });
});
