import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { validateCommands } from "../src/validate.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const example = join(root, "examples", "basic-bot");
const read = (file: string): string => readFileSync(join(example, file), "utf8");

describe("examples/basic-bot", () => {
  it("contains a command directory that validates without a token", async () => {
    const { issues, commands } = await validateCommands(join(example, "commands"));
    expect(issues).toEqual([]);
    expect(commands).toBeGreaterThan(0);
  });

  it("depends on the local package and stays private", () => {
    const pkg = JSON.parse(read("package.json")) as {
      private?: boolean;
      dependencies?: Record<string, string>;
    };
    expect(pkg.private).toBe(true);
    expect(pkg.dependencies?.sparkcord).toMatch(/^file:/);
  });

  it("reads the token from the environment without printing it", () => {
    expect(read(".gitignore")).toContain(".env");
    const index = read("index.js");
    expect(index).toContain("process.env.DISCORD_TOKEN");
    expect(index).toContain("client.login(token)");
    // No line that touches the token variable may also log.
    for (const line of index.split("\n").filter((line) => /\btoken\b/.test(line))) {
      expect(line).not.toContain("console.");
    }
  });

  it("documents install, registration, and validation", () => {
    const readme = read("README.md").toLowerCase();
    expect(readme).toContain("npm install");
    expect(readme).toContain("dev_guild_id");
    expect(readme).toContain("validate");
  });
});
