import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { localDependency, run } from "../src/cli.js";

const dirs: string[] = [];
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "sparkcord-cli-hints-"));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("localDependency", () => {
  it("keeps a cross-drive Windows path absolute", () => {
    // path.win32.relative("D:\\bot", "C:\\repo") is "C:\\repo": prefixing "./"
    // would resolve it against the target drive and never find sparkcord.
    expect(localDependency("D:\\bot", "C:\\repo", win32)).toBe("file:C:/repo");
  });

  it("keeps the relative forms for same-drive paths", () => {
    expect(localDependency("C:\\work\\bot", "C:\\work\\sparkcord", win32)).toBe(
      "file:../sparkcord",
    );
    expect(localDependency("C:\\work\\sparkcord\\sub", "C:\\work\\sparkcord", win32)).toBe("file:..");
    expect(localDependency("C:\\work", "C:\\work\\sparkcord", win32)).toBe("file:./sparkcord");
    expect(localDependency("C:\\work\\sparkcord", "C:\\work\\sparkcord", win32)).toBe("file:.");
  });
});

describe("init output", () => {
  const capture = (): string[] => {
    const logs: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(" "));
    });
    return logs;
  };

  it("advertises npm start for a freshly scaffolded project", () => {
    const parent = tempDir();
    const target = join(parent, "my-bot");
    const logs = capture();

    expect(run(["init", target], parent)).toBe(0);
    expect(logs.join("\n")).toContain("Then: npm start");
  });

  it("does not advertise npm start when --force keeps a package.json without one", () => {
    const parent = tempDir();
    const target = join(parent, "my-bot");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "package.json"), JSON.stringify({ name: "mine" }));
    const logs = capture();

    expect(run(["init", target, "--force"], parent)).toBe(0);
    expect(logs.join("\n")).not.toContain("npm start");
    expect(logs.join("\n")).toContain("node --experimental-strip-types src/index.ts");
  });

  it("advertises npm start when the kept package.json already has one", () => {
    const parent = tempDir();
    const target = join(parent, "my-bot");
    mkdirSync(target, { recursive: true });
    writeFileSync(
      join(target, "package.json"),
      JSON.stringify({ name: "mine", scripts: { start: "node src/index.ts" } }),
    );
    const logs = capture();

    expect(run(["init", target, "--force"], parent)).toBe(0);
    expect(logs.join("\n")).toContain("Then: npm start");
  });
});
