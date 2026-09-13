import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { run } from "../src/cli.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const dirs: string[] = [];
const peerDiscord = (
  JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    peerDependencies: Record<string, string>;
  }
).peerDependencies["discord.js"];

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "sparkcord-init-"));
  dirs.push(dir);
  return dir;
}

describe("sparkcord init dependency", () => {
  it("points the generated project at this checkout", () => {
    const parent = tempDir();
    const target = join(parent, "my-bot");

    expect(run(["init", target], parent)).toBe(0);

    const packagePath = join(target, "package.json");
    const generated = JSON.parse(readFileSync(packagePath, "utf8")) as {
      dependencies: Record<string, string>;
    };
    const spec = generated.dependencies.sparkcord;

    expect(spec).toMatch(/^file:/);
    const resolved = resolve(dirname(packagePath), spec.slice("file:".length));
    expect(realpathSync(resolved)).toBe(realpathSync(root));

    const packageRoot = JSON.parse(readFileSync(join(resolved, "package.json"), "utf8")) as {
      name: string;
    };
    expect(packageRoot.name).toBe("sparkcord");
    expect(generated.dependencies["discord.js"]).toBe(peerDiscord);
  });

  it("keeps the starter discord.js pin on the library peer range", () => {
    const template = JSON.parse(
      readFileSync(join(root, "templates", "basic", "package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };

    expect(template.dependencies["discord.js"]).toBe(peerDiscord);
  });

  it("leaves an existing package.json alone without --force", () => {
    const parent = tempDir();
    const target = join(parent, "my-bot");
    const packagePath = join(target, "package.json");
    const original = JSON.stringify({ dependencies: { sparkcord: "1.2.3" } }, null, 2);

    mkdirSync(target, { recursive: true });
    writeFileSync(packagePath, original);

    expect(run(["init", target], parent)).toBe(1);
    expect(readFileSync(packagePath, "utf8")).toBe(original);
  });

  it("keeps existing files with --force instead of overwriting them", () => {
    const parent = tempDir();
    const target = join(parent, "my-bot");
    const packagePath = join(target, "package.json");
    const readmePath = join(target, "README.md");
    const commandPath = join(target, "src", "commands", "ping.ts");

    mkdirSync(join(target, "src", "commands"), { recursive: true });
    writeFileSync(
      packagePath,
      JSON.stringify(
        { name: "mine", scripts: { custom: "echo hi" }, dependencies: { left_pad: "1.0.0" } },
        null,
        2,
      ),
    );
    writeFileSync(readmePath, "keep me");
    writeFileSync(commandPath, "// mine");

    expect(run(["init", target, "--force"], parent)).toBe(0);

    const generated = JSON.parse(readFileSync(packagePath, "utf8")) as {
      name: string;
      scripts: Record<string, string>;
      dependencies: Record<string, string>;
    };
    expect(generated.name).toBe("mine");
    expect(generated.scripts.custom).toBe("echo hi");
    expect(generated.dependencies.left_pad).toBe("1.0.0");
    expect(generated.dependencies.sparkcord).toMatch(/^file:/);
    expect(readFileSync(readmePath, "utf8")).toBe("keep me");
    expect(readFileSync(commandPath, "utf8")).toBe("// mine");
    // Missing template files are still scaffolded.
    expect(existsSync(join(target, ".env.example"))).toBe(true);
    expect(existsSync(join(target, ".gitignore"))).toBe(true);
  });

  it("reports a target under a file ancestor instead of throwing", () => {
    const parent = tempDir();
    writeFileSync(join(parent, "blocker"), "not a directory");

    expect(run(["init", join(parent, "blocker", "sub")], parent)).toBe(1);
  });

  it("refuses when a template directory collides with an existing file", () => {
    const parent = tempDir();
    const target = join(parent, "my-bot");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "src"), "not a directory");

    expect(run(["init", target, "--force"], parent)).toBe(1);
  });

  it("scaffolds missing template files inside an existing directory", () => {
    const parent = tempDir();
    const target = join(parent, "my-bot");
    mkdirSync(join(target, "src", "events"), { recursive: true });
    writeFileSync(join(target, "src", "index.ts"), "// mine");

    expect(run(["init", target], parent)).toBe(0);

    // The user's file is kept, but the directories it sits in are merged into
    // instead of skipped wholesale.
    expect(readFileSync(join(target, "src", "index.ts"), "utf8")).toBe("// mine");
    expect(existsSync(join(target, "src", "load-env.ts"))).toBe(true);
    expect(existsSync(join(target, "src", "events", "ready.ts"))).toBe(true);
    expect(existsSync(join(target, "src", "commands", "ping.ts"))).toBe(true);
  });

  it("reports an unreadable existing package.json instead of throwing", () => {
    const parent = tempDir();
    const target = join(parent, "my-bot");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, "package.json"), "{not json");

    expect(run(["init", target, "--force"], parent)).toBe(1);
  });
});
