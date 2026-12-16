#!/usr/bin/env node
// Builds the static documentation site from the Markdown files that already
// live in this repository: README.md becomes the overview, docs/API.md and
// docs/MIGRATION.md become their own pages. Nothing is duplicated by hand, so
// the site cannot drift from the canonical documents.
//
// Usage: node scripts/build-docs.mjs [--out site]
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { marked } from "marked";

export const REPO_URL = "https://github.com/KodYazicam/sparkcord";
const BRANCH = "main";

/** Markdown source -> generated page. Array order is the navigation order. */
export const PAGES = [
  { source: "README.md", output: "index.html", title: "Overview", label: "Overview" },
  { source: "docs/API.md", output: "api.html", title: "API reference", label: "API" },
  { source: "docs/MIGRATION.md", output: "migration.html", title: "Migration guide", label: "Migration" },
];

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", "#39": "'" };

/** Decodes the named and numeric entities marked emits in heading text and hrefs. */
function decodeEntities(text) {
  return String(text).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code) => {
    const named = ENTITIES[code.toLowerCase()];
    if (named !== undefined) return named;
    if (code[0] === "#") {
      const hex = code[1].toLowerCase() === "x";
      const value = Number.parseInt(hex ? code.slice(2) : code.slice(1), hex ? 16 : 10);
      if (Number.isFinite(value)) {
        try {
          return String.fromCodePoint(value);
        } catch {
          return match;
        }
      }
    }
    return match;
  });
}

/**
 * GitHub-style heading anchor: lowercase, punctuation dropped, spaces turned
 * into hyphens. Underscores survive, so `DISCORD_LOCALES` keeps its documented
 * `#discord_locales` anchor and the tables of contents keep working.
 */
export function slugify(text) {
  return String(text)
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-");
}

/**
 * Adds GitHub-compatible `id`s to every heading so in-page links from the
 * tables of contents resolve. Repeated headings get `-1`, `-2`, like GitHub.
 */
export function addHeadingIds(html) {
  const seen = new Map();
  return String(html).replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_match, level, inner) => {
    const text = decodeEntities(String(inner).replace(/<[^>]*>/g, ""));
    const base = slugify(text) || "section";
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    const id = count ? `${base}-${count}` : base;
    return `<h${level} id="${id}">${inner}</h${level}>`;
  });
}

function splitTarget(href) {
  const hash = href.indexOf("#");
  return hash === -1
    ? { path: href, anchor: "" }
    : { path: href.slice(0, hash), anchor: href.slice(hash) };
}

function rewriteHref(href, { source, root, bySource, repoUrl, branch }) {
  if (!href) return href;
  const decoded = decodeEntities(href);
  // Absolute URLs (https:, mailto:, ...) and protocol-relative ones are not
  // repository paths.
  if (/^[a-z][a-z0-9+.-]*:/i.test(decoded) || decoded.startsWith("//")) return href;
  const { path, anchor } = splitTarget(decoded);
  if (!path) return href;
  // Links are written relative to the Markdown file they appear in
  // (`../README.md` in docs/API.md), exactly like on GitHub.
  const base = posix.dirname(source);
  const resolved = path.startsWith("/")
    ? posix.normalize(path.slice(1))
    : posix.normalize(posix.join(base, path));
  // A path that climbs above the repository has no site or GitHub target;
  // leave it exactly as written.
  if (resolved.startsWith("..")) return href;
  const page = bySource.get(resolved);
  if (page) return `${page}${anchor}`;
  // Everything else (LICENSE, examples/, CONTRIBUTING.md, ...) lives on GitHub.
  const local = join(root, resolved);
  let kind = "blob";
  try {
    if (statSync(local).isDirectory()) kind = "tree";
  } catch {
    // Missing paths are linked as files; GitHub shows a 404 either way.
  }
  const encoded = resolved.split("/").map(encodeURIComponent).join("/");
  return `${repoUrl}/${kind}/${branch}/${encoded}${anchor}`;
}

/**
 * Rewrites repository-relative links in rendered HTML: Markdown sources that
 * became pages point at their `.html` output (keeping `#anchors`), everything
 * else points at GitHub so no link on the site is dead.
 */
