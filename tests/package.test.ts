import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  private?: boolean;
  scripts: Record<string, string>;
  files: string[];
  main: string;
  types: string;
  exports: Record<string, { types?: string; import?: string } | string>;
  publishConfig?: { access?: string; provenance?: boolean };
};

describe("package contract", () => {
  it("stays publishable to npm", () => {
    // `private: true` makes `npm publish` refuse to run: the roadmap's npm
    // release must not be blocked by a flag that crept back in.
    expect(pkg.private).not.toBe(true);
    expect(pkg.publishConfig?.access).toBe("public");
    // Provenance ties the published tarball to this repository and workflow.
    expect(pkg.publishConfig?.provenance).toBe(true);
    // Tools (and consumers) resolve the manifest through the exports map.
    expect(pkg.exports["./package.json"]).toBe("./package.json");
  });

  it("declares a prepare build so git dependencies ship dist", () => {
    expect(pkg.scripts.prepare).toBe("node ./scripts/prepare.mjs");
    // A tarball installed as another project's file: dependency runs prepare
    // again, so the script itself must be part of the packed files.
    expect(pkg.files).toContain("scripts");
    expect(pkg.files).toContain("dist");
    expect(pkg.main).toBe("./dist/index.js");
    expect(pkg.types).toBe("./dist/index.d.ts");
    const rootExport = pkg.exports["."];
    expect(typeof rootExport === "object" ? rootExport.import : rootExport).toBe("./dist/index.js");
  });

  it("ships dist in the packed tarball", () => {
    const npm = process.platform === "win32" ? "npm.cmd" : "npm";
    const out = execFileSync(npm, ["pack", "--json", "--dry-run"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 120_000,
    });

    const [result] = JSON.parse(out) as [{ files: { path: string }[] }];
    const paths = result.files.map((file) => file.path);

    expect(paths).toContain("dist/index.js");
    expect(paths).toContain("dist/index.d.ts");
    expect(paths).toContain("dist/cli.js");
    // `.gitignore` never survives npm's packlist; the starter ships it as
    // `gitignore` and `init` restores the dot name.
    expect(paths).toContain("templates/basic/gitignore");
    expect(paths.some((path) => path.startsWith("templates/"))).toBe(true);
    // The README links to these, so the tarball must keep shipping them.
    expect(paths).toContain("docs/API.md");
    expect(paths).toContain("assets/banner.svg");
    expect(paths).toContain("examples/basic-bot/index.js");
    expect(paths).toContain("CONTRIBUTING.md");
    expect(paths).toContain("SECURITY.md");
  }, 30_000);
});
