import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addHeadingIds, buildSite, rewriteHrefs, slugify } from "../scripts/build-docs.mjs";

/** A tiny documentation tree with every link shape the real docs use. */
function makeDocsRoot(): string {
  const root = mkdtempSync(join(tmpdir(), "sparkcord-docs-"));
  mkdirSync(join(root, "docs"));
  mkdirSync(join(root, "assets"));
  writeFileSync(
    join(root, "README.md"),
    [
      "# sparkcord",
      "",
      "See [the API](docs/API.md#sparkbot) and [the license](./LICENSE).",
      "",
      "![banner](assets/banner.svg)",
      "",
      "## Table of contents",
      "",
      "- [API](#api)",
    ].join("\n"),
  );
  writeFileSync(
    join(root, "docs", "API.md"),
    [
      "# API reference",
      "",
      "Back to the [overview](../README.md).",
      "",
      "## `SparkBot`",
      "",
      "## `SparkBot`",
      "",
      "Read the [migration guide](./MIGRATION.md).",
    ].join("\n"),
  );
  writeFileSync(join(root, "docs", "MIGRATION.md"), "# Migration\n\nStart from the [API](./API.md).\n");
  writeFileSync(join(root, "assets", "banner.svg"), "<svg xmlns=\"http://www.w3.org/2000/svg\"/>");
  writeFileSync(join(root, "LICENSE"), "Apache-2.0\n");
  return root;
}

describe("slugify", () => {
  it("matches GitHub's anchors for the headings the docs use", () => {
    expect(slugify("Scaffold a bot (recommended)")).toBe("scaffold-a-bot-recommended");
    expect(slugify("`DISCORD_LOCALES`")).toBe("discord_locales");
    expect(slugify("`CommandType` **type**")).toBe("commandtype-type");
    expect(slugify("Slash and prefix options")).toBe("slash-and-prefix-options");
    expect(slugify("  ")).toBe("");
  });
});

describe("addHeadingIds", () => {
  it("adds ids and numbers repeated headings like GitHub", () => {
    const html = addHeadingIds("<h1>Title</h1><h2>Same</h2><h2>Same</h2><h3>Same</h3>");
    expect(html).toBe(
      '<h1 id="title">Title</h1><h2 id="same">Same</h2><h2 id="same-1">Same</h2><h3 id="same-2">Same</h3>',
    );
  });

  it("reads inline code and entities as their text", () => {
    expect(addHeadingIds("<h2><code>SparkBot</code> &amp; friends</h2>")).toBe(
      '<h2 id="sparkbot-friends"><code>SparkBot</code> &amp; friends</h2>',
    );
  });
});

describe("rewriteHrefs", () => {
  it("points Markdown sources at their pages and everything else at GitHub", () => {
    const root = makeDocsRoot();
    const html = rewriteHrefs(
      '<a href="../README.md#sparkbot">x</a><a href="../LICENSE">y</a><a href="./MIGRATION.md">z</a>' +
        '<a href="#cli">a</a><a href="https://discord.com">b</a>',
      { source: "docs/API.md", root },
    );
    expect(html).toContain('href="index.html#sparkbot"');
    expect(html).toContain('href="https://github.com/KodYazicam/sparkcord/blob/main/LICENSE"');
    expect(html).toContain('href="migration.html"');
    expect(html).toContain('href="#cli"');
    expect(html).toContain('href="https://discord.com"');
  });

  it("leaves paths that climb above the repository alone", () => {
    const root = makeDocsRoot();
    expect(rewriteHrefs('<a href="../../outside.md">x</a>', { source: "README.md", root })).toBe(
      '<a href="../../outside.md">x</a>',
    );
  });
});

describe("buildSite", () => {
  it("renders every page plus the shared assets", () => {
    const root = makeDocsRoot();
    const outDir = join(root, "site");
    const result = buildSite({ root, outDir });

    expect(result.pages).toEqual(["index.html", "api.html", "migration.html"]);
    const index = readFileSync(join(outDir, "index.html"), "utf8");
    expect(index).toContain('<h1 id="sparkcord">sparkcord</h1>');
    expect(index).toContain('href="api.html#sparkbot"');
    expect(index).toContain('src="assets/banner.svg"');
    expect(index).toContain('<a href="index.html" class="active" aria-current="page">Overview</a>');
    expect(index).toContain('href="https://github.com/KodYazicam/sparkcord/blob/main/LICENSE"');
    const api = readFileSync(join(outDir, "api.html"), "utf8");
    expect(api).toContain('href="index.html"');
    expect(api).toContain('<h2 id="sparkbot-1">');
    expect(readFileSync(join(outDir, "assets", "banner.svg"), "utf8")).toContain("<svg");
    expect(readFileSync(join(outDir, "style.css"), "utf8")).toContain("--accent");
  });

  it("fails with the missing source instead of writing a partial site", () => {
    const root = mkdtempSync(join(tmpdir(), "sparkcord-docs-empty-"));
    expect(() => buildSite({ root, outDir: join(root, "site") })).toThrow(
      /Missing documentation source: README\.md/,
    );
  });
});