export function rewriteHrefs(
  html,
  { source, root, pages = PAGES, repoUrl = REPO_URL, branch = BRANCH },
) {
  const bySource = new Map(pages.map((page) => [page.source, page.output]));
  return String(html).replace(/href="([^"]*)"/g, (match, href) => {
    const rewritten = rewriteHref(href, { source, root, bySource, repoUrl, branch });
    return rewritten === href ? match : `href="${rewritten}"`;
  });
}

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Wraps one rendered page in the shared shell (header, navigation, footer). */
export function renderPage({
  title,
  content,
  nav = [],
  active = "",
  repoUrl = REPO_URL,
  description = "File-based Discord.js v14 framework with slash and prefix commands, cooldowns and permissions.",
}) {
  const links = nav
    .map(
      (item) =>
        `<a href="${escapeHtml(item.output)}"${item.output === active ? ' class="active" aria-current="page"' : ""}>${escapeHtml(item.label)}</a>`,
    )
    .join("\n          ");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="${escapeHtml(description)}">
  <title>${escapeHtml(title)} · sparkcord</title>
  <link rel="stylesheet" href="style.css">
</head>
<body>
  <header class="site-header">
    <a class="brand" href="index.html">sparkcord</a>
    <nav aria-label="Documentation">
          ${links}
          <a href="${escapeHtml(repoUrl)}" class="external">GitHub ↗</a>
    </nav>
  </header>
  <main>
${content}
  </main>
  <footer class="site-footer">
    <span>Apache-2.0 · sparkcord</span>
    <a href="${escapeHtml(repoUrl)}">Source on GitHub</a>
  </footer>
</body>
</html>
`;
}

const STYLE = `:root {
  color-scheme: light dark;
  --bg: #ffffff;
  --fg: #1f2328;
  --muted: #59636e;
  --accent: #5865f2;
  --border: #d1d9e0;
  --code-bg: #f6f8fa;
  --header-bg: #f6f8fa;
}
@media (prefers-color-scheme: dark) {
  :root {
    --bg: #0d1117;
    --fg: #e6edf3;
    --muted: #9198a1;
    --accent: #7983f5;
    --border: #3d444d;
    --code-bg: #151b23;
    --header-bg: #151b23;
  }
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--fg);
  font: 16px/1.65 -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans", Helvetica, Arial, sans-serif;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.site-header {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  flex-wrap: wrap;
  gap: 0.75rem 1.5rem;
  align-items: center;
  justify-content: space-between;
  padding: 0.75rem 1.5rem;
  background: var(--header-bg);
  border-bottom: 1px solid var(--border);
}
.brand { font-weight: 700; font-size: 1.1rem; color: var(--fg); }
.site-header nav { display: flex; flex-wrap: wrap; gap: 1rem; }
.site-header nav a { color: var(--muted); font-size: 0.95rem; }
.site-header nav a.active { color: var(--accent); font-weight: 600; }
main { max-width: 860px; margin: 0 auto; padding: 2rem 1.5rem 4rem; }
h1, h2, h3, h4 { line-height: 1.25; margin-top: 2rem; }
h1 { font-size: 2rem; border-bottom: 1px solid var(--border); padding-bottom: 0.4rem; }
h2 { font-size: 1.4rem; border-bottom: 1px solid var(--border); padding-bottom: 0.3rem; }
h3 { font-size: 1.15rem; }
code {
  font-family: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
  font-size: 0.9em;
  background: var(--code-bg);
  padding: 0.15em 0.35em;
  border-radius: 5px;
}
pre {
  background: var(--code-bg);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 1rem;
  overflow-x: auto;
}
pre code { background: none; padding: 0; font-size: 0.88em; }
table { border-collapse: collapse; width: 100%; margin: 1rem 0; display: block; overflow-x: auto; }
th, td { border: 1px solid var(--border); padding: 0.45rem 0.7rem; text-align: left; }
th { background: var(--header-bg); }
blockquote { margin: 1rem 0; padding: 0 1rem; color: var(--muted); border-left: 4px solid var(--border); }
img { max-width: 100%; height: auto; }
hr { border: 0; border-top: 1px solid var(--border); margin: 2rem 0; }
.site-footer {
  display: flex;
  flex-wrap: wrap;
  gap: 1rem;
  justify-content: space-between;
  max-width: 860px;
  margin: 0 auto;
  padding: 1.5rem;
  border-top: 1px solid var(--border);
  color: var(--muted);
  font-size: 0.9rem;
}
@media (max-width: 600px) {
  main { padding: 1.25rem 1rem 3rem; }
  .site-header { padding: 0.6rem 1rem; }
}
`;

/**
 * Renders every page and copies the assets the Markdown references, so the
 * generated directory is a self-contained site.
 */
export function buildSite({
  root = process.cwd(),
  outDir = join(root, "site"),
  pages = PAGES,
  repoUrl = REPO_URL,
  branch = BRANCH,
} = {}) {
  mkdirSync(outDir, { recursive: true });
  const nav = pages.map((page) => ({ label: page.label, output: page.output }));
  const written = [];
  for (const page of pages) {
    const sourcePath = join(root, page.source);
    if (!existsSync(sourcePath)) {
      throw new Error(`Missing documentation source: ${page.source}`);
    }
    const markdown = readFileSync(sourcePath, "utf8");
    const rendered = marked.parse(markdown, { gfm: true });
    if (typeof rendered !== "string") {
      throw new Error("marked returned a Promise; the site builder is synchronous");
    }
    const content = rewriteHrefs(addHeadingIds(rendered), {
      source: page.source,
      root,
      pages,
      repoUrl,
      branch,
    });
    writeFileSync(
      join(outDir, page.output),
      renderPage({ title: page.title, content, nav, active: page.output, repoUrl }),
    );
    written.push(page.output);
  }
  // Images in the Markdown (`assets/banner.svg`) are relative to the site root.
  const assets = join(root, "assets");
  if (existsSync(assets) && statSync(assets).isDirectory()) {
    cpSync(assets, join(outDir, "assets"), { recursive: true });
  }
  writeFileSync(join(outDir, "style.css"), STYLE);
  return { outDir, pages: written };
}

const invokedDirectly =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const args = process.argv.slice(2);
  const outIndex = args.indexOf("--out");
  const outDir = outIndex === -1 ? resolve("site") : resolve(args[outIndex + 1] ?? "site");
  try {
    const { pages } = buildSite({ root: process.cwd(), outDir });
    console.log(`docs  ${pages.length} page(s) written to ${outDir}`);
  } catch (error) {
    console.error(`docs  ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
